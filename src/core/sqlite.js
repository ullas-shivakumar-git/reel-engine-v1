// Shared SQLite helpers (node:sqlite, built into Node 22.13+). Every engine owns its own file
// and opens other engines' files read-only.
import path from 'node:path';
import { ensureDir } from './paths.js';

// node:sqlite still prints an "experimental" warning on load; it works fine, so hide that one line.
const emit = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w?.message || w).includes('SQLite') ? undefined : emit.call(process, w, ...a));
const { DatabaseSync } = await import('node:sqlite');
process.emitWarning = emit;

export function openDb(file, schema, readOnly = false) {
  if (!readOnly) ensureDir(path.dirname(file));
  const db = new DatabaseSync(file, readOnly ? { readOnly: true } : {});
  if (!readOnly) db.exec(`PRAGMA journal_mode = WAL; ${schema}`);
  return db;
}

/** Run fn inside one transaction: much faster for many inserts, and all-or-nothing. */
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

export const json = (s, d = null) => { try { return s == null ? d : JSON.parse(s); } catch { return d; } };
