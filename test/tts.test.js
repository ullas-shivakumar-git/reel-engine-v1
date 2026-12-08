// AI voice timing helpers. The voice model itself is not loaded here (slow, downloads ~90 MB).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beatsFromSpans, estimateWords } from '../src/voice/tts.js';

const spans = [
  { id: 'b1', speech_start: 0.2, speech_end: 2.0 },
  { id: 'b2', speech_start: 2.5, speech_end: 5.0 },
  { id: 'b3', speech_start: 5.4, speech_end: 7.0 },
];

test('beats tile the track and cut in the middle of each pause', () => {
  const b = beatsFromSpans(spans, 7.6);
  assert.deepEqual(b.map((x) => [x.start, x.end]), [[0, 2.25], [2.25, 5.2], [5.2, 7.6]]);
  assert.equal(b[1].speech_start, 2.5, 'speech spans are kept exactly');
});

test('estimated word times stay inside their line and move forward', () => {
  const beats = [{ id: 'b1', text: 'Ice should sink.' }, { id: 'b2', text: 'But water holds hands.' }];
  const w = estimateWords(beats, spans);
  assert.equal(w.length, 7);
  assert.ok(w.slice(0, 3).every((x) => x.start >= 0.2 && x.end <= 2.0), 'line 1 words inside span 1');
  assert.ok(w.slice(3).every((x) => x.start >= 2.5 && x.end <= 5.0), 'line 2 words inside span 2');
  for (let i = 1; i < w.length; i++) assert.ok(w[i].start >= w[i - 1].start, 'monotonic');
});
