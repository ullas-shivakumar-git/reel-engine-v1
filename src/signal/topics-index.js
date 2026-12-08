import fs from 'node:fs';
import { TOPICS_INDEX, MANUAL_TOPICS, readJson, writeJson } from '../core/paths.js';
import { slugify } from '../core/util.js';

/**
 * Your queue in data/topics.txt, top line first, minus anything made in the last `days`.
 * Stand-in until the separate topic service exists; the Trend Engine no longer picks topics.
 */
export function queuedTopics(days) {
  if (!fs.existsSync(MANUAL_TOPICS)) return [];
  const recent = recentlyPublished(days);
  return fs.readFileSync(MANUAL_TOPICS, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((title, i) => ({ slug: slugify(title), title, demand_score: Math.max(0.5, 0.95 - i * 0.01), source: 'manual', evidence: ['queued in data/topics.txt'] }))
    .filter((c) => c.slug && !recent.has(c.slug));
}

export function recentlyPublished(days) {
  const idx = readJson(TOPICS_INDEX, []);
  const cutoff = Date.now() - days * 864e5;
  return new Set(idx.filter((e) => Date.parse(e.date) >= cutoff).map((e) => e.slug));
}

/** Written when a topic is selected, so a persisting trend is never made twice. */
export function recordTopic(slug, jobId, title, keys = []) {
  const idx = readJson(TOPICS_INDEX, []);
  idx.push({ slug, title, job_id: jobId, keys, date: new Date().toISOString() });
  writeJson(TOPICS_INDEX, idx);
}

/** Remove a consumed line from the manual queue. */
export function consumeManualTopic(title) {
  if (!fs.existsSync(MANUAL_TOPICS)) return;
  const lines = fs.readFileSync(MANUAL_TOPICS, 'utf8').split(/\r?\n/);
  const i = lines.findIndex((l) => l.trim() === title.trim());
  if (i >= 0) {
    lines.splice(i, 1);
    fs.writeFileSync(MANUAL_TOPICS, lines.join('\n'));
  }
}
