// Shared formatting helpers for every source. Only generic, pure helpers live here;
// anything specific to one source stays in that source's own file.
import { slugify } from '../core/util.js';

export const KINDS = ['entity', 'event', 'concept', 'meme_template', 'hashtag', 'slang', 'short_format'];

/** HTML/XML entities and CDATA -> plain text, whitespace collapsed. */
export function text(s, max = 300) {
  return String(s ?? '')
    .replace(/^<!\[CDATA\[|\]\]>$/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** "Headline - Publisher" -> "Headline" (Google News appends the publisher). */
export const stripPublisher = (s) => text(s).replace(/\s+[-–|]\s+[^-–|]{2,40}$/, '');

/** "500K+" -> 500000, "2.1M" -> 2100000, "1,234" -> 1234. */
export function number(s) {
  const m = /([\d.,]+)\s*([KMB])?/i.exec(String(s ?? ''));
  if (!m) return null;
  const n = parseFloat(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1)) : null;
}

/** ISO 8601 duration from YouTube ("PT1M5S") -> seconds. */
export function duration(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0;
}

export const ymd = (d) => new Date(d).toISOString().slice(0, 10);

/** The alias form of a name: lower case, single spaces, no surrounding punctuation. */
export const aliasOf = (name) => text(name, 200).toLowerCase().replace(/^[#"'\s]+|["'\s.!?]+$/g, '');

export const keyFor = (prefix, name) => `${prefix}:${slugify(name) || 'x'}`;

/** Words of 3+ letters, used to decide whether a Wikipedia search result really matches. */
export const tokens = (s) => aliasOf(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);

/** A Wikipedia title matches a query when every meaningful query word starts a title word. */
export function titleMatches(query, title) {
  const q = tokens(query), t = tokens(title);
  if (!q.length || t.length > q.length + 3) return false;
  return q.every((w) => t.some((x) => x.startsWith(w) || w.startsWith(x)));
}

/** Minimal RSS reader: [{title, link, date, source, traffic, news:[{title,url}]}]. */
export function rss(xml) {
  const tag = (s, n) => text(new RegExp(`<${n}[^>]*>([\\s\\S]*?)</${n}>`).exec(s)?.[1], 400);
  return String(xml).split(/<item>/).slice(1).map((it) => ({
    title: tag(it, 'title'),
    link: tag(it, 'link'),
    date: tag(it, 'pubDate'),
    source: tag(it, 'source'),
    traffic: tag(it, 'ht:approx_traffic'),
    news: [...it.matchAll(/<ht:news_item>([\s\S]*?)<\/ht:news_item>/g)].map((m) => ({ title: tag(m[1], 'ht:news_item_title'), url: tag(m[1], 'ht:news_item_url') })).slice(0, 3),
  })).filter((x) => x.title);
}

// Hosts that ask clients to go slowly (Wikimedia rate-limits fast anonymous clients).
const PACE_MS = { 'en.wikipedia.org': 1100, 'www.wikidata.org': 1100, 'api.wikimedia.org': 500, 'wikimedia.org': 500 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fetch helper shared by all sources: a plain User-Agent, a timeout, polite pacing per host,
 * and a retry when a server says "429, try again in N seconds". No personal details are sent;
 * ACE_CONTACT (optional, your choice) is added to the User-Agent, as Wikimedia asks.
 */
export function makeGet(fetchFn = fetch, { wait = sleep } = {}) {
  const last = {};
  const ua = `AnythingClubEngine/1.0 (open-source trend reader${process.env.ACE_CONTACT ? `; ${process.env.ACE_CONTACT}` : ''})`;
  return async (url, { as = 'json', headers = {} } = {}) => {
    const host = new URL(url).host;
    for (let attempt = 0; ; attempt++) {
      const gap = (PACE_MS[host] || 0) - (Date.now() - (last[host] || 0));
      if (gap > 0) await wait(gap);
      last[host] = Date.now();
      const r = await fetchFn(url, { headers: { 'user-agent': ua, ...headers }, signal: AbortSignal.timeout(15000) });
      if (r.status === 429 && attempt < 2) {
        const s = Math.min(30, Number(r.headers.get('retry-after')) || 5);
        await wait(s * 1000);
        continue;
      }
      if (!r.ok) throw new Error(`${r.status} from ${host}`);
      return as === 'json' ? r.json() : r.text();
    }
  };
}
