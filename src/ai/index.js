// AI orchestrator: one function for every AI call in the engine. It tries a pool of free
// providers in order, skips any without a key or cooling down after an error, checks the
// reply is JSON, and logs every attempt to data/ai.db. Nothing outside this folder knows
// which provider or model answered.
import path from 'node:path';
import { config } from '../core/config.js';
import { DATA_DIR } from '../core/paths.js';
import { log } from '../core/log.js';
import { openDb } from '../core/sqlite.js';

export class AIUnavailable extends Error {}

/** Every provider here has a free tier. Most speak the OpenAI chat format. */
export const PROVIDERS = {
  gemini: { key: 'GEMINI_API_KEY', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta' },
  groq: { key: 'GROQ_API_KEY', kind: 'openai', base: 'https://api.groq.com/openai/v1' },
  openrouter: { key: 'OPENROUTER_API_KEY', kind: 'openai', base: 'https://openrouter.ai/api/v1' },
  cerebras: { key: 'CEREBRAS_API_KEY', kind: 'openai', base: 'https://api.cerebras.ai/v1' },
  mistral: { key: 'MISTRAL_API_KEY', kind: 'openai', base: 'https://api.mistral.ai/v1' },
  ollama: { key: null, kind: 'openai', base: 'http://localhost:11434/v1', needs: 'OLLAMA_MODEL' }, // runs on your PC
  custom: { key: 'LLM_API_KEY', kind: 'openai', base: null, needs: 'LLM_BASE_URL' },                // any other endpoint
};

const SCHEMA = `
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, task TEXT, provider TEXT, model TEXT,
  ok INTEGER, status INTEGER, ms INTEGER, prompt_chars INTEGER, reply_chars INTEGER, error TEXT
);
CREATE TABLE IF NOT EXISTS cooldown (
  provider TEXT NOT NULL, model TEXT NOT NULL, until TEXT NOT NULL, reason TEXT,
  PRIMARY KEY (provider, model)
);
`;
const db = () => openDb(path.join(DATA_DIR, 'ai.db'), SCHEMA);

function available(name) {
  const p = PROVIDERS[name];
  if (!p) return false;
  if (p.needs && !process.env[p.needs]) return false;
  return !p.key || Boolean(process.env[p.key]) || (name === 'custom' && /localhost|127\.0\.0\.1/.test(process.env.LLM_BASE_URL || ''));
}

/** The pool in order: [{provider, model}]. LLM_PROVIDER (old setting) pins a single provider. */
export function pool() {
  const env = process.env.LLM_PROVIDER;
  if (env) {
    const name = env === 'openai_compat' ? 'custom' : env;
    const models = process.env.LLM_MODEL ? [process.env.LLM_MODEL] : config().ai.pool.find((p) => p.provider === name)?.models || [];
    return models.map((model) => ({ provider: name, model })).filter((x) => available(x.provider));
  }
  const list = process.env.ACE_AI_POOL ? JSON.parse(process.env.ACE_AI_POOL) : config().ai.pool; // ACE_AI_POOL: tests
  return list.flatMap((p) => (p.provider === 'ollama' ? [process.env.OLLAMA_MODEL] : p.models).filter(Boolean).map((model) => ({ provider: p.provider, model, base: p.base })))
    .filter((x) => available(x.provider) || (x.base && x.provider === 'custom'));
}

export const aiAvailable = () => pool().length > 0;

function httpError(status, text) {
  const e = new Error(`HTTP ${status}: ${String(text).replace(/\s+/g, ' ').slice(0, 300)}`);
  e.status = status;
  return e;
}

async function send({ provider, model, base: own }, { system, prompt, json, temperature }, { jsonMode = true } = {}) {
  const p = PROVIDERS[provider];
  const signal = AbortSignal.timeout(config().ai.timeout_sec * 1000);
  if (p.kind === 'gemini') {
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      // Gemini 4 and later manage sampling themselves and reject custom temperature ranges
      generationConfig: { ...(/^gemini-[1-3]/.test(model) && temperature != null ? { temperature } : {}), ...(json && jsonMode ? { responseMimeType: 'application/json' } : {}) },
    };
    const r = await fetch(`${p.base}/models/${model}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env[p.key] }, body: JSON.stringify(body), signal });
    if (!r.ok) throw httpError(r.status, await r.text());
    const d = await r.json();
    return d.candidates?.[0]?.content?.parts?.filter((x) => !x.thought).map((x) => x.text || '').join('') ?? '';
  }
  const base = own || p.base || process.env.LLM_BASE_URL;
  const key = p.key && process.env[p.key];
  const r = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({
      model,
      ...(temperature != null ? { temperature } : {}),
      messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      ...(json && jsonMode ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal,
  });
  if (!r.ok) throw httpError(r.status, await r.text());
  const d = await r.json();
  return d.choices?.[0]?.message?.content ?? '';
}

/** JSON out of a reply: strips code fences and <think> blocks some open models add. */
export function extractJson(text) {
  const t = String(text).replace(/<think>[\s\S]*?<\/think>/gi, '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try { return JSON.parse(t); } catch {}
  const s = t.search(/[[{]/);
  const e = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  if (s >= 0 && e > s) return JSON.parse(t.slice(s, e + 1));
  throw new Error('reply was not JSON');
}

/** How long to stop using a model after a failure. */
function cooldownFor(status) {
  const c = config().ai.cooldown_sec;
  if (status === 429) return c.rate_limited;
  if (status === 401 || status === 403 || status === 404) return c.unusable; // bad key, or the model is gone
  return c.overloaded; // 5xx, timeouts, network, not-JSON
}

/**
 * Call AI. Tries each {provider, model} in the pool until one gives a usable answer.
 * task: a short label for the log; start: pool offset. Throws AIUnavailable when the whole pool fails.
 */
export async function ai({ task = 'ai', system, prompt, json = true, temperature, start = 0 }) {
  // start: begin further down the pool, so different agents (round table) use different models
  const base = pool();
  const k = base.length ? start % base.length : 0;
  const list = [...base.slice(k), ...base.slice(0, k)];
  if (!list.length) throw new AIUnavailable('No AI provider configured. Add a free key to .env (see .env.example), then: ace ai test');
  const d = db();
  const now = () => new Date().toISOString();
  const cooling = new Set(d.prepare('SELECT provider, model FROM cooldown WHERE until > ?').all(now()).map((r) => `${r.provider}/${r.model}`));
  const order = [...list.filter((x) => !cooling.has(`${x.provider}/${x.model}`)), ...list.filter((x) => cooling.has(`${x.provider}/${x.model}`))]; // cooling ones only as a last resort
  const logCall = d.prepare('INSERT INTO calls (at, task, provider, model, ok, status, ms, prompt_chars, reply_chars, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const cool = d.prepare('INSERT INTO cooldown (provider, model, until, reason) VALUES (?, ?, ?, ?) ON CONFLICT (provider, model) DO UPDATE SET until = excluded.until, reason = excluded.reason');
  const errors = [];
  try {
    for (const target of order.slice(0, config().ai.max_attempts)) {
      const t0 = Date.now();
      let status = null;
      try {
        log.debug(`ai:${task} -> ${target.provider}/${target.model}`);
        let text;
        try {
          text = await send(target, { system, prompt, json, temperature });
        } catch (e) {
          if (e.status !== 400 || !json) throw e;
          text = await send(target, { system, prompt, json, temperature }, { jsonMode: false }); // some free models reject JSON mode
        }
        const out = json ? extractJson(text) : text;
        logCall.run(now(), task, target.provider, target.model, 1, 200, Date.now() - t0, prompt.length, text.length, null);
        d.prepare('DELETE FROM cooldown WHERE provider = ? AND model = ?').run(target.provider, target.model);
        return out;
      } catch (e) {
        status = e.status ?? (e.name === 'TimeoutError' ? 504 : null);
        const msg = e.name === 'TimeoutError' ? 'timed out' : e.message;
        logCall.run(now(), task, target.provider, target.model, 0, status, Date.now() - t0, prompt.length, null, msg.slice(0, 300));
        cool.run(target.provider, target.model, new Date(Date.now() + cooldownFor(status) * 1000).toISOString(), msg.slice(0, 120));
        errors.push(`${target.provider}/${target.model}: ${msg.slice(0, 100)}`);
        log.debug(`ai:${task} ${target.provider}/${target.model} failed (${msg.slice(0, 100)})`);
        if (target !== order.at(-1)) log.warn(`AI busy or failing, trying another model`);
      }
    }
  } finally {
    d.close();
  }
  throw new AIUnavailable(`Every AI provider failed for "${task}":\n  ${errors.join('\n  ')}`);
}

/** Recent calls, for `ace ai`. */
export function recentCalls(limit = 20) {
  const d = db();
  try {
    return d.prepare('SELECT * FROM calls ORDER BY id DESC LIMIT ?').all(limit);
  } finally {
    d.close();
  }
}

/** What models each configured provider offers right now (free model names change often). */
export async function listModels() {
  const out = {};
  for (const [name, p] of Object.entries(PROVIDERS)) {
    if (!available(name)) continue;
    try {
      if (p.kind === 'gemini') {
        const r = await fetch(`${p.base}/models?pageSize=200`, { headers: { 'x-goog-api-key': process.env[p.key] }, signal: AbortSignal.timeout(20000) });
        const j = await r.json();
        out[name] = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => m.name.replace('models/', ''));
      } else {
        const key = p.key && process.env[p.key];
        const r = await fetch(`${p.base || process.env.LLM_BASE_URL}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal: AbortSignal.timeout(20000) });
        const j = await r.json();
        const ids = (j.data || j.models || []).map((m) => m.id || m.name);
        out[name] = name === 'openrouter' ? ids.filter((id) => id.endsWith(':free')) : ids;
      }
    } catch (e) {
      out[name] = `error: ${e.message}`;
    }
  }
  return out;
}
