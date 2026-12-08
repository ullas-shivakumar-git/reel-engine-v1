// Studio server over real HTTP: direct a shot, undo, locking, and the local-only guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import http from 'node:http';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-studio-'));
process.env.ACE_RUNS_DIR = path.join(tmp, 'runs');
process.env.ACE_DATA_DIR = path.join(tmp, 'data');
let reply = {};
const ai = http.createServer((q, r) => {
  q.resume();
  q.on('end', () => r.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] })));
});
await new Promise((r) => ai.listen(0, '127.0.0.1', r));
Object.assign(process.env, { LLM_PROVIDER: 'openai_compat', LLM_BASE_URL: `http://127.0.0.1:${ai.address().port}/v1`, LLM_API_KEY: 'test', LLM_MODEL: 'mock' });
const { createRun, artifact, loadState } = await import('../src/core/state.js');
const { writeJson } = await import('../src/core/paths.js');
const { parseManualScript } = await import('../src/ideation/script.js');
const { createServer } = await import('../src/studio/server.js');
const { DEMO_SCRIPT } = await import('../src/demo.js');
// these tests cover the recorded-voice path (no AI voice, so "Build" must wait for vo.wav)
(await import('../src/core/config.js')).config().voice.source = 'recording';

test('direct a shot end to end', async () => {
  const s = createRun({ manual: true });
  writeJson(artifact(s, 'concept.json'), { title: 'Ice', topic_slug: 'ice' });
  writeJson(artifact(s, 'script.json'), { beats: parseManualScript(DEMO_SCRIPT), metadata: {} });
  const srv = createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port, base = `http://127.0.0.1:${port}`;
  const post = async (a, d, h = { 'x-studio': '1' }) => {
    const r = await fetch(`${base}/api/${s.job_id}/${a}`, { method: 'POST', headers: h, body: JSON.stringify(d) });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  };
  try {
    const v = await (await fetch(`${base}/api/${s.job_id}`)).json();
    const u = v.shots.find((x) => x.beat_id === 'b6').uid;

    reply = { ideas: [1, 2, 3].map((n) => ({ title: `Idea ${n}`, why: 'w', shot: { beat_id: 'b1', template: 'composition', data: { layers: [{ kind: 'swarm', name: 'molecule', n: 500, to: 'honeycomb', cue: 'locks' }] } } })) };
    assert.equal((await post('ideas', { uid: u, mode: 'jump' })).j.view.ideas.list.length, 3);
    let r = await post('use', { uid: u, n: 1 });
    const sc = r.j.view.scenes.find((x) => x.uid === u);
    assert.equal(sc.beat_id, 'b6', 'an idea cannot move to another line');
    assert.equal(sc.data.layers[0].n, 24, 'counts are clamped');

    reply = { shot: { template: 'composition', data: { layers: [{ kind: 'art', name: 'ice_cube' }] } }, say: 'Swapped.' };
    r = await post('feedback', { uid: u, text: 'use an ice cube', layer: 0 });
    assert.equal(r.j.say, 'Swapped.');
    assert.equal(r.j.view.scenes.find((x) => x.uid === u).data.layers[0].name, 'ice_cube');
    r = await post('undo', {});
    assert.equal(r.j.view.scenes.find((x) => x.uid === u).data.layers[0].kind, 'swarm');

    await post('approve', { uid: u, on: true });
    assert.equal((await post('feedback', { uid: u, text: 'x' })).status, 400, 'approved shots are locked');
    reply = { scenes: [{ beat_id: 'b6', template: 'big_text', data: { text: 'no' } }, { beat_id: 'b2', template: 'big_text', data: { text: 'yes' } }] };
    r = await post('finish', {});
    assert.equal(r.j.view.shots.find((x) => x.beat_id === 'b6').template, 'composition', 'finish keeps approved shots');
    assert.equal(r.j.view.shots.find((x) => x.beat_id === 'b2').template, 'big_text');
    assert.equal(loadState(s.job_id).studio_calls_used, 3);
    assert.equal(loadState(s.job_id).llm_calls_used, 0);

    const b2 = r.j.view.shots.find((x) => x.beat_id === 'b2').uid;
    r = await post('split', { uid: b2, at: 'wax' });
    assert.equal(r.status, 200, r.j.error);
    assert.equal(r.j.view.scenes.filter((x) => x.beat_id === 'b2').length, 2);
    assert.equal((await post('build', {})).status, 400, 'no build without a recording');
    assert.equal((await post('undo', {}, {})).status, 403, 'cross-site posts are refused');
    assert.equal((await fetch(`${base}/vs/..%2f..%2f.env`)).status, 404);
    const rebind = await new Promise((ok) => http.get({ port, host: '127.0.0.1', path: '/', headers: { host: 'evil.example' } }, (x) => { x.resume(); ok(x.statusCode); }));
    assert.equal(rebind, 403);
    assert.match(await (await fetch(`${base}/preview/${s.job_id}`)).text(), /window\.__SCENES__/);
  } finally {
    for (const x of [srv, ai]) { x.close(); x.closeAllConnections(); }
  }
});
