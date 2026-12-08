// Review notes, code checks, the describer's accuracy, the viewer test and the sound planner. No AI, no video.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

process.env.ACE_RUNS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-review-'));
const { createRun } = await import('../src/core/state.js');
const { note, saveNotes, setStatus, loadReview } = await import('../src/review/notes.js');
const { shotChecks } = await import('../src/review/checks.js');
const { accuracy } = await import('../src/review/describer.js');
const { shapeViewer, shapeJudge } = await import('../src/review/judge.js');
const { shapeSound, fallbackSound } = await import('../src/sound/plan.js');

const script = { beats: [
  { id: 'b1', role: 'hook', text: 'Your fridge never cools the air.' },
  { id: 'b2', role: 'body', text: 'The compressor squeezes the gas and raises its heat.' },
  { id: 'b3', role: 'cta', text: 'Follow for more.' },
] };
const words = [];
let t = 0.2;
const beats = script.beats.map((b) => {
  const start = t;
  for (const w of b.text.split(' ')) { words.push({ w, start: +t.toFixed(2), end: +(t + 0.3).toFixed(2) }); t += 0.4; }
  t += 0.5;
  return { id: b.id, start, end: t, speech_start: start, speech_end: t - 0.6 };
});
const timings = { beats, words, total_sec: t };

test('notes: re-running a check keeps what you decided', () => {
  const s = createRun({ manual: true });
  const a = note({ gate: 'R3', by: 'code:cue', beat: 'b2', issue: 'Cue word "x" is not said' });
  saveNotes(s, ['code:cue'], [a]);
  const id = loadReview(s).notes[0].id;
  setStatus(s, id, 'dismissed', 'x is fine');
  saveNotes(s, ['code:cue'], [note({ gate: 'R3', by: 'code:cue', beat: 'b2', issue: 'Cue word "x" is not said' })]);
  const n = loadReview(s).notes[0];
  assert.equal(n.status, 'dismissed', 'the same problem stays dismissed');
  assert.equal(n.dismiss_reason, 'x is fine');
  saveNotes(s, ['ai:judge'], [note({ gate: 'R5', by: 'ai:judge', beat: 'b1', severity: 'block', issue: 'wrong picture' })]);
  assert.equal(loadReview(s).notes.length, 2, 'notes from other checkers stay');
  assert.equal(loadReview(s).notes[0].severity, 'block', 'block notes come first');
});

test('shot checks: missing cue words, shared list cues, late cues', () => {
  const scenes = [
    { beat_id: 'b1', template: 'title_card', start: 0, duration: beats[0].end, data: {} },
    { beat_id: 'b2', template: 'cycle', start: beats[1].start, duration: 4, data: { steps: [{ text: 'a', at: 'raises' }, { text: 'b', at: 'raises' }], at: 'nowhere' } },
  ];
  const notes = shotChecks({ script, timings, scenes });
  assert.ok(notes.some((n) => n.by === 'code:cue' && /nowhere/.test(n.issue)), 'a cue word not in the line');
  assert.ok(notes.some((n) => n.by === 'code:list' && /raises/.test(n.issue)), 'list items sharing one cue');
  assert.ok(notes.some((n) => n.by === 'code:late' && /raises/.test(n.issue)), 'a cue said late in the line');
  assert.equal(notes.filter((n) => n.by === 'code:late').length, 1, 'list items with the same late cue are one note');
});

test('describer accuracy is measured against the plan', () => {
  const scenes = [{ beat_id: 'b2', template: 'flow', data: { headline: 'Compressor heats *gas*', source: 'gear', target: 'fridge', source_label: 'compressor' } }];
  const acc = accuracy([{ id: 'b2', objects: ['gear icon', 'arrow'], screen_text: ['Compressor heats gas', 'compressor'], motion: '' }], scenes);
  assert.equal(acc.label_recall, 100);
  assert.equal(acc.art_recall, 50, 'the fridge was not seen');
  assert.equal(acc.beats_confirmed, 100);
});

test('viewer test: retention curve, no note for leaving at the call to action', () => {
  const v = shapeViewer({ beats: [{ id: 'b1', verdict: 'stay' }, { id: 'b2', verdict: 'gone', reason: 'slow' }, { id: 'b3', verdict: 'gone' }], first3s: { stop: true } }, script);
  assert.deepEqual(v.beats.map((b) => b.retained), [97, 63, 41]);
  assert.deepEqual(v.notes.map((n) => n.beat), ['b2']);
  const j = shapeJudge({ notes: [{ beat: 'b2', kind: 'gap', issue: 'nothing shows squeezing', evidence: 'a plain arrow' }, { beat: 'b9', kind: 'fit', issue: 'x', evidence: 'y' }] }, script, false);
  assert.equal(j.length, 1, 'notes for unknown beats are dropped');
  assert.equal(j[0].gate, 'R3');
  assert.match(j[0].evidence, /from the plan/);
});

test('sound plan: only library sounds, on real words, never crowded', () => {
  const lib = [{ name: 'pop', kind: 'action' }, { name: 'ding', kind: 'emotion' }, { name: 'hum', kind: 'ambience' }];
  const p = shapeSound({
    cues: [{ beat: 'b2', layer: 'action', sound: 'pop', at: 'compressor' }, { beat: 'b2', sound: 'ding', at: 'compressor' }, { beat: 'b1', sound: 'laser', at: 'fridge' }, { beat: 'b2', sound: 'hum', at: 'gas' }],
    ambience: [{ from: 'b1', to: 'b2', sound: 'hum' }, { from: 'b1', sound: 'pop' }],
  }, { script, timings, lib });
  assert.equal(p.cues.length, 1, 'unknown sounds, ambience used as a cue, and a sound on top of another are dropped');
  assert.equal(p.cues[0].t, words.find((w) => w.w === 'compressor').start, 'the cue plays on its word');
  assert.deepEqual(p.beds.map((b) => b.sound), ['hum']);
  const f = fallbackSound({ script, scenes: [{ beat_id: 'b1', start: 0 }, { beat_id: 'b2', start: 3 }], timings });
  assert.ok(f.cues.every((c) => c.sound === 'pop'), 'without AI: a pop on each new picture');
});
