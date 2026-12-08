// Trend Engine: once a day, collect what is getting attention (news, films, world events, memes,
// YouTube Shorts) in India and the US, score it, and let AI call 1 pick the 20 best for videos.
//
//   fetch sources -> resolve to one key per thing -> score -> YouTube Shorts for the top ones
//   -> rescore -> AI picks 20 of the top 50 -> data/trends.db (+ data/trends/today.json)
import { config } from '../core/config.js';
import { log } from '../core/log.js';
import { ai, aiAvailable } from '../ai/index.js';
import { openTrends, tx } from './db.js';
import { makeGet, ymd } from './format.js';
import { SOURCES } from './sources/index.js';
import { shortsFor } from './sources/youtube.js';
import { resolve } from './resolve.js';
import { score } from './score.js';
import { selectTrends } from './select.js';
import { exportToday } from './store.js';

const cfg = () => config().trend_engine;

function saveResolved(db, { assets, obs, aliases }, date) {
  const upTrend = db.prepare(`INSERT INTO trends (key, kind, subkind, name, description, wiki_title, qid, first_seen, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET last_seen = excluded.last_seen,
      kind = CASE WHEN trends.kind = 'unknown' THEN excluded.kind ELSE trends.kind END,
      subkind = coalesce(trends.subkind, excluded.subkind),
      description = coalesce(trends.description, excluded.description),
      wiki_title = coalesce(trends.wiki_title, excluded.wiki_title)`);
  // an alias that pointed at a loose q: key moves to the Wikidata key once one is found
  const upAlias = db.prepare(`INSERT INTO aliases (alias, key, source) VALUES (?, ?, ?)
    ON CONFLICT (alias) DO UPDATE SET key = excluded.key WHERE aliases.key LIKE 'q:%' AND excluded.key LIKE 'wd:%'`);
  const addObs = db.prepare(`INSERT OR IGNORE INTO observations (key, date, region, source, metric, value, title, url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  tx(db, () => {
    for (const a of assets.values()) upTrend.run(a.key, a.kind, a.subkind, a.name, a.description, a.wiki_title, a.qid, date, date);
    for (const a of aliases) upAlias.run(a.alias, a.key, a.source);
    for (const o of obs) addObs.run(o.key, o.date, o.region, o.source, o.metric, o.value, o.title, o.url);
  });
}

function rescore(db, date, regions) {
  const obs = db.prepare('SELECT * FROM observations WHERE date = ?').all(date);
  const firstSeen = Object.fromEntries(db.prepare('SELECT key, first_seen FROM trends WHERE last_seen = ?').all(date).map((r) => [r.key, r.first_seen]));
  const rows = score(obs, { date, regions, firstSeen, weights: cfg().weights });
  const put = db.prepare(`INSERT INTO daily (key, date, region, breadth, velocity, magnitude, freshness, attention, status, rank) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  tx(db, () => {
    db.prepare('DELETE FROM daily WHERE date = ?').run(date);
    for (const r of rows) put.run(r.key, r.date, r.region, r.breadth, r.velocity, r.magnitude, r.freshness, r.attention, r.status, r.rank);
  });
  return rows.length;
}

/** True when the day's trends are collected and picked (so Ideation can reuse them). */
export function trendsReady(date = ymd(Date.now())) {
  const db = openTrends();
  try {
    return Boolean(db.prepare('SELECT 1 FROM picks WHERE date = ? LIMIT 1').get(date));
  } finally {
    db.close();
  }
}

/** Today's trends are collected but not picked yet (the AI was down): only the AI pick is redone. */
export async function pickOnly(date = ymd(Date.now())) {
  const db = openTrends();
  try {
    if (!db.prepare('SELECT 1 FROM daily WHERE date = ? LIMIT 1').get(date)) return null;
    const c = cfg();
    const n = await selectTrends(db, date, { callAI: (p) => ai({ ...p, task: 'trends' }), keep: c.picks, pool: c.pick_from });
    log.info(`trends: AI picked ${n} of the top ${c.pick_from} (today's collection reused)`);
    exportToday();
    return n;
  } finally {
    db.close();
  }
}

/**
 * Run the day. `get` and `callAI` can be swapped in tests; callAI = null skips the AI pick.
 * Returns a short summary.
 */
export async function runTrends({ date = ymd(Date.now()), get = makeGet(), callAI, sources = SOURCES } = {}) {
  const c = cfg();
  const regions = c.regions;
  const db = openTrends();
  const started = new Date().toISOString();
  const ok = [], failed = {};
  const pick = callAI === undefined ? (aiAvailable() ? (p) => ai({ ...p, task: 'trends' }) : null) : callAI;
  try {
    // 1. fetch
    const signals = [];
    for (const s of sources) {
      if (s.needsKey && !process.env[s.needsKey]) { failed[s.name] = `${s.needsKey} not set`; continue; }
      try {
        const got = await s.fetch({ get, date, regions });
        signals.push(...got);
        ok.push(s.name);
        log.debug(`trends: ${s.name} gave ${got.length} signals`);
      } catch (e) {
        failed[s.name] = e.message;
        log.debug(`trends: ${s.name} skipped: ${e.message}`);
      }
    }
    log.info(`trends: ${signals.length} signals from ${ok.length} sources${Object.keys(failed).length ? ` (${Object.keys(failed).length} skipped)` : ''}`);

    // 2. resolve + store + score
    const known = db.prepare('SELECT key FROM aliases WHERE alias = ?');
    // only real matches are remembered; a name that found nothing gets another try next run
    const knownAlias = (a) => { const k = known.get(a)?.key; return k && !k.startsWith('q:') ? k : null; };
    const res = await resolve(signals.filter((s) => s.evidenceOnly || s.name), { get, date, knownAlias, maxSearch: c.max_wiki_searches, log: log.debug });
    saveResolved(db, res, date);
    rescore(db, date, regions);

    // 3. YouTube Shorts for the top trends in each region
    let shorts = 0;
    if (process.env.YT_API_KEY && sources === SOURCES) {
      const add = db.prepare(`INSERT OR IGNORE INTO observations (key, date, region, source, metric, value, title, url) VALUES (?, ?, ?, 'yt_shorts', ?, ?, ?, ?)`);
      for (const region of regions) {
        const top = db.prepare(`SELECT t.key, t.name FROM daily d JOIN trends t ON t.key = d.key WHERE d.date = ? AND d.region = ? AND t.kind != 'slang' ORDER BY d.attention DESC LIMIT ?`).all(date, region, c.shorts_per_region);
        for (const a of top) {
          try {
            for (const o of await shortsFor(get, a, region)) { add.run(o.key, date, region, o.metric, o.value, o.title, o.url); shorts++; }
          } catch (e) {
            failed.yt_shorts = e.message;
            log.debug(`trends: Shorts search failed: ${e.message}`);
            break;
          }
        }
      }
      if (shorts) ok.push('yt_shorts');
      rescore(db, date, regions);
    }
    const total = db.prepare('SELECT count(*) n FROM trends WHERE last_seen = ?').get(date).n;
    log.info(`trends: ${total} trends scored${shorts ? `, ${shorts} Shorts added` : ''}`);

    // 4. AI call 1: the best 20 of the top 50
    let picked = 0;
    if (pick) {
      picked = await selectTrends(db, date, { callAI: pick, keep: c.picks, pool: c.pick_from });
      log.info(`trends: AI picked ${picked} of the top ${c.pick_from}`);
    } else failed.ai = 'no AI provider; nothing picked';

    db.prepare(`DELETE FROM observations WHERE date < date(?, ?)`).run(date, `-${c.keep_observations_days} day`);
    const counts = { signals: signals.length, trends: total, shorts, picked };
    db.prepare('INSERT INTO runs (date, started, finished, ok, failed, counts) VALUES (?, ?, ?, ?, ?, ?)').run(date, started, new Date().toISOString(), JSON.stringify(ok), JSON.stringify(failed), JSON.stringify(counts));
    db.close();
    return { date, ok, failed, counts, file: exportToday() };
  } catch (e) {
    try { db.close(); } catch {}
    throw e;
  }
}
