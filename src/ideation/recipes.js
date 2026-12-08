// Recipes: code decides which seeds may become which kind of idea; the AI only writes the idea.
//
//   1. type every seed     trends by kind (film, event, meme...), evergreen as question or premise
//   2. eligible slots      every (recipe, seed) pair a format card allows
//   3. choose ~12 slots    balanced: both formats, max per recipe, evergreen share, fresh trends
//
// A recipe lists the seed groups it accepts. A seed in no group (a person, a war, an election,
// a headline we could not identify) simply has no recipe, so it never becomes an idea.
import { tokens } from '../trends/format.js';

/** Trend subkinds/kinds -> recipe groups. */
export const GROUPS = {
  media: ['film', 'tv_series', 'tv_episode', 'video_game', 'album', 'song'],
  product: ['product', 'software', 'brand', 'company'],
  event: ['event', 'festival', 'holiday', 'sports_event', 'sports_competition', 'sports_season'],
  nature: ['species', 'natural_disaster', 'earthquake', 'tropical_cyclone'],
  concept: ['concept'],
  meme: ['meme_template'],
  hashtag: ['hashtag'],
};

// when Wikidata gave no type, the one-line description usually says what it is
const DESCRIBED = [
  ['media', /\b(film|movie|tv series|television series|series|video game|album|single|song|anime|sitcom)\b/i],
  ['product', /\b(company|brand|smartphone|phone|app|software|car model|console|retailer|airline)\b/i],
  ['event', /\b(festival|holiday|tournament|championship|cup|league season|olympics|award ceremony|premiere|launch)\b/i],
  ['nature', /\b(species|comet|meteor|eclipse|volcano|aurora|hurricane|cyclone|earthquake)\b/i],
];

/**
 * The group a trend belongs to, or null (no recipe will take it). Headlines we could not tie to a
 * Wikipedia article (q: keys) get no group: a news sentence is not a thing to explain or a backdrop.
 */
export function trendGroup(t) {
  if (String(t.key || '').startsWith('q:')) return null;
  for (const [g, kinds] of Object.entries(GROUPS)) if (kinds.includes(t.subkind) || kinds.includes(t.kind)) return g;
  if (t.subkind) return null; // typed as something no recipe takes (a person, a war, an election...)
  for (const [g, re] of DESCRIBED) if (re.test(t.description || '')) return g;
  return null;
}

/** A real quantity (not a year or an age): "2 million views", "40%", "1,200 flights". */
export const NUMBER = /\b\d[\d,.]*\s*(%|percent|million|billion|thousand|crore|lakh|k\b|views|people|users|flights|tonnes|km|miles)/i;

/** Evergreen lines: "explain: ..." / "story: ..." force the type; otherwise Why/How/What... is a question. */
export function evergreenType(title) {
  const m = /^\s*(explain|story)\s*:\s*/i.exec(title);
  if (m) return { type: m[1].toLowerCase() === 'explain' ? 'question' : 'premise', title: title.slice(m[0].length).trim() };
  return { type: /^(why|how|what|when|where|who|which|is|are|can|does|do)\b/i.test(title.trim()) ? 'question' : 'premise', title: title.trim() };
}

const GENERIC = new Set(['why', 'how', 'what', 'when', 'where', 'who', 'the', 'and', 'for', 'with', 'does', 'into', 'from', 'out', 'this', 'that', 'your', 'you', 'are', 'can', 'make', 'makes', 'get', 'gets', 'work', 'works', 'like', 'more', 'most', 'its']);
const meaningful = (s) => new Set(tokens(s).filter((w) => !GENERIC.has(w)));

/**
 * E3 link check: a trend leads to an evergreen question only when they share a meaningful word
 * in what the trend is ABOUT (its why and angle hints), not just its name. So "ICE" (the agency)
 * does not link to "Why ice floats", but a heatwave whose angle mentions sweat links to "Why we sweat".
 */
export function linked(trend, question) {
  const about = meaningful([trend.why, ...(trend.angles || [])].join(' '));
  const name = meaningful(trend.name);
  return [...meaningful(question)].some((w) => about.has(w) && !name.has(w));
}

/** Every (recipe, seed) pair the format cards allow. */
export function eligibleSlots({ formats, trends, evergreen }) {
  const out = [];
  for (const f of formats) {
    for (const r of f.recipes || []) {
      for (const a of r.accepts) {
        if (a === 'question' || a === 'premise') {
          for (const e of evergreen) if (e.type === a) out.push({ format: f.id, recipe: r, seeds: [e] });
        } else if (a === 'trend+question') {
          for (const t of trends) for (const e of evergreen) if (e.type === 'question' && linked(t, e.title)) out.push({ format: f.id, recipe: r, seeds: [t, e] });
        } else if (a === 'number') {
          for (const t of trends) if (trendGroup(t) && !['meme', 'hashtag'].includes(trendGroup(t)) && NUMBER.test(`${t.name} ${t.why}`)) out.push({ format: f.id, recipe: r, seeds: [t] });
        } else {
          for (const t of trends) if (trendGroup(t) === a) out.push({ format: f.id, recipe: r, seeds: [t] });
        }
      }
    }
  }
  return out;
}

/**
 * Choose a balanced set: take recipes in turn (round robin), best seed first, at most
 * `perRecipe` slots per recipe and `perSeed` per seed, until `n` slots; reserve places for evergreen.
 */
export function chooseSlots(eligible, { n = 12, perRecipe, perSeed = 2, evergreenMin = 3 } = {}) {
  // fewer recipes in use (one format) means more slots each, so we still reach n
  const used = new Set(eligible.map((s) => `${s.format}:${s.recipe.id}`)).size || 1;
  perRecipe ??= Math.max(3, Math.ceil(n / used));
  const seedId = (s) => s.key || s.title;
  const rank = (slot) => Math.min(...slot.seeds.map((s) => s.rank ?? 50));
  const byRecipe = new Map();
  for (const s of [...eligible].sort((a, b) => rank(a) - rank(b))) {
    const k = `${s.format}:${s.recipe.id}`;
    if (!byRecipe.has(k)) byRecipe.set(k, []);
    byRecipe.get(k).push(s);
  }
  const chosen = [], perR = new Map(), perS = new Map();
  const take = (s) => {
    const k = `${s.format}:${s.recipe.id}`;
    if ((perR.get(k) || 0) >= perRecipe || s.seeds.some((x) => (perS.get(seedId(x)) || 0) >= perSeed) || chosen.includes(s)) return false;
    chosen.push(s);
    perR.set(k, (perR.get(k) || 0) + 1);
    for (const x of s.seeds) perS.set(seedId(x), (perS.get(seedId(x)) || 0) + 1);
    return true;
  };
  // evergreen first, up to the reserved share
  const ever = eligible.filter((s) => s.seeds.every((x) => x.type));
  for (const s of ever) { if (chosen.length >= evergreenMin) break; take(s); }
  // then round robin over recipes
  const lists = [...byRecipe.values()];
  for (let progress = true; chosen.length < n && progress;) {
    progress = false;
    for (const list of lists) {
      const next = list.find((s) => !chosen.includes(s) && take(s));
      if (next) progress = true;
      if (chosen.length >= n) break;
    }
  }
  return chosen.map((s, i) => ({ ...s, id: `s${i + 1}` }));
}
