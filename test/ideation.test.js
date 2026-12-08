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
fs.writeFileSync(path.join(process.env.ACE_DATA_DIR, 'topics.txt'), '# test\nWhy ice floats\nWhy the sky is blue\nA pigeon who wanted to deliver one letter\nHow magnets work\nWhy we yawn\n');
delete process.env.YT_API_KEY;

const { runTrends } = await import('../src/trends/index.js');
const { runIdeation, ideationStatus } = await import('../src/ideation/index.js');
const { novelty, shapeVerdict, shapeStoryboard, notesFor, storyPrompt, scriptPrompt } = await import('../src/ideation/stages.js');
const { loadFormat } = await import('../src/formats/index.js');
const { loadState, artifact } = await import('../src/core/state.js');
const { readJson } = await import('../src/core/paths.js');
const { SOURCES, get, DATE } = await import('./fixtures.js');

const LINES = ['Ice floats, and almost no other solid floats in its own liquid like that.', 'Solid iron sinks in molten iron, and solid wax sinks to the bottom of melted wax.',
  'Water is different because of the bent shape of each tiny molecule inside it.', 'When water freezes, every molecule grabs four neighbours and they form a roomy pattern.',
  'That pattern has gaps, so ice takes up about one tenth more space than water does.', 'Same stuff, more space, lower density, so the ice simply floats right on top.', 'Follow for one thing explained a day.'];
const ROLES = ['hook', 'body', 'body', 'body', 'body', 'payoff', 'cta'];
const board = (id) => ({ id, payoff: 'Ice is water with more space in it.', key_facts: [{ fact: 'Water expands about 9 percent on freezing', source: 'USGS' }],
  beats: ROLES.map((role, i) => ({ id: `b${i + 1}`, role, point: `point ${i + 1}`, seen: `picture ${i + 1}`, seconds: 7 })) });
const calls = [];
let ideaPrompt = '';
let breakScriptOnce = true;
const shotPrompts = [];
const callAI = async ({ task, prompt, start }) => {
  calls.push({ task, start });
  const ids = [...prompt.matchAll(/^### (d\d+)/gm)].map((m) => m[1]);
  switch (task) {
    case 'idea': {
      // one idea per slot; the slot ids and recipes come from the prompt
      ideaPrompt = prompt;
      const slots = [...prompt.matchAll(/^### (s\d+) \| (\w+) \| (\w+)/gm)].map((m) => ({ id: m[1], recipe: m[3] }));
      return { ideas: slots.map((x, i) => ({ slot: x.id, title: `Idea ${x.recipe} ${i + 1}`, angle: 'a', logline: 'l', fit: i === slots.length - 1 ? 1 : 5 - (i % 3) })) };
    }
    case 'storyboard': return { storyboards: ids.map((id, i) => (i === 2 ? { ...board(id), beats: board(id).beats.slice(0, 2) } : board(id))) };
    case 'story': return { stories: ids.map((id) => ({ id, tone: 'dry', memorable_line: 'Same water, more space.', beats: LINES.map((line, i) => ({ id: `b${i + 1}`, line })) })) };
    case 'director': return { notes: ids.map((id) => ({ id, strengths: ['clear'], problems: [{ beat: 'b2', issue: 'slow', fix: 'cut on iron' }] })) };
    case 'viewer': return { notes: ids.map((id) => ({ id, would_stop_scrolling: true, say: 'ok' })) };
    case 'judge': return { scores: ids.map((id, i) => ({ id, hook: 7, clarity: 7, visuals: 7, payoff: 7, overall: 8 - i, reason: 'r' })), winner: ids[1], fixes_for_writer: ['tighten b2'] };
    case 'script': {
      if (breakScriptOnce) { breakScriptOnce = false; return { beats: [{ id: 'b1', text: 'Too short.' }] }; }
      return { beats: LINES.map((text, i) => ({ id: `b${i + 1}`, text: i < 6 ? `${text} That small detail quietly changes everything.` : text, stress: ['ice', 'notaword'], cue: ['ice'] })), metadata: { title: 'Why ice floats #shorts', description: 'd', tags: ['ice'] } };
    }
    case 'idea_check': {
      // the last idea has no single question: it drops out (the others stay)
      shotPrompts.push(ids);
      return { checks: ids.map((id, i) => ({ id, question: i === ids.length - 1 ? '' : 'Why does ice float?', because: 'Because...', surprising: true, drawable: true, flop_reasons: ['too slow', 'known'], keep: i !== ids.length - 1 })) };
    }
    case 'spoken': return { problems: [{ beat: 'b2', kind: 'describes_picture', issue: 'just says what we see', evidence: 'Solid iron sinks', fix: 'say why' }, { beat: 'b99', kind: 'hook', issue: 'no such beat', evidence: 'x' }] };
    default: throw new Error(`unexpected task ${task}`);
  }
};

test('ideation: about 8 AI calls, one script, a run waiting for the recording', async () => {
  await runTrends({ date: DATE, get, sources: SOURCES, callAI: async () => ({ picks: [{ id: 't1', why: 'premiere', angles: ['x'] }] }) });
  const r = await runIdeation({ callAI, trends: false, date: DATE });
  const st = ideationStatus();
  assert.match(ideaPrompt, /\| explainer \| E1 Mechanism inside the trend[\s\S]*Dune: Part Three/, 'the film gets the mechanism recipe');
  assert.match(ideaPrompt, /\| explainer \| E2[\s\S]*Why ice floats/, 'an evergreen question gets an explainer');
  assert.ok(!/pigeon/.test(ideaPrompt), 'with the story format removed, a story premise gets no recipe');
  assert.ok(!/Old Actor/.test(ideaPrompt), 'a person gets no recipe');
  assert.ok(st.dossiers.some((d) => /rated it 1\/5/.test(d.why_out || '')), 'ideas the maker rates 1/5 drop out');
  assert.ok(st.dossiers.some((d) => /storyboard:/.test(d.why_out || '')), 'a storyboard that breaks its format is dropped');
  assert.equal(st.dossiers.filter((d) => d.status === 'winner').length, 1);
  assert.deepEqual(calls.filter((c) => ['director', 'viewer', 'judge'].includes(c.task)).map((c) => c.start).sort(), [0, 1, 2], 'round table members start on different models');
  assert.equal(calls.length, 10, `1 idea + 1 idea check + 1 storyboard + 1 story + 3 round table + 2 script (one retry) + 1 spoken check: ${calls.map((c) => c.task)}`);
  assert.equal(r.ai_calls, 10);
  assert.ok(!calls.some((c) => c.task === 'shots'), 'no shots are planned in Ideation any more: they come after the voice');
  assert.ok(st.dossiers.some((d) => /idea check: no single question/.test(d.why_out || '')), 'the idea check drops an idea with no single question');

  const s = loadState(r.job_id);
  assert.equal(s.exit, 'awaiting_audio', 'Ideation ends with a script waiting for your approval');
  assert.ok(!s.script_approved_at, 'the script is not approved until you approve it in Studio');
  const review = readJson(artifact(s, 'review.json'));
  assert.ok(review.notes.some((n) => n.gate === 'R2' && n.by === 'ai:spoken' && n.beat === 'b2'), 'the spoken check leaves a note for Studio');
  assert.ok(!review.notes.some((n) => n.beat === 'b99'), 'a note for a beat that does not exist is dropped');
  assert.deepEqual(s.completed, ['ideation']);
  const script = readJson(artifact(s, 'script.json'));
  assert.equal(script.beats[0].visual, 'picture 1', 'the storyboard picture travels with each beat');
  assert.deepEqual(script.beats[0].stress, ['ice'], 'stress words not in the line are dropped');
  const dossier = readJson(artifact(s, 'dossier.json'));
  assert.ok(dossier.idea && dossier.storyboard && dossier.story && dossier.review && dossier.script, 'every layer is in the dossier');
  assert.deepEqual(dossier.review.fixes, ['tighten b2']);
  assert.equal(dossier.shots, undefined, 'no shot sheet in the dossier');
  assert.ok(dossier.idea_check?.question, 'the idea check travels with the winner');
  assert.ok(fs.existsSync(artifact(s, 'script.txt')));

  // redo from the storyboards: ideas kept, the old run set aside, a new script made
  const before = calls.length;
  const again = await runIdeation({ callAI, trends: false, date: DATE, from: 'storyboard' });
  assert.notEqual(again.job_id, r.job_id);
  assert.equal(loadState(r.job_id).exit, 'replaced');
  assert.deepEqual(calls.slice(before).map((c) => c.task).filter((t) => t === 'idea'), [], 'ideas are not made again');
});

test('helpers', () => {
  assert.ok(novelty('Why does ice float', ['Why ice floats']) < 0.4);
  assert.equal(novelty('How magnets work', ['Why ice floats']), 1);
  const v = shapeVerdict({ scores: [{ id: 'd1', overall: 6 }, { id: 'd2', overall: 9 }], winner: 'd7' }, ['d1', 'd2']);
  assert.equal(v.winner, 'd2', 'an invalid winner falls back to the best score');
  const illogical = shapeVerdict({ scores: [{ id: 'd1', logic: 4, overall: 9 }, { id: 'd2', logic: 8, overall: 7 }], winner: 'd1' }, ['d1', 'd2']);
  assert.equal(illogical.scores[0].overall, 6, 'overall is capped at logic + 2');
  assert.equal(illogical.winner, 'd2', 'a story that does not make sense loses to one that does');
  const short = shapeStoryboard({ beats: ['hook', 'body', 'body', 'payoff', 'cta'].map((role) => ({ role, point: 'p', seen: 'x', seconds: 5 })) }, {}, loadFormat('explainer'));
  assert.equal(short.problem, null, 'a storyboard that is only too short is rescaled, not dropped');
  assert.equal(short.storyboard.seconds, 49);
  assert.deepEqual(notesFor({ videos: [{ video: 'd2', say: 'ok' }] }, 'd2'), { video: 'd2', say: 'ok' });
  assert.deepEqual(notesFor({ say: 'one' }, 'd1', 1), { say: 'one' }, 'with one video, a single answer counts');
  const d = { id: 'd1', data: { format: 'explainer', idea: { title: 't' }, storyboard: { payoff: 'p', key_facts: [], characters: [], beats: [{ id: 'b1', role: 'hook', point: 'THE POINT', seen: 'SECRET PICTURE', seconds: 5 }] } } };
  const prompt = storyPrompt([d], [loadFormat('explainer')]);
  assert.ok(prompt.includes('THE POINT') && prompt.includes('SECRET PICTURE'), 'the writer sees each beat picture and point, to write in sync');
});
