// Open social networks with public trend endpoints (no key): Bluesky topics and Mastodon hashtags.
// These are the free stand-ins for X, which has no free API.
import { text, keyFor } from '../format.js';

export const bluesky = {
  name: 'bluesky',
  async fetch({ get }) {
    const j = await get('https://public.api.bsky.app/xrpc/app.bsky.unspecced.getTrends?limit=25');
    return (j.trends || []).map((t) => {
      const name = text(t.displayName, 120);
      const headline = name.split(/\s+/).length > 4; // "Labour plans wider BBC licence fee" is a story, not a thing
      return {
        source: 'bluesky', region: 'global', name, metric: 'post_count', value: Number(t.postCount) || 0,
        desc: text(t.description, 200), category: t.category || null, url: `https://bsky.app${t.link || ''}`,
        ...(headline ? { key: keyFor('q', name), kind: 'event', title: name } : {}),
      };
    });
  },
};

export const mastodon = {
  name: 'mastodon',
  async fetch({ get }) {
    const tags = await get('https://mastodon.social/api/v1/trends/tags?limit=20');
    const out = [];
    for (const t of tags) {
      if (!/^[\p{Script=Latin}\d_]+$/u.test(t.name)) continue; // English-language channel: Latin-script tags only
      const uses = (t.history || []).map((h) => Number(h.uses) || 0);
      const base = { source: 'mastodon', region: 'global', name: `#${t.name}`, key: keyFor('tag', t.name), kind: 'hashtag', url: t.url };
      out.push({ ...base, metric: 'uses', value: uses[0] || 0 });
      const before = uses.slice(1).filter((u) => u > 0);
      out.push({ ...base, metric: 'velocity', value: before.length ? Math.round((uses[0] / (before.reduce((a, b) => a + b, 0) / before.length)) * 100) / 100 : 8 });
    }
    return out;
  },
};
