// Measurement: a separate scheduled job. Collects 24h (hook) and 7d (distribution) windows,
// joined to the treatment and production parameters that produced each video.
import { listRuns, artifact } from '../core/state.js';
import { readJson } from '../core/paths.js';
import { writeRecord, readStore } from '../signal/performance.js';
import { videoMetrics, youtubeConfigured } from './youtube.js';
import { log } from '../core/log.js';

const WINDOWS = { '24h': 1, '7d': 7 };

export function buildRecord(state, window, outcome) {
  const scenes = readJson(artifact(state, 'scenes.json'), { scenes: [] }).scenes;
  const mix = {};
  for (const s of scenes) mix[s.template] = (mix[s.template] || 0) + 1;
  const o = state.outputs;
  return {
    post_id: o.publish?.post_id,
    job_id: state.job_id,
    window,
    publish_date: o.publish?.at,
    topic_slug: o.idea?.topic_slug,
    outcome: {
      views: outcome.views ?? null,
      hold_3s: outcome.hold_3s ?? null, // not exposed by the public API; enter by hand from Studio if you track it
      avg_view_pct: outcome.averageViewPercentage ?? outcome.avg_view_pct ?? null,
      avg_view_sec: outcome.averageViewDuration ?? null,
      saves: outcome.saves ?? null,
      shares: outcome.shares ?? null,
      comments: outcome.comments ?? null,
      likes: outcome.likes ?? null,
      subs: outcome.subscribersGained ?? null,
    },
    treatment: {
      hook_archetype: o.hook?.archetype,
      format_archetype: o.idea?.format,
      pacing: o.idea?.pacing,
      shot_count: scenes.length,
      mean_shot_sec: scenes.length ? +(scenes.reduce((a, s) => a + s.duration, 0) / scenes.length).toFixed(2) : null,
      template_mix: mix,
      music_energy: o.assemble?.music?.energy ?? 'none',
      caption_style: 'in-page-v1',
    },
    production: {
      system_version: state.system_version,
      render_sec: o.render?.render_sec,
      wall_clock_sec: state.timings_sec ? Object.values(state.timings_sec).reduce((a, b) => a + b, 0) : null,
      fps: o.render?.fps,
    },
    recorded_at: new Date().toISOString(),
  };
}

export async function measureAll() {
  const have = new Set(readStore().map((r) => `${r.post_id}|${r.window}`));
  const due = [];
  for (const s of listRuns()) {
    const pub = s.outputs?.publish;
    if (s.exit !== 'shipped' || !pub || pub.platform !== 'youtube') continue;
    const age = (Date.now() - Date.parse(pub.at)) / 864e5;
    for (const [w, days] of Object.entries(WINDOWS)) if (age >= days && !have.has(`${pub.post_id}|${w}`)) due.push([s, w, days]);
  }
  if (!due.length) return log.info('measure: nothing due');
  if (!youtubeConfigured()) return log.warn('measure: YouTube credentials missing; use `ace record` to enter metrics by hand');
  for (const [s, w, days] of due) {
    const start = s.outputs.publish.at.slice(0, 10);
    const end = new Date(Date.parse(s.outputs.publish.at) + days * 864e5).toISOString().slice(0, 10);
    try {
      const m = await videoMetrics(s.outputs.publish.post_id, start, end);
      writeRecord(buildRecord(s, w, m));
      log.info(`measure: ${s.outputs.publish.post_id} ${w}: ${m.views} views, ${m.averageViewPercentage}% avg viewed`);
    } catch (e) {
      log.warn(`measure: ${s.outputs.publish.post_id} ${w} failed: ${e.message}`);
    }
  }
}
