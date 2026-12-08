// The Review Engine: runs the checks in order (PLAN.md section 2) and saves notes for the Studio panel.
//
//   1. code checks (free, exact)            R3 on the current shots; R4 + R5 on the last build
//   2. describer (Gemini watches the MP4)   facts per beat; accuracy measured against the plan (S4)
//   3. judge + viewer test (text models)    notes and a predicted drop-off point (S5)
//
// Each step is optional and never fatal: without a build only the shot checks run; without a
// Gemini key the judge works from the plan alone.
import fs from 'node:fs';
import { artifact } from '../core/state.js';
import { readJson } from '../core/paths.js';
import { log } from '../core/log.js';
import { llm, llmAvailable } from '../llm/index.js';
import { saveNotes, loadReview } from './notes.js';
import { shotChecks, layoutChecks, staticPictureChecks, audioChecks, CODE_CHECKERS } from './checks.js';
import { describeVideo } from './describer.js';
import { JUDGE_SYSTEM, judgePrompt, shapeJudge, VIEWER_SYSTEM, viewerPrompt, shapeViewer } from './judge.js';

/**
 * `current`: { script, timings, scenes } of the shots as they are now in Studio (for R3).
 * `ai`: also run the describer, judge and viewer test. `say(msg)`: progress messages.
 */
export async function runReview(state, { current, ai = true, say = () => {} }) {
  const A = (f) => artifact(state, f);
  const built = fs.existsSync(A('final.mp4')) && fs.existsSync(A('scenes.json')) && fs.existsSync(A('timings.json'));
  say('Checking the shots…');
  const code = shotChecks(current);
  if (built) {
    const timings = readJson(A('timings.json'));
    const { scenes } = readJson(A('scenes.json'));
    code.push(...layoutChecks(readJson(A('qc.json'), []), scenes));
    say('Looking for pictures that stand still…');
    code.push(...(await staticPictureChecks(A('video.mp4'), timings)));
    code.push(...(await audioChecks(A('vo_final.wav'), timings, state.outputs?.assemble?.loudness)));
  }
  saveNotes(state, CODE_CHECKERS, code);
  const summary = { code: code.length, built, described: false, judged: false };
  if (!ai || !llmAvailable()) return { ...summary, review: loadReview(state) };

  // the describer watches the finished video (needs a build and a Gemini key)
  let described = null;
  if (built) {
    try {
      say('The describer is watching the video…');
      described = (await describeVideo(state)).beats;
      summary.described = true;
    } catch (e) {
      log.warn(`review: describer skipped (${e.message.split('\n')[0]})`);
      summary.describer_error = e.message.split('\n')[0].slice(0, 200);
    }
  }
  // the judge reads the shots that were BUILT when there is a build, else the current plan
  const judged = built ? { script: current.script, scenes: readJson(A('scenes.json')).scenes } : { script: current.script, scenes: current.scenes };
  const ai_notes = [];
  let viewer = null;
  try {
    say('The judge is comparing the plan with the video…');
    ai_notes.push(...shapeJudge(await llm(state, { system: JUDGE_SYSTEM, prompt: judgePrompt({ ...judged, described, codeNotes: code }), label: 'review_judge', budget: 'studio', start: 1 }), current.script, Boolean(described)));
    summary.judged = true;
  } catch (e) {
    log.warn(`review: judge skipped (${e.message.split('\n')[0]})`);
  }
  try {
    say('The viewer test is watching…');
    viewer = shapeViewer(await llm(state, { system: VIEWER_SYSTEM, prompt: viewerPrompt({ ...judged, described }), label: 'review_viewer', budget: 'studio', start: 2 }), current.script);
    ai_notes.push(...viewer.notes);
  } catch (e) {
    log.warn(`review: viewer test skipped (${e.message.split('\n')[0]})`);
  }
  const extra = viewer ? { viewer: { beats: viewer.beats, first3s: viewer.first3s, share: viewer.share, from_video: Boolean(described) } } : {};
  saveNotes(state, ['ai:judge', 'ai:viewer'], ai_notes, extra);
  return { ...summary, ai_notes: ai_notes.length, review: loadReview(state) };
}
