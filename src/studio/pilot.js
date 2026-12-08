// The pilot: the first ~20 seconds, rendered with voice and sound, for you to approve the look
// before the whole video is built (idea from anything2explainer and stickman-video-director).
import { config } from '../core/config.js';
import { runDir, writeJson } from '../core/paths.js';
import { artifact } from '../core/state.js';
import { composeHtml, renderVideo } from '../generation/render.js';
import { assemble } from '../generation/assemble.js';
import { makeSoundPlan, mixSound } from '../sound/index.js';
import { scenesKey } from '../orchestrator.js';
import * as B from './board.js';

/** Where the pilot ends: at the first cut after 15 s (so no shot is chopped), at most 25 s. */
export function pilotEnd(scenes, total) {
  if (total <= 22) return total;
  const cut = scenes.map((s) => s.start + s.duration).find((end) => end >= 15 && end <= 25);
  return cut ?? Math.min(20, total);
}

export async function makePilot(state, say = () => {}) {
  const A = (f) => artifact(state, f);
  const c = B.compile(state, B.loadBoard(state));
  if (c.timings.draft) throw new Error('Make the voice first: the pilot uses the real voice.');
  const end = pilotEnd(c.scenes, c.timings.total_sec);
  const scenes = c.scenes.filter((x) => x.start < end - 0.01).map((x) => (x.start + x.duration > end ? { ...x, duration: end - x.start } : x));
  // sounds are planned for the WHOLE video once, so the build can reuse them if the shots don't change
  say('Planning the sounds…');
  const plan = await makeSoundPlan(state, { script: c.script, scenes: c.scenes, timings: c.timings, budget: 'studio' });
  writeJson(A('sound.json'), { ...plan, for_scenes: scenesKey(c.scenes) });
  say(`Rendering the first ${Math.round(end)} seconds…`);
  const html = composeHtml(A('pilot.html'), { scenes, words: c.timings.words, fps: state.fps });
  await renderVideo({ htmlFile: html, totalSec: end, fps: state.fps, outFile: A('pilot_video.mp4'), workDir: runDir(state.job_id), maxRenderSec: config().render.max_render_sec });
  say('Mixing voice and sound…');
  await mixSound({ voiceFile: A('vo_final.wav'), plan: { cues: plan.cues.filter((x) => x.t < end), beds: plan.beds.filter((x) => x.start < end) }, totalSec: end, outFile: A('pilot_voice.wav') });
  await assemble({ videoFile: A('pilot_video.mp4'), voiceFile: A('pilot_voice.wav'), totalSec: end, outFile: A('pilot.mp4'), workDir: runDir(state.job_id), seed: state.job_id, music: false });
  return { seconds: Math.round(end * 10) / 10, sounds: plan.cues.filter((x) => x.t < end).length, sound_source: plan.source };
}
