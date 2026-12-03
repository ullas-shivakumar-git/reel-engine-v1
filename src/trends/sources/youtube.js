// YouTube Data API (free key, 10,000 units a day). The key goes in a header, never in a URL.
// - popular: the most popular videos per region (1 unit each), used as evidence.
// - shorts: for the day's top assets, the best Shorts of the last 7 days (about 101 units each).
import { duration, text } from '../format.js';

const API = 'https://www.googleapis.com/youtube/v3';
const auth = () => ({ headers: { 'x-goog-api-key': process.env.YT_API_KEY } });
const DAY = 864e5;

function video(v) {
  const views = Number(v.statistics?.viewCount || 0);
  const age = Math.max(0.5, (Date.now() - Date.parse(v.snippet.publishedAt)) / DAY);
  return { id: v.id, title: text(v.snippet.title, 150), sec: duration(v.contentDetails?.duration), views, views_per_day: Math.round(views / age) };
}

export const youtubePopular = {
  name: 'yt_popular',
  needsKey: 'YT_API_KEY',
  async fetch({ get, regions }) {
    const out = [];
    for (const region of regions) {
      const j = await get(`${API}/videos?part=snippet,contentDetails,statistics&chart=mostPopular&maxResults=50&regionCode=${region}`, auth());
      for (const v of (j.items || []).map(video)) {
        out.push({ source: 'yt_popular', region, evidenceOnly: true, metric: 'views', value: v.views, title: v.title, url: `https://youtu.be/${v.id}` });
      }
    }
    return out;
  },
};

/** Observations for one asset: its best recent Shorts in one region. */
export async function shortsFor(get, asset, region) {
  const after = new Date(Date.now() - 7 * DAY).toISOString();
  const q = new URLSearchParams({ part: 'snippet', type: 'video', videoDuration: 'short', order: 'viewCount', maxResults: '10', q: asset.name, publishedAfter: after, regionCode: region, relevanceLanguage: 'en' });
  const found = await get(`${API}/search?${q}`, auth());
  const ids = (found.items || []).map((i) => i.id?.videoId).filter(Boolean);
  if (!ids.length) return [];
  const d = await get(`${API}/videos?part=snippet,contentDetails,statistics&id=${ids.join(',')}`, auth());
  return (d.items || []).map(video).filter((v) => v.sec > 0 && v.sec <= 180).sort((a, b) => b.views_per_day - a.views_per_day).slice(0, 3)
    .map((v) => ({ source: 'yt_shorts', region, key: asset.key, metric: 'views_per_day', value: v.views_per_day, title: v.title, url: `https://youtu.be/${v.id}` }));
}
