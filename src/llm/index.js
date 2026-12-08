// Compatibility wrapper: older stages call llm(state, ...). It keeps the per-run call budget
// and hands the actual call to the AI orchestrator (src/ai/), which picks a free provider.
import { config } from '../core/config.js';
import { saveState } from '../core/state.js';
import { ai, aiAvailable, AIUnavailable } from '../ai/index.js';

export class QuotaExceeded extends Error {}

export const llmAvailable = aiAvailable;

/**
 * One AI call, counted once against the run's budget (retries across providers are free).
 * Throws QuotaExceeded when the budget is spent or no provider answers, so callers can degrade.
 */
export async function llm(state, { system, prompt, json = true, temperature, label = 'llm', budget = 'run', start = 0 }) {
  const [used, max] = budget === 'studio' ? ['studio_calls_used', 'max_studio_calls'] : ['llm_calls_used', 'max_llm_calls'];
  if (state && (state[used] || 0) >= state[max]) throw new QuotaExceeded(`${budget} AI budget (${state[max]} calls) spent`);
  if (state) {
    state[used] = (state[used] || 0) + 1;
    saveState(state);
  }
  try {
    // start: begin further down the provider pool (a reviewer should not be the model that made the work)
    return await ai({ task: label, system, prompt, json, temperature: temperature ?? config().llm.temperature, start });
  } catch (e) {
    if (e instanceof AIUnavailable) throw new QuotaExceeded(e.message);
    throw e;
  }
}
