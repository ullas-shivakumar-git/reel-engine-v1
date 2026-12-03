// Performance Store: answers "how should we make it". Holds this channel's own results
// joined to production parameters. It exposes treatment priors and never proposes topics.
import fs from 'node:fs';
import { PERF_STORE, ensureDir, DATA_DIR } from '../core/paths.js';
import { config } from '../core/config.js';
import { seededRandom } from '../core/util.js';

export const HOOK_ARCHETYPES = ['question', 'contradiction', 'visual_promise'];
export const FORMAT_ARCHETYPES = ['explainer', 'myth_bust', 'reveal', 'list', 'story'];
export const PACINGS = ['measured', 'brisk'];

export function readStore() {
  if (!fs.existsSync(PERF_STORE)) return [];
  return fs
    .readFileSync(PERF_STORE, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

/** Upsert by post_id + window. */
export function writeRecord(rec) {
  ensureDir(DATA_DIR);
  const rows = readStore().filter((r) => !(r.post_id === rec.post_id && r.window === rec.window));
  rows.push(rec);
  fs.writeFileSync(PERF_STORE, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

function bestBy(rows, key, metric) {
  const groups = {};
  for (const r of rows) {
    const k = r.treatment?.[key];
    const v = r.outcome?.[metric];
    if (k == null || v == null) continue;
    (groups[k] ||= []).push(v);
  }
  let best = null, bestV = -Infinity;
  for (const [k, vs] of Object.entries(groups)) {
    const mean = vs.reduce((a, b) => a + b, 0) / vs.length;
    if (mean > bestV) (bestV = mean), (best = k);
  }
  return best;
}

/**
 * Treatment priors for the Idea Engine.
 * Cold start (<10 videos): rotate deliberately so the store gets a spread to learn from.
 * Afterwards: exploit the best recent treatment, but explore ~1 run in 5.
 */
export function treatmentPriors(seed) {
  const rows = readStore().filter((r) => r.window === '24h');
  const published = new Set(rows.map((r) => r.post_id)).size;
  const rnd = seededRandom(seed);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const recentFormats = rows.slice(-5).map((r) => r.treatment?.format_archetype);

  if (published < 10) {
    return {
      mode: 'cold_start',
      published,
      hook_archetype: HOOK_ARCHETYPES[published % HOOK_ARCHETYPES.length],
      format_archetype: FORMAT_ARCHETYPES[published % FORMAT_ARCHETYPES.length],
      pacing: PACINGS[published % PACINGS.length],
      avoid_formats: [],
    };
  }
  const explore = rnd() < config().run.exploration_share;
  const recent = rows.slice(-30);
  const overused = FORMAT_ARCHETYPES.filter((f) => recentFormats.filter((x) => x === f).length >= 3);
  return {
    mode: explore ? 'explore' : 'exploit',
    published,
    hook_archetype: explore ? pick(HOOK_ARCHETYPES) : bestBy(recent, 'hook_archetype', 'hold_3s') || bestBy(recent, 'hook_archetype', 'avg_view_pct') || pick(HOOK_ARCHETYPES),
    format_archetype: explore ? pick(FORMAT_ARCHETYPES) : bestBy(recent, 'format_archetype', 'avg_view_pct') || pick(FORMAT_ARCHETYPES),
    pacing: explore ? pick(PACINGS) : bestBy(recent, 'pacing', 'avg_view_pct') || 'measured',
    avoid_formats: overused,
  };
}
