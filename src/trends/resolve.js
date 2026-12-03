// Resolve: give every signal one asset key, so the same thing seen by five sources becomes
// one asset. Wikipedia/Wikidata is the shared ID system: wd:<QID> whenever a match exists.
import { aliasOf, keyFor, titleMatches, text } from './format.js';

// Wikidata "instance of" (P31) -> our subkind. Anything else stays as found in the description.
const P31 = {
  Q11424: 'film', Q5398426: 'tv_series', Q21191270: 'tv_episode', Q7889: 'video_game', Q482994: 'album', Q134556: 'song', Q7366: 'song',
  Q5: 'human', Q6256: 'country', Q3624078: 'country', Q515: 'city', Q1549591: 'city', Q35657: 'state', Q23442: 'island',
  Q180684: 'armed_conflict', Q198: 'war', Q831663: 'military_operation', Q645883: 'military_operation', Q2223653: 'terrorist_attack',
  Q40231: 'election', Q7278: 'political_party', Q8065: 'natural_disaster', Q7944: 'earthquake', Q8092: 'tropical_cyclone', Q3839081: 'disaster',
  Q16510064: 'sports_event', Q27020041: 'sports_season', Q13406554: 'sports_competition', Q476028: 'sports_club', Q847017: 'sports_club',
  Q4830453: 'company', Q43229: 'organization', Q7397: 'software', Q431289: 'brand', Q2424752: 'product', Q16521: 'species',
  Q1656682: 'event', Q1190554: 'event', Q132241: 'festival', Q1197685: 'holiday', Q2334719: 'court_case',
};
const EVENTS = new Set(['armed_conflict', 'war', 'military_operation', 'terrorist_attack', 'election', 'natural_disaster', 'earthquake', 'tropical_cyclone', 'disaster', 'sports_event', 'sports_competition', 'sports_season', 'event', 'festival', 'holiday', 'court_case']);

const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** Wikipedia titles -> {title: {qid, description, title}} (follows redirects). 50 titles per call. */
async function pageInfo(get, titles) {
  const out = {};
  for (const c of chunks([...new Set(titles)], 50)) {
    const j = await get(`https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageprops|description&ppprop=wikibase_item&titles=${encodeURIComponent(c.join('|'))}`);
    const back = {};
    for (const r of [...(j.query?.normalized || []), ...(j.query?.redirects || [])]) back[r.to] = [...(back[r.to] || []), r.from, ...(back[r.from] || [])];
    for (const p of Object.values(j.query?.pages || {})) {
      if (!p.pageprops?.wikibase_item) continue;
      const v = { qid: p.pageprops.wikibase_item, description: text(p.description, 200), title: p.title };
      for (const t of [p.title, ...(back[p.title] || [])]) out[t] = v;
    }
  }
  return out;
}

/** QIDs -> subkind, from Wikidata P31. 50 per call. */
async function subkinds(get, qids) {
  const out = {};
  for (const c of chunks([...new Set(qids)], 50)) {
    const j = await get(`https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids=${c.join('|')}`);
    for (const [q, e] of Object.entries(j.entities || {})) {
      const ids = (e.claims?.P31 || []).map((x) => x.mainsnak?.datavalue?.value?.id);
      out[q] = ids.map((id) => P31[id]).find(Boolean) || null;
    }
  }
  return out;
}

/** Search Wikipedia for a short name; accept only a title that really matches. */
async function search(get, name) {
  const j = await get(`https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=${encodeURIComponent(name)}`);
  const t = j.query?.search?.[0]?.title;
  return t && titleMatches(name, t) ? t : null;
}

/**
 * signals -> { assets: Map key->asset, obs: [observation] }
 * knownAlias(alias) returns a key already stored, so names are looked up once ever.
 */
export async function resolve(signals, { get, date, knownAlias, maxSearch = 60, log = () => {} }) {
  const assets = new Map();
  const aliases = [];
  const put = (key, a) => {
    const cur = assets.get(key);
    assets.set(key, { key, ...a, ...cur, description: cur?.description || a.description, subkind: cur?.subkind || a.subkind });
    return key;
  };
  const main = signals.filter((s) => !s.evidenceOnly);

  // 1. names to look up on Wikipedia: those without an ID or fixed key, not seen before
  const lookup = new Map();
  for (const s of main) if (!s.qid && !s.key && !knownAlias(aliasOf(s.name))) lookup.set(aliasOf(s.name), s.name);
  const found = {};
  let searched = 0;
  for (const [a, name] of lookup) {
    if (searched++ >= maxSearch) break;
    try { found[a] = await search(get, name); } catch (e) { log(`resolve: search failed for "${name}": ${e.message}`); }
  }
  const info = await pageInfo(get, Object.values(found).filter(Boolean)).catch((e) => (log(`resolve: page info failed: ${e.message}`), {}));

  // 2. a key for every signal
  for (const s of main) {
    const a = aliasOf(s.name);
    let key = s.qid ? `wd:${s.qid}` : s.key || knownAlias(a);
    if (!key) {
      const hit = found[a] && info[found[a]];
      key = hit ? `wd:${hit.qid}` : keyFor('q', s.name);
      if (hit) s.wiki = hit.title, s.qid = hit.qid, s.desc = s.desc || hit.description;
    }
    s.key = key;
    put(key, {
      kind: s.kind || (key.startsWith('wd:') ? 'entity' : 'unknown'),
      subkind: s.category || null,
      name: s.wiki || s.name, description: s.desc || null, wiki_title: s.wiki || null, qid: key.startsWith('wd:') ? key.slice(3) : null,
    });
    if (a) aliases.push({ alias: a, key, source: s.source });
  }

  // 3. what kind of thing each Wikidata asset is
  const qids = [...assets.values()].filter((x) => x.qid).map((x) => x.qid);
  const sk = await subkinds(get, qids).catch((e) => (log(`resolve: Wikidata failed: ${e.message}`), {}));
  for (const x of assets.values()) {
    if (x.qid && sk[x.qid]) x.subkind = sk[x.qid];
    if (x.subkind && EVENTS.has(x.subkind) && x.kind === 'entity') x.kind = 'event';
  }

  // 4. headlines and popular videos become evidence on the assets they mention
  const names = [...assets.values()].filter((x) => x.name.length >= 4 && !x.key.startsWith('q:') || x.kind === 'hashtag')
    .map((x) => ({ key: x.key, re: new RegExp(`(^|[^\\p{L}\\p{N}])${x.name.replace(/^#/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'iu') }));
  const obs = [];
  for (const s of signals) {
    if (!s.evidenceOnly) { obs.push(toObs(s, date)); continue; }
    for (const n of names) if (n.re.test(s.title || '')) obs.push(toObs({ ...s, key: n.key }, date));
  }
  return { assets, obs, aliases };
}

export const toObs = (s, date) => ({ key: s.key, date, region: s.region, source: s.source, metric: s.metric, value: s.value ?? null, title: s.title || null, url: s.url || '' });
