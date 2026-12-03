import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson } from './paths.js';

// Minimal .env loader so the engine has zero config dependencies.
function loadDotEnv() {
  const p = path.join(ROOT, '.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (!m || line.trim().startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[m[1]] === undefined) process.env[m[1]] = v;
  }
}

let cached;
export function config() {
  if (cached) return cached;
  loadDotEnv();
  cached = readJson(path.join(ROOT, 'engine.config.json'));
  return cached;
}

export function visualSystemVersion() {
  try {
    return fs.readFileSync(path.join(ROOT, 'visual-system', 'VERSION'), 'utf8').trim();
  } catch {
    return 'unversioned';
  }
}
