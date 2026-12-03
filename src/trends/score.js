// Attention score: how much attention an asset has today in one region. Pure functions.
// It does not judge fit for the channel; the AI pick and Ideation do that.

const SIZE_METRICS = new Set(['views', 'traffic', 'post_count', 'uses', 'rank', 'views_per_day']);

/** Percentile (0..1) of each value within its own source+metric, so 2M wiki views and 500 posts compare fairly. */
export function percentiles(obs) {
  const groups = {};
  for (const o of obs) if (SIZE_METRICS.has(o.metric) && o.value != null) (groups[`${o.source}|${o.metric}`] ||= []).push(o.value);
  for (const g of Object.values(groups)) g.sort((a, b) => a - b);
  return (o) => {
    const g = groups[`${o.source}|${o.metric}`];
    if (!g || o.value == null) return null;
    if (g.length === 1) return 0.5;
    let i = 0;
    while (i < g.length && g[i] < o.value) i++;
    return i / (g.length - 1);
  };
}

/**
 * obs: today's observations; firstSeen: key -> date first seen.
 * Returns rows for the daily table: one per asset per region (regional + global evidence).
 */
export function score(obs, { date, regions, firstSeen, weights }) {
  const w = { breadth: 0.35, magnitude: 0.3, velocity: 0.2, freshness: 0.15, ...weights };
  const pct = percentiles(obs);
  const rows = [];
  for (const region of regions) {
    const by = new Map();
    for (const o of obs) if (o.region === region || o.region === 'global') (by.get(o.key) || by.set(o.key, []).get(o.key)).push(o);
    const scored = [];
    for (const [key, list] of by) {
      const sources = new Set(list.map((o) => o.source));
      const mags = list.map(pct).filter((x) => x != null);
      const vels = list.filter((o) => o.metric === 'velocity').map((o) => o.value);
      const velocity = vels.length ? Math.max(...vels) : null;
      const days = Math.max(0, (Date.parse(date) - Date.parse(firstSeen[key] || date)) / 864e5);
      const breadth = sources.size;
      const magnitude = mags.length ? Math.max(...mags) : 0.2; // seen only as a mention: small but real
      const freshness = Math.exp(-days / 5);
      const v = velocity == null ? 0.3 : Math.min(1, Math.max(0, Math.log2(velocity) / 4)); // x16 or more = 1
      const attention = w.breadth * Math.min(breadth, 4) / 4 + w.magnitude * magnitude + w.velocity * v + w.freshness * freshness;
      const status = velocity != null && velocity >= 1.5 ? 'rising' : velocity != null && velocity < 0.7 ? 'fading' : days < 1 ? 'new' : 'peaking';
      scored.push({ key, date, region, breadth, velocity, magnitude: r3(magnitude), freshness: r3(freshness), attention: r3(attention), status });
    }
    scored.sort((a, b) => b.attention - a.attention).forEach((s, i) => rows.push({ ...s, rank: i + 1 }));
  }
  return rows;
}

const r3 = (x) => Math.round(x * 1000) / 1000;
