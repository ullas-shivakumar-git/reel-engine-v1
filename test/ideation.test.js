// Ideation end to end with a fake AI: trends -> ideas -> storyboards -> stories -> round table -> script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-ideation-'));
process.env.ACE_DATA_DIR = path.join(tmp, 'data');
process.env.ACE_RUNS_DIR = path.join(tmp, 'runs');
fs.mkdirSync(process.env.ACE_DATA_DIR, { recursive: true });
fs.writeFileSync(path.join(process.env.ACE_DATA_DIR, 'topics.txt'), '# test\nWhy ice floats\nWhy the sky is blue\nA pigeon who wanted to deliver one letter\n');
delete process.env.YT_API_KEY;

const { runTrends } = await import('../src/trends/index.js');
const { runIdeation, ideationStatus } = await import('../src/ideation/index.js');
const { novelty, shapeVerdict } = await import('../src/ideation/stages.js');
const { loadState, artifact } = await import('../src/core/state.js');
const { readJson } = await import('../src/core/paths.js');
const { SOURCES, get, DATE } = await import('./fixtures.js');

const LINES = ['Ice floats, and almost no other solid floats in its own liquid like that.', 'Solid iron sinks in molten iron, and solid wax sinks to the bottom of melted wax.',
  'Water is different because of the bent shape of each tiny molecule inside it.', 'When water freezes, every molecule grabs four neighbours and they form a roomy pattern.',
  'That pattern has gaps, so ice takes up about one tenth more space than water does.', 'Same stuff, more space, lower density, so the ice simply floats right on top.', 'Follow for one thing explained a day.'];
const ROLES = ['hook', 'body', 'body', 'body', 'body', 'payoff', 'cta'];
const board = (id) => ({ id, payoff: 'Ice is water with more space in it.', key_facts: [{ fact: 'Water expands about 9 percent on freezing', source: 'USGS' }],
  beats: ROLES.map((role, i) => ({ id: `b${i + 1}`, role, seen: `picture ${i + 1}`, seconds: 7 })) });
const calls = [];
let breakScriptOnce = true;
const callAI = async ({ task, prompt, start }) => {
  calls.push({ task, start });
  const ids = [...prompt.matchAll(/^### (d\d+)/gm)].map((m) => m[1]);
  switch (task) {
    case 'idea': return { ideas: [
      { format: 'explainer', uses: ['e1'], title: 'Why does ice float?', angle: 'a', logline: 'l' },
      { format: 'story_teller', uses: ['e3', 't1'], title: 'The pigeon and the premiere', angle: 'a', logline: 'l' },
      { format: 'nonsense', uses: ['e2'], title: 'Bad format', angle: 'a', logline: 'l' },
      { format: 'explainer', uses: ['zz'], title: 'Unknown source', angle: 'a', logline: 'l' },
      { format: 'explainer', uses: ['e2'], title: 'Why is the sky blue?', angle: 'a', logline: 'l' },
    ] };
    case 'storyboard': return { storyboards: ids.map((id, i) => (i === 2 ? { ...board(id), beats: board(id).beats.slice(0, 2) } : board(id))) };
    case 'story': return { stories: ids.map((id) => ({ id, tone: 'dry', memorable_line: 'Same water, more space.', beats: LINES.map((line, i) => ({ id: `b${i + 1}`, line })) })) };
    case 'director': return { notes: ids.map((id) => ({ id, strengths: ['clear'], problems: [{ beat: 'b2', issue: 'slow', fix: 'cut on iron' }] })) };
    case 'viewer': return { notes: ids.map((id) => ({ id, would_stop_scrolling: true, say: 'ok' })) };
    case 'judge': return { scores: ids.map((id, i) => ({ id, hook: 7, clarity: 7, visuals: 7, payoff: 7, overall: 8 - i, reason: 'r' })), winner: ids[1], fixes_for_writer: ['tighten b2'] };
    case 'script': {
      if (breakScriptOnce) { breakScriptOnce = false; return { beats: [{ id: 'b1', text: 'Too short.' }] }; }
      return { beats: LINES.map((text, i) => ({ id: `b${i + 1}`, text: i < 6 ? `${text} That small detail quietly changes everything.` : text, stress: ['ice', 'notaword'], cue: ['ice'] })), metadata: { title: 'Why ice floats #shorts', description: 'd', tags: ['ice'] } };
    }
    default: throw new Error(`unexpected task ${task}`);
  }
};

test('ideation: about 8 AI calls, one script, a run waiting for the recording', async () => {
  await runTrends({ date: DATE, get, sources: SOURCES, callAI: async () => ({ picks: [{ id: 't1', why: 'premiere', angles: ['x'] }] }) });
  const r = await runIdeation({ callAI, trends: false, date: DATE });
  const st = ideationStatus();
  const by = Object.fromEntries(st.dossiers.map((d) => [d.title, d]));
  assert.match(by['Bad format'].why_out, /unknown format/);
  assert.match(by['Unknown source'].why_out, /no known trend/);
  assert.ok(st.dossiers.some((d) => /storyboard:/.test(d.why_out || '')), 'a storyboard that breaks its format is dropped');
  assert.equal(st.dossiers.filter((d) => d.status === 'winner').length, 1);
  assert.deepEqual(calls.filter((c) => ['director', 'viewer', 'judge'].includes(c.task)).map((c) => c.start).sort(), [0, 1, 2], 'round table members start on different models');
  assert.equal(calls.length, 8, `1 idea + 1 storyboard + 1 story + 3 round table + 2 script (one retry): ${calls.map((c) => c.task)}`);
  assert.equal(r.ai_calls, 8);

  const s = loadState(r.job_id);
  assert.equal(s.exit, 'awaiting_audio', 'Ideation ends waiting for your voice');
  assert.deepEqual(s.completed, ['ideation']);
  const script = readJson(artifact(s, 'script.json'));
  assert.equal(script.beats[0].visual, 'picture 1', 'the storyboard picture travels with each beat');
  assert.deepEqual(script.beats[0].stress, ['ice'], 'stress words not in the line are dropped');
  const dossier = readJson(artifact(s, 'dossier.json'));
  assert.ok(dossier.idea && dossier.storyboard && dossier.story && dossier.review && dossier.script, 'every layer is in the dossier');
  assert.deepEqual(dossier.review.fixes, ['tighten b2']);
  assert.ok(fs.existsSync(artifact(s, 'script.txt')));
});

test('helpers', () => {
  assert.ok(novelty('Why does ice float', ['Why ice floats']) < 0.4);
  assert.equal(novelty('How magnets work', ['Why ice floats']), 1);
  const v = shapeVerdict({ scores: [{ id: 'd1', overall: 6 }, { id: 'd2', overall: 9 }], winner: 'd7' }, ['d1', 'd2']);
  assert.equal(v.winner, 'd2', 'an invalid winner falls back to the best score');
});
