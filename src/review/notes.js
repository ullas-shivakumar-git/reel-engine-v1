// Review notes: one format for every checker (code, AI or you), stored in runs/<job>/review.json.
// See research/R2-reviewer-design.md section 3.
//
//   { id, key, gate, by, beat, at, severity, issue, evidence, fix_hint, fix_route, status, dismiss_reason }
//
// `key` says "the same problem": when a check runs again, a note with the same key keeps
// what you decided about it (dismissed stays dismissed), so re-running never undoes your work.
import fs from 'node:fs';
import { artifact } from '../core/state.js';
import { readJson, writeJson } from '../core/paths.js';

export const SEVERITIES = ['block', 'fix', 'polish'];

/** One note, with defaults. `key` defaults to gate + checker + beat + issue. */
export function note({ gate, by, beat = null, at = null, severity = 'fix', issue, evidence = '', fix_hint = '', fix_route = 'you', key }) {
  return {
    key: key || `${gate}|${by}|${beat || '-'}|${issue}`,
    gate, by, beat, at: at == null ? null : Math.round(at * 10) / 10,
    severity: SEVERITIES.includes(severity) ? severity : 'fix',
    issue: String(issue).slice(0, 200), evidence: String(evidence || '').slice(0, 300), fix_hint: String(fix_hint || '').slice(0, 200),
    fix_route, status: 'open', dismiss_reason: null,
  };
}

export function loadReview(state) {
  const r = readJson(artifact(state, 'review.json'), null);
  return r && Array.isArray(r.notes) ? r : { notes: [], runs: {}, extra: {} };
}

/**
 * Replace every note made by checkers whose name starts with one of `owners` (e.g. "code:"),
 * keeping your decisions on notes that come back with the same key. Notes from other checkers stay.
 */
export function saveNotes(state, owners, fresh, extra = {}) {
  const r = loadReview(state);
  const mine = (n) => owners.some((o) => n.by.startsWith(o));
  const old = new Map(r.notes.filter(mine).map((n) => [n.key, n]));
  const kept = r.notes.filter((n) => !mine(n));
  const next = fresh.map((n) => {
    const was = old.get(n.key);
    return was && was.status !== 'open' ? { ...n, status: was.status, dismiss_reason: was.dismiss_reason } : n;
  });
  const all = [...kept, ...next];
  // stable short ids, in order: block first, then fix, then polish, then by time
  all.sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || (a.at ?? 999) - (b.at ?? 999));
  all.forEach((n, i) => { n.id = `n${i + 1}`; });
  const out = { notes: all, runs: { ...r.runs, ...Object.fromEntries(owners.map((o) => [o, new Date().toISOString()])) }, extra: { ...r.extra, ...extra } };
  writeJson(artifact(state, 'review.json'), out);
  return out;
}

/** You decide about one note: 'fixed', 'dismissed' (say why: it teaches the reviewer) or 'open' again. */
export function setStatus(state, id, status, reason = null) {
  const r = loadReview(state);
  const n = r.notes.find((x) => x.id === id);
  if (!n) throw new Error('No such note. Reload the page.');
  n.status = ['open', 'fixed', 'dismissed'].includes(status) ? status : 'open';
  n.dismiss_reason = n.status === 'dismissed' ? String(reason || '').slice(0, 200) || null : null;
  writeJson(artifact(state, 'review.json'), r);
  return n;
}

export const hasReview = (state) => fs.existsSync(artifact(state, 'review.json'));
