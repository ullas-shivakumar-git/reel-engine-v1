import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
// ACE_RUNS_DIR / ACE_DATA_DIR / ACE_OUTBOX_DIR let tests (or a second channel) use their own stores
export const RUNS_DIR = process.env.ACE_RUNS_DIR || path.join(ROOT, 'runs');
export const DATA_DIR = process.env.ACE_DATA_DIR || path.join(ROOT, 'data');
export const VISUAL_DIR = path.join(ROOT, 'visual-system');
export const TOOLS_DIR = path.join(ROOT, 'tools');
export const BEDS_DIR = path.join(ROOT, 'audio', 'beds');
export const OUTBOX_DIR = process.env.ACE_OUTBOX_DIR || path.join(ROOT, 'outbox');

export const TOPICS_INDEX = path.join(DATA_DIR, 'published_topics.json');
export const PERF_STORE = path.join(DATA_DIR, 'performance.jsonl');
export const MANUAL_TOPICS = path.join(DATA_DIR, 'topics.txt');

export function runDir(jobId) {
  return path.join(RUNS_DIR, jobId);
}

export function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

export function readJson(p, fallback = undefined) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    if (fallback !== undefined) return fallback;
    throw e;
  }
}

export function writeJson(p, obj) {
  ensureDir(path.dirname(p));
  const tmp = p + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, p);
}
