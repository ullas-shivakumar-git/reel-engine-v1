import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ace-core-'));
process.env.ACE_RUNS_DIR = path.join(tmp, 'runs');
process.env.ACE_DATA_DIR = path.join(tmp, 'data');

const { compareTokens, alignTokens, slugify } = await import('../src/core/util.js');
const { validateScript, parseManualScript } = await import('../src/ideation/script.js');
const { mapBeats } = await import('../src/voice/align.js');
const { finaliseScenes, assertInvariants, heuristicScenes } = await import('../src/generation/scenes.js');
const { cleanShapes, cleanSrc } = await import('../src/generation/compose.js');
const { pauseSurgery } = await import('../src/voice/director.js');
const { treatmentPriors } = await import('../src/signal/performance.js');

const SCRIPT = `Ice floats. Almost no other solid on Earth does that in its own liquid.
Solid iron sinks in molten iron, and solid wax sinks in a pot of melted wax.
Water breaks that rule, and the reason is the strange shape of a single molecule.
Each molecule is one oxygen holding two hydrogens, bent like a tiny boomerang.
When it freezes, every molecule grabs four neighbours and they lock into a roomy six-sided pattern full of gaps.
So ice takes up about nine percent more space than water.
Same stuff, more space, lower density, so the ice simply floats.
And that is why lakes freeze from the top down, and fish survive underneath.
Follow AnythingClub for one thing explained a day.`;

test('compareTokens spells numbers and splits CamelCase', () => {
  assert.deepEqual(compareTokens('9%'), ['nine', 'percent']);
  assert.deepEqual(compareTokens('AnythingClub'), ['anything', 'club']);
  assert.deepEqual(compareTokens('1,200'), ['one', 'thousand', 'two', 'hundred']);
  assert.equal(slugify('Why does ice float?'), 'ice-float');
});

test('alignTokens distance', () => {
  assert.equal(alignTokens(['a', 'b', 'c'], ['a', 'x', 'c']).distance, 1);
});

test('script contract', () => {
  const beats = parseManualScript(SCRIPT);
  const v = validateScript(beats);
  assert.ok(v.ok, v.errors.join('; '));
  assert.equal(beats[0].role, 'hook');
  assert.equal(beats.at(-1).role, 'cta');
  const bad = validateScript([{ id: 'b1', text: 'Hello (laughs) there' }]);
  assert.ok(bad.errors.some((e) => /unspeakable/.test(e)));
  assert.ok(bad.errors.some((e) => /beat count/.test(e)));
});

function fakeWords(beats, gap = 0.5, wordDur = 0.36) {
  const words = [];
  let t = 0.3;
  for (const b of beats) {
    for (const w of b.text.split(/\s+/)) {
      words.push({ w: w === 'AnythingClub' ? 'Anything' : w, start: t, end: t + wordDur });
      if (w === 'AnythingClub') words.push({ w: 'Club', start: t + wordDur, end: t + 2 * wordDur });
      t += w === 'AnythingClub' ? 2 * wordDur : wordDur;
    }
    t += gap;
  }
  return { words, total: t + 0.4 };
}

test('mapBeats tiles the track and matches every beat', () => {
  const beats = parseManualScript(SCRIPT);
  const { words, total } = fakeWords(beats);
  const m = mapBeats(beats, words, total);
  assert.equal(m.beats.length, beats.length);
  assert.equal(m.beats[0].start, 0);
  assert.equal(m.beats.at(-1).end, Math.round(total * 1000) / 1000);
  for (let i = 1; i < m.beats.length; i++) assert.equal(m.beats[i].start, m.beats[i - 1].end);
  for (const b of m.beats) assert.ok(b.match >= 0.99, `${b.id} match ${b.match}`);
  assert.ok(m.transcript_diff < 0.01);
});

test('scene invariants hold after frame snapping', () => {
  const beats = parseManualScript(SCRIPT);
  const { words, total } = fakeWords(beats);
  const m = mapBeats(beats, words, total);
  const timings = { total_sec: Math.round(total * 1000) / 1000, beats: m.beats, words };
  const script = { beats };
  const raw = heuristicScenes(script, { title: 'Why does ice float?' }, 'seed');
  // inject garbage the model might produce: unknown template, unknown pose
  raw[2] = { beat_id: 'b3', template: 'hologram', data: {} };
  raw[3] = { beat_id: 'b4', template: 'figure_scene', data: { figure: { pose: 'moonwalking', expression: 'smug' } } };
  const { scenes, fixes } = finaliseScenes(raw, script, timings, 30);
  assert.ok(fixes.length >= 1);
  assert.equal(scenes[3].data.figure.pose, 'standing');
  assert.deepEqual(assertInvariants(scenes, timings, 30), []);
  assert.equal(scenes.at(-1).template, 'end_card');
});

test('several shots tile one beat, cuts land on spoken words, bad cuts are dropped', () => {
  const beats = parseManualScript(SCRIPT);
  const { words, total } = fakeWords(beats);
  const m = mapBeats(beats, words, total);
  const timings = { total_sec: Math.round(total * 1000) / 1000, beats: m.beats, words };
  const shot = (beat_id, at) => ({ beat_id, at, template: 'composition', data: { layers: [{ kind: 'art', name: 'molecule' }] } });
  const { scenes, fixes } = finaliseScenes([shot('b2'), shot('b2', 'wax'), shot('b2', 'unicorn')], { beats }, timings, 30);
  const b2 = scenes.filter((s) => s.beat_id === 'b2');
  assert.equal(b2.length, 2);
  assert.ok(Math.abs(b2[1].start - words.find((w) => w.w === 'wax').start) < 1 / 30);
  assert.ok(fixes.some((f) => /unicorn/.test(f)));
  assert.deepEqual(assertInvariants(scenes, timings, 30), []);
});

test('AI drawings are reduced to safe data', () => {
  assert.deepEqual(cleanShapes([{ d: 'M0 0L10 10', f: 'blue' }, { d: 'M0 0"><script>' }, { d: 'url(http://x)' }, { c: [1, 2, 'x'] }, { c: [100, 100, 20], f: 'red', onclick: 'x' }]), [{ d: 'M0 0L10 10', f: 'blue' }, { c: [100, 100, 20] }]);
  assert.equal(cleanSrc('../../.env'), undefined);
  assert.equal(cleanSrc('photo_1.png'), 'photo_1.png');
});

test('pause surgery inserts and trims silence and maps times', () => {
  const SR = 48000;
  const samples = new Float32Array(SR * 6);
  const beats = [
    { id: 'b1', speech_start: 0.5, speech_end: 1.5 },
    { id: 'b2', speech_start: 1.6, speech_end: 2.5 }, // 100ms gap -> extend
    { id: 'b3', speech_start: 4.5, speech_end: 5.0 }, // 2s gap -> trim
  ];
  const words = [{ w: 'a', start: 0.5, end: 1.5 }, { w: 'b', start: 1.6, end: 2.5 }, { w: 'c', start: 4.5, end: 5.0 }];
  const d = { target_pause_ms: [400, 700], max_pause_ms: 900, trailing_air_sec: 0.6 };
  const r = pauseSurgery(samples, beats, words, d);
  const gap12 = r.map(1.6) - r.map(1.5);
  const gap23 = r.map(4.5) - r.map(2.5);
  assert.ok(gap12 >= 0.4 && gap12 <= 0.7, `gap12 ${gap12}`);
  assert.ok(gap23 >= 0.4 && gap23 <= 0.75, `gap23 ${gap23}`);
  assert.ok(Math.abs(r.map(0.5) - 0.12) < 0.03, `lead ${r.map(0.5)}`);
  assert.ok(Math.abs(r.samples.length / SR - (r.map(5.0) + 0.6)) < 0.02);
});

test('cold-start priors rotate treatments', () => {
  const p = treatmentPriors('x');
  assert.equal(p.mode, 'cold_start');
  assert.ok(p.hook_archetype && p.format_archetype && p.pacing);
});
