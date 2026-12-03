// The one way other services read trends: the day's picks, opened read-only.
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, writeJson } from '../core/paths.js';
import { openTrends, TRENDS_DB, json } from './db.js';

/** The AI's picks for a day (latest by default), best first, with what each trend is and links. */
export function getPicks({ date, limit = 20 } = {}) {
  if (!fs.existsSync(TRENDS_DB())) return [];
  const db = openTrends({ readOnly: true });
  try {
    const day = date || db.prepare('SELECT max(date) d FROM picks').get()?.d;
    if (!day) return [];
    const links = db.prepare(`SELECT DISTINCT url FROM observations WHERE key = ? AND date = ? AND url != '' LIMIT 3`);
    return db.prepare(`SELECT p.rank, p.key, p.why, p.angles, t.name, t.kind, t.subkind, t.description,
        (SELECT max(attention) FROM daily d WHERE d.key = p.key AND d.date = p.date) score,
        (SELECT max(status) FROM daily d WHERE d.key = p.key AND d.date = p.date) status
      FROM picks p JOIN trends t ON t.key = p.key WHERE p.date = ? ORDER BY p.rank LIMIT ?`).all(day, limit)
      .map((r) => ({ ...r, date: day, angles: json(r.angles, []), links: links.all(r.key, day).map((x) => x.url) }));
  } finally {
    db.close();
  }
}

/** data/trends/today.json: the day's picks, for you to read. */
export function exportToday() {
  const file = path.join(DATA_DIR, 'trends', 'today.json');
  writeJson(file, { made_at: new Date().toISOString(), picks: getPicks() });
  return file;
}
