// ideation.db: one row per day's ideation, one dossier per idea. Each stage adds its layer to
// the dossier (idea -> storyboard -> story -> review -> script), so later stages, and finally
// the animation, work from everything learned before them.
import path from 'node:path';
import { DATA_DIR } from '../core/paths.js';
import { openDb, tx, json } from '../core/sqlite.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS ideations (
  id TEXT PRIMARY KEY,             -- 2026-12-03-1
  date TEXT NOT NULL,
  stage TEXT,                      -- last finished stage
  status TEXT NOT NULL,            -- running | done | failed
  ai_calls INTEGER NOT NULL DEFAULT 0,
  job_id TEXT,                     -- the run created for the winner
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS dossiers (
  ideation_id TEXT NOT NULL,
  id TEXT NOT NULL,                -- d1..d8
  rank INTEGER,
  status TEXT NOT NULL,            -- idea | storyboard | story | winner | out
  out_reason TEXT,
  data TEXT NOT NULL,              -- JSON: every layer so far
  PRIMARY KEY (ideation_id, id)
);
`;

export const openIdeation = ({ readOnly = false } = {}) => openDb(path.join(DATA_DIR, 'ideation.db'), SCHEMA, readOnly);

export function newIdeation(db, date) {
  const n = db.prepare('SELECT count(*) n FROM ideations WHERE date = ?').get(date).n + 1;
  const id = `${date}-${n}`;
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO ideations (id, date, status, created_at, updated_at) VALUES (?, ?, 'running', ?, ?)`).run(id, date, now, now);
  return id;
}

export function update(db, id, fields) {
  const keys = Object.keys(fields);
  db.prepare(`UPDATE ideations SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => fields[k]), new Date().toISOString(), id);
}

export function saveDossiers(db, ideationId, list) {
  const put = db.prepare(`INSERT INTO dossiers (ideation_id, id, rank, status, out_reason, data) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (ideation_id, id) DO UPDATE SET rank = excluded.rank, status = excluded.status, out_reason = excluded.out_reason, data = excluded.data`);
  tx(db, () => {
    for (const d of list) put.run(ideationId, d.id, d.rank ?? null, d.status, d.out_reason ?? null, JSON.stringify(d.data));
  });
}

export function dossiers(db, ideationId) {
  return db.prepare('SELECT * FROM dossiers WHERE ideation_id = ? ORDER BY coalesce(rank, 99), id').all(ideationId).map((d) => ({ ...d, data: json(d.data, {}) }));
}

export const latest = (db) => db.prepare('SELECT * FROM ideations ORDER BY created_at DESC LIMIT 1').get();
