// The Sound Engine: plan the sounds for a video (AI, or a simple fallback) and mix them under the voice.
// Used by the build (orchestrator "sound" stage) and by the 20-second pilot in Studio.
import { artifact } from '../core/state.js';
import { writeJson } from '../core/paths.js';
import { log } from '../core/log.js';
import { llm, llmAvailable } from '../llm/index.js';
import { ensureLibrary } from './library.js';
import { SOUND_SYSTEM, soundPrompt, shapeSound, fallbackSound, soundCredits } from './plan.js';
import { mixVoiceAndSound } from './mix.js';

/**
 * Plan the sounds and save them to sound.json. `budget`: 'run' for a build, 'studio' from Studio.
 * Returns { cues, beds, credits, source: 'ai' | 'simple' }.
 */
export async function makeSoundPlan(state, { script, scenes, timings, budget = 'run' }) {
  const lib = await ensureLibrary();
  let plan = null, source = 'ai';
  if (llmAvailable()) {
    try {
      const res = await llm(state, { system: SOUND_SYSTEM, prompt: soundPrompt({ script, scenes, timings, lib }), label: 'sound', temperature: 0.5, budget });
      plan = shapeSound(res, { script, timings, lib });
    } catch (e) {
      log.warn(`sound: the planner did not answer (${e.message.split('\n')[0]}); using simple sounds`);
    }
  }
  if (!plan || (!plan.cues.length && !plan.beds.length)) {
    plan = fallbackSound({ script, scenes, timings });
    source = 'simple';
  }
  const out = { ...plan, credits: soundCredits(plan, lib), source };
  writeJson(artifact(state, 'sound.json'), out);
  return out;
}

/** Voice + planned sounds → one WAV the same length as the voice. */
export async function mixSound({ voiceFile, plan, totalSec, outFile }) {
  const lib = await ensureLibrary();
  return mixVoiceAndSound({ voiceFile, plan, lib, totalSec, outFile });
}
