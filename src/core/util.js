export function slugify(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(the|a|an|of|and|why|how|what|do|does|is|are)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

export function words(s) {
  return String(s).trim().split(/\s+/).filter(Boolean);
}

export function wordCount(s) {
  return words(s).length;
}

/** Normalise a token for script-vs-transcript comparison. */
export function normToken(w) {
  return String(w)
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9%]/g, '');
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function numWords(n) {
  if (n < 20) return [ONES[n]];
  if (n < 100) return [TENS[Math.floor(n / 10)], ...(n % 10 ? [ONES[n % 10]] : [])];
  if (n < 1000) return [ONES[Math.floor(n / 100)], 'hundred', ...(n % 100 ? numWords(n % 100) : [])];
  if (n < 1e6) return [...numWords(Math.floor(n / 1000)), 'thousand', ...(n % 1000 ? numWords(n % 1000) : [])];
  return [String(n)];
}

/**
 * Comparison tokens for one written/transcribed word: splits CamelCase and hyphens,
 * spells out integers, and turns % into "percent", so "9%" == "nine percent" and
 * "AnythingClub" == "Anything Club".
 */
export function compareTokens(w) {
  const parts = String(w)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-–—/]/g, ' ')
    .replace(/%/g, ' percent')
    .split(/\s+/);
  const out = [];
  for (const p of parts) {
    const t = normToken(p);
    if (!t) continue;
    const num = t.replace(/,/g, '');
    if (/^\d+$/.test(num) && Number(num) < 1e6) out.push(...numWords(Number(num)));
    else out.push(t);
  }
  return out;
}

export class TimeoutError extends Error {}

export function withTimeout(promise, ms, label) {
  let timer;
  const t = new Promise((_, rej) => {
    timer = setTimeout(() => rej(new TimeoutError(`${label} exceeded ${Math.round(ms / 1000)}s cap`)), ms);
  });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}

export function round(n, d = 3) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

/** Deterministic PRNG so "random" choices are reproducible per job. */
export function seededRandom(seedStr) {
  let h = 2166136261;
  for (const c of String(seedStr)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

/** Levenshtein alignment between two token arrays; returns pairs [i|-1, j|-1]. */
export function alignTokens(a, b) {
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = 0; i <= n; i++) dp[i][0] = i;
  for (let j = 0; j <= m; j++) dp[0][j] = j;
  for (let i = 1; i <= n; i++)
    for (let j = 1; j <= m; j++) {
      const sub = dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      dp[i][j] = Math.min(sub, dp[i - 1][j] + 1, dp[i][j - 1] + 1);
    }
  const pairs = [];
  let i = n, j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      pairs.push([i - 1, j - 1]); i--; j--;
    } else if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      pairs.push([i - 1, -1]); i--;
    } else {
      pairs.push([-1, j - 1]); j--;
    }
  }
  return { distance: dp[n][m], pairs: pairs.reverse() };
}
