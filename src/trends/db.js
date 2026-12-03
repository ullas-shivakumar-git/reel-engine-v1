// trends.db: written only by the Trend Engine; everyone else opens it read-only.
import path from 'node:path';
import { DATA_DIR } from '../core/paths.js';
import { openDb, tx, json } from '../core/sqlite.js';

export { tx, json };

export const TRENDS_DB = () => path.join(DATA_DIR, 'trends.db');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS trends (
  key TEXT PRIMARY KEY,            -- wd:Q123 | meme:slug | tag:slug | slang:slug | q:slug
  kind TEXT NOT NULL,              -- entity | event | concept | meme_template | hashtag | slang | unknown
  subkind TEXT,                    -- film, human, armed_conflict ... (from Wikidata)
  name TEXT NOT NULL,
  description TEXT,
  wiki_title TEXT,
  qid TEXT,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS aliases (
  alias TEXT PRIMARY KEY,          -- lower-case name as a source spelled it
  key TEXT NOT NULL,
  source TEXT
);
CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL,
  date TEXT NOT NULL,
  region TEXT NOT NULL,            -- IN | US | global
  source TEXT NOT NULL,
  metric TEXT NOT NULL,            -- views | traffic | post_count | uses | rank | views_per_day | velocity | mention
  value REAL,
  title TEXT,
  url TEXT NOT NULL DEFAULT '',
  UNIQUE (source, key, date, region, metric, url)
);
CREATE INDEX IF NOT EXISTS obs_day ON observations (date, key);
CREATE TABLE IF NOT EXISTS daily (
  key TEXT NOT NULL,
  date TEXT NOT NULL,
  region TEXT NOT NULL,
  breadth INTEGER, velocity REAL, magnitude REAL, freshness REAL,
  attention REAL,                  -- 0..1, how much attention it has
  status TEXT,                     -- new | rising | peaking | fading
  rank INTEGER,
  PRIMARY KEY (key, date, region)
);
CREATE INDEX IF NOT EXISTS daily_rank ON daily (date, region, attention DESC);
CREATE TABLE IF NOT EXISTS picks (       -- AI call 1: the day's best 20 for short videos
  date TEXT NOT NULL,
  rank INTEGER NOT NULL,
  key TEXT NOT NULL,
  why TEXT,                              -- why it is interesting now, one line
  angles TEXT,                           -- JSON: up to 2 angle hints
  PRIMARY KEY (date, key)
);
CREATE TABLE IF NOT EXISTS runs (
  date TEXT NOT NULL, started TEXT NOT NULL, finished TEXT,
  ok TEXT, failed TEXT, counts TEXT
);
`;

/** Older databases called trends "assets" and kept long AI write-ups; move them over once. */
function migrate(db) {
  const has = (t) => Boolean(db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`).get(t));
  if (has('assets') && !has('trends')) db.exec('ALTER TABLE assets RENAME TO trends');
  db.exec('DROP TABLE IF EXISTS asset_info');
}

export function openTrends({ readOnly = false } = {}) {
  if (readOnly) return openDb(TRENDS_DB(), '', true);
  const db = openDb(TRENDS_DB(), '');
  migrate(db);
  db.exec(SCHEMA);
  return db;
}
