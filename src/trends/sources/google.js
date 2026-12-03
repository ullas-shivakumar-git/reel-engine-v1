// Google Trends daily searches (per region) and Google News top stories (per region).
// Both are public RSS feeds with no key. They are unofficial, so they may change shape.
import { rss, number, stripPublisher } from '../format.js';

export const googleTrends = {
  name: 'gtrends',
  async fetch({ get, regions }) {
    const out = [];
    for (const region of regions) {
      for (const it of rss(await get(`https://trends.google.com/trending/rss?geo=${region}`, { as: 'text' })).slice(0, 25)) {
        out.push({ source: 'gtrends', region, name: it.title, metric: 'traffic', value: number(it.traffic) ?? 0, title: it.news[0]?.title || null, url: it.news[0]?.url || '' });
      }
    }
    return out;
  },
};

/** Headlines are not things, so this source only adds evidence to assets other sources found. */
export const googleNews = {
  name: 'gnews',
  async fetch({ get, regions }) {
    const out = [];
    for (const region of regions) {
      const q = new URLSearchParams({ hl: `en-${region}`, gl: region, ceid: `${region}:en` });
      for (const it of rss(await get(`https://news.google.com/rss?${q}`, { as: 'text' })).slice(0, 40)) {
        out.push({ source: 'gnews', region, evidenceOnly: true, metric: 'mention', value: 1, title: stripPublisher(it.title), url: it.link });
      }
    }
    return out;
  },
};
