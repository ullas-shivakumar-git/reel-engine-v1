// AI orchestrator: fails over between providers, cools down failed models, cleans replies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.ACE_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-ai-'));
process.env.ACE_AI_ROUNDS = '1';
delete process.env.LLM_PROVIDER;
const hits = [];
const server = http.createServer((q, r) => {
  let body = '';
  q.on('data', (d) => (body += d));
  q.on('end', () => {
    const j = JSON.parse(body);
    hits.push(`${q.url.split('/')[1]}:${j.model}:${j.response_format ? 'json' : 'plain'}`);
    const send = (code, content) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(code === 200 ? { choices: [{ message: { content } }] } : { error: 'x' })); };
    if (j.model === 'busy') return send(503);
    if (j.model === 'nojsonmode' && j.response_format) return send(400);
    if (j.model === 'thinker') return send(200, '<think>hmm</think>```json\n{"ok": "thinker"}\n```');
    return send(200, '{"ok": "' + j.model + '"}');
  });
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${server.address().port}`;
const setPool = (models) => (process.env.ACE_AI_POOL = JSON.stringify([{ provider: 'custom', base: `${base}/a`, models }]));
const { ai, recentCalls, AIUnavailable, extractJson } = await import('../src/ai/index.js');

test('fails over, cools down, retries without JSON mode, strips <think>', async () => {
  setPool(['busy', 'good']);
  assert.deepEqual(await ai({ task: 't1', system: 's', prompt: 'p' }), { ok: 'good' }, 'the next model answers when one is overloaded');
  hits.length = 0;
  assert.deepEqual(await ai({ task: 't2', system: 's', prompt: 'p' }), { ok: 'good' });
  assert.deepEqual(hits, ['a:good:json'], 'a model cooling down is skipped');
  setPool(['nojsonmode']);
  assert.deepEqual(await ai({ task: 't3', system: 's', prompt: 'p' }), { ok: 'nojsonmode' }, 'retried without JSON mode');
  setPool(['thinker']);
  assert.deepEqual(await ai({ task: 't4', system: 's', prompt: 'p' }), { ok: 'thinker' });
  setPool(['busy']);
  await assert.rejects(ai({ task: 't5', system: 's', prompt: 'p' }), AIUnavailable);
  const log = recentCalls(20);
  assert.ok(log.some((c) => c.task === 't1' && !c.ok && c.status === 503) && log.some((c) => c.task === 't1' && c.ok), 'every attempt is logged');
  assert.deepEqual(extractJson('Sure! {"a": 1} hope that helps'), { a: 1 });
  server.close();
});
