// Alignment: whisper.cpp on CPU gives word timings, and a transcript to diff against
// the script so a misread line is caught before it reaches the render.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config.js';
import { run, whisperPath, whisperModelPath } from '../core/tools.js';
import { toWhisperWav } from './pcm.js';
import { compareTokens, alignTokens, round } from '../core/util.js';
import { decode, rms, SR } from './pcm.js';
import os from 'node:os';

export async function transcribeWords(audioFile, workDir) {
  const cli = whisperPath();
  const model = whisperModelPath(config().voice.whisper_model);
  if (!cli) throw new Error('whisper.cpp not found. Run: npm run setup');
  if (!model) throw new Error(`whisper model ${config().voice.whisper_model} not found in tools/models. Run: npm run setup`);
  const wav16 = path.join(workDir, 'vo_16k.wav');
  await toWhisperWav(audioFile, wav16);
  const outBase = path.join(workDir, 'whisper');
  const threads = String(Math.max(2, Math.min(8, os.cpus().length - 1)));
  // DTW token timestamps are much tighter than the default; preset name follows the model
  const preset = (path.basename(model).match(/^ggml-(.+?)\.bin$/) || [])[1];
  const dtw = preset && /^(tiny|base|small|medium|large-v[123])(\.en)?$/.test(preset) ? ['-dtw', preset] : [];
  const args = ['-m', model, '-f', wav16, '-l', 'en', '-t', threads, '-ml', '1', '-sow', '-oj', '-of', outBase, '-np'];
  try {
    await run(cli, [...args, ...dtw], { cwd: path.dirname(cli) });
  } catch (e) {
    if (!dtw.length) throw e;
    await run(cli, args, { cwd: path.dirname(cli) });
  }
  const j = JSON.parse(fs.readFileSync(outBase + '.json', 'utf8'));
  fs.rmSync(wav16, { force: true });
  const words = [];
  for (const seg of j.transcription || []) {
    const w = String(seg.text || '').trim();
    if (!w || /^\[.*\]$/.test(w)) continue; // [BLANK_AUDIO], [Music]
    words.push({ w, start: seg.offsets.from / 1000, end: seg.offsets.to / 1000 });
  }
  // whisper occasionally emits zero-length or overlapping words; make them monotonic
  for (let i = 0; i < words.length; i++) {
    if (i > 0 && words[i].start < words[i - 1].end) words[i].start = words[i - 1].end;
    if (words[i].end <= words[i].start) words[i].end = words[i].start + 0.05;
  }
  return snapToSilence(words, await decode(audioFile));
}

/**
 * Whisper's word edges tend to run into each other across pauses. Find the real
 * silences in the audio (10ms frames, relative threshold) and pull word edges out of them,
 * so pause lengths and per-beat pace are measured from the waveform, not the model.
 */
export function snapToSilence(words, samples) {
  const hop = Math.round(SR * 0.01);
  const frames = Math.floor(samples.length / hop);
  const db = new Float32Array(frames);
  for (let f = 0; f < frames; f++) db[f] = 20 * Math.log10(rms(samples, f * hop, (f + 1) * hop) + 1e-9);
  const sorted = Array.from(db).sort((a, b) => a - b);
  const speechLevel = sorted[Math.floor(frames * 0.9)];
  const thr = Math.max(sorted[Math.floor(frames * 0.1)] + 6, speechLevel - 35);
  const sil = [];
  let s = -1;
  for (let f = 0; f <= frames; f++) {
    const quiet = f < frames && db[f] < thr;
    if (quiet && s < 0) s = f;
    if (!quiet && s >= 0) {
      if (f - s >= 12) sil.push([s / 100, f / 100]); // >= 120ms
      s = -1;
    }
  }
  const out = words.map((w) => ({ ...w }));
  for (const [a, b] of sil) {
    for (let i = 0; i < out.length; i++) {
      const w = out[i];
      // silence eating the tail of a word -> end the word where the silence starts
      if (a > w.start + 0.04 && a < w.end) w.end = Math.max(w.start + 0.05, a);
      // silence covering the head of a word -> start the word where the silence ends
      if (b > w.start && b < w.end - 0.04) w.start = b;
    }
  }
  return out.map((w) => ({ w: w.w, start: round(w.start), end: round(w.end) }));
}

/**
 * Map transcript words onto script beats. Each beat gets the speech span of its words;
 * beats then tile the track: cut points sit just before the next beat's first word.
 */
export function mapBeats(beats, words, totalSec) {
  const scriptTok = [];
  beats.forEach((b, bi) => b.text.split(/\s+/).forEach((w) => compareTokens(w).forEach((t) => scriptTok.push({ t, bi }))));
  const trTok = [], tokWord = [];
  words.forEach((w, wi) => compareTokens(w.w).forEach((t) => { trTok.push(t); tokWord.push(wi); }));
  const { distance, pairs: tokPairs } = alignTokens(scriptTok.map((s) => s.t), trTok);
  // lift token pairs back to word indices (several tokens may share one transcript word)
  const pairs = tokPairs.map(([i, j]) => [i, j >= 0 ? tokWord[j] : -1, j]);

  const spans = beats.map(() => ({ first: null, last: null, matched: 0, total: 0 }));
  scriptTok.forEach((s) => spans[s.bi].total++);
  // assign every transcript word to a beat: matched words directly, inserted words to the current beat
  let curBeat = 0;
  const wordBeat = new Array(words.length).fill(-1);
  for (const [i, j, tj] of pairs) {
    if (i >= 0) curBeat = scriptTok[i].bi;
    if (j >= 0) {
      if (wordBeat[j] === -1) wordBeat[j] = curBeat;
      if (i >= 0 && scriptTok[i].t === trTok[tj]) spans[curBeat].matched++;
    }
  }
  words.forEach((w, j) => {
    const sp = spans[wordBeat[j]];
    if (!sp) return;
    if (sp.first === null) sp.first = j;
    sp.last = j;
  });
  // beats with no words (skipped line): interpolate
  for (let k = 0; k < spans.length; k++) {
    if (spans[k].first === null) {
      const prev = spans.slice(0, k).reverse().find((s) => s.last !== null);
      spans[k].first = spans[k].last = prev ? prev.last : 0;
      spans[k].missing = true;
    }
  }
  const out = beats.map((b, k) => {
    const sp = spans[k];
    const speech_start = words[sp.first]?.start ?? 0;
    const speech_end = words[sp.last]?.end ?? speech_start;
    return { id: b.id, speech_start, speech_end, match: sp.total ? sp.matched / sp.total : 0, missing: !!sp.missing };
  });
  // cut points
  for (let k = 0; k < out.length; k++) {
    out[k].start = k === 0 ? 0 : out[k - 1].end;
    if (k === out.length - 1) out[k].end = totalSec;
    else {
      const gapMid = (out[k].speech_end + out[k + 1].speech_start) / 2;
      out[k].end = Math.max(out[k].speech_end, Math.min(gapMid, out[k + 1].speech_start - 0.08));
    }
  }
  for (const b of out) for (const k of ['start', 'end', 'speech_start', 'speech_end', 'match']) b[k] = round(b[k]);
  return { beats: out, transcript_diff: round(scriptTok.length ? distance / scriptTok.length : 1) };
}
