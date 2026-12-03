import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RUNS_DIR, runDir, readJson, writeJson, ensureDir } from './paths.js';
import { config, visualSystemVersion } from './config.js';

/** RunState, per the data contract. Every stage reads and writes only through this file. */
export function createRun(extra = {}) {
  const cfg = config();
  const job_id = crypto.randomUUID();
  const dir = ensureDir(runDir(job_id));
  ensureDir(path.join(dir, 'assets'));
  const state = {
    job_id,
    created_at: new Date().toISOString(),
    phase: 'A',
    stage: null,
    completed: [],
    outputs: {},
    max_render_sec: cfg.render.max_render_sec,
    max_llm_calls: cfg.llm.max_calls_per_run,
    llm_calls_used: 0,
    system_version: visualSystemVersion(),
    fps: cfg.render.fps,
    exit: null,
    errors: [],
    timings_sec: {},
    ...extra,
  };
  saveState(state);
  return state;
}

export function loadState(jobId) {
  return readJson(path.join(runDir(jobId), 'state.json'));
}

export function saveState(state) {
  state.updated_at = new Date().toISOString();
  writeJson(path.join(runDir(state.job_id), 'state.json'), state);
}

export function listRuns() {
  if (!fs.existsSync(RUNS_DIR)) return [];
  return fs
    .readdirSync(RUNS_DIR)
    .filter((d) => fs.existsSync(path.join(RUNS_DIR, d, 'state.json')))
    .map((d) => readJson(path.join(RUNS_DIR, d, 'state.json')))
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
}

/** Resolve a job id from a prefix, "latest", or full id. */
export function resolveJob(idOrPrefix) {
  const runs = listRuns();
  if (!idOrPrefix || idOrPrefix === 'latest') {
    if (!runs.length) throw new Error('No runs yet.');
    return runs[runs.length - 1].job_id;
  }
  const hits = runs.filter((r) => r.job_id.startsWith(idOrPrefix));
  if (hits.length !== 1) throw new Error(`Job "${idOrPrefix}" matched ${hits.length} runs.`);
  return hits[0].job_id;
}

export function artifact(state, name) {
  return path.join(runDir(state.job_id), name);
}
