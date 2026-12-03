// Wikipedia "most read" (what people are trying to understand) and "In the news" (curated world events).
// One free call; it already carries the Wikidata ID, a description and 5 days of views.
import { text } from '../format.js';

const SKIP = /^(Main Page|Special:|Wikipedia:|Portal:|File:|Help:|Talk:|Deaths in|List of|\d{4} in)/;

export default {
  name: 'wikimedia',
  async fetch({ get, date }) {
    const day = (d) => `https://api.wikimedia.org/feed/v1/wikipedia/en/featured/${d.replace(/-/g, '/')}`;
    const prev = new Date(Date.parse(date) - 864e5).toISOString().slice(0, 10);
    const feed = await get(day(date)).catch(() => get(day(prev)));
    const out = [];
    for (const a of (feed.mostread?.articles || []).slice(0, 40)) {
      if (SKIP.test(a.normalizedtitle || '')) continue;
      const hist = (a.view_history || []).map((h) => h.views);
      const before = hist.slice(0, -1).filter((v) => v > 0);
      const base = { source: 'wikimedia', region: 'global', name: a.normalizedtitle, qid: a.wikibase_item, wiki: a.normalizedtitle, desc: text(a.description, 200), url: `https://en.wikipedia.org/wiki/${a.titles?.canonical || ''}` };
      out.push({ ...base, metric: 'views', value: a.views });
      if (before.length) out.push({ ...base, metric: 'velocity', value: Math.round((a.views / (before.reduce((x, y) => x + y, 0) / before.length)) * 100) / 100 });
    }
    for (const n of feed.news || []) {
      const story = text(n.story, 300);
      for (const l of (n.links || []).slice(0, 3)) {
        out.push({ source: 'wiki_news', region: 'global', name: l.normalizedtitle, qid: l.wikibase_item, wiki: l.normalizedtitle, desc: text(l.description, 200), metric: 'mention', value: 1, title: story, kind: 'event' });
      }
    }
    return out;
  },
};
