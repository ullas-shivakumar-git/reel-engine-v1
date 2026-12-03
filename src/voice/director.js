// The Voice Director. Three layers, in order:
//   1. Measure  — per beat: pitch level/range/end slope, speaking rate, pauses, energy.
//   2. Coach    — score against the channel's target profile; list beats to re-record.
//   3. Correct  — pause surgery (zero risk) and gentle per-beat pace (0.92-1.08).
// Contour morphing is deliberately not built: measure first how many beats still fail.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config.js';
import { ffmpeg } from '../core/tools.js';
import { decode, writeWav, rms, concatF32, SR } from './pcm.js';
import { round, wordCount } from '../core/util.js';

// ---------- 1. Measure ----------

/** Autocorrelation pitch tracker on a 16 kHz copy. Deterministic, no dependencies. */
export function pitchTrack(samples48) {
  const sr = 16000, n = Math.floor(samples48.length / 3);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = (samples48[3 * i] + samples48[3 * i + 1] + samples48[3 * i + 2]) / 3;
  const win = 640, hop = 240, minLag = 40, maxLag = 214; // 75-400 Hz
  const out = [];
  for (let s = 0; s + win + maxLag < n; s += hop) {
    let e0 = 0;
    for (let i = 0; i < win; i++) e0 += x[s + i] * x[s + i];
    const t = (s + win / 2) / sr;
    if (Math.sqrt(e0 / win) < 0.01) { out.push({ t, f0: 0 }); continue; }
    let best = 0, bestLag = 0;
    const r = new Float32Array(maxLag + 2);
    for (let lag = minLag; lag <= maxLag + 1; lag++) {
      let c = 0, e1 = 0;
      for (let i = 0; i < win; i++) { c += x[s + i] * x[s + i + lag]; e1 += x[s + i + lag] * x[s + i + lag]; }
      r[lag] = c / Math.sqrt(e0 * e1 + 1e-12);
      if (lag <= maxLag && r[lag] > best) { best = r[lag]; bestLag = lag; }
    }
    if (best < 0.55) { out.push({ t, f0: 0 }); continue; }
    const a = r[bestLag - 1] || 0, b = r[bestLag], c = r[bestLag + 1] || 0;
    const shift = (a - c) / (2 * (a - 2 * b + c) || 1);
    out.push({ t, f0: sr / (bestLag + (Math.abs(shift) < 1 ? shift : 0)) });
  }
  return out;
}

const st = (f) => 12 * Math.log2(f / 100);
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))]; };
function slope(pts) {
  if (pts.length < 3) return 0;
  const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let num = 0, den = 0;
  for (const [x, y] of pts) { num += (x - mx) * (y - my); den += (x - mx) ** 2; }
  return den ? num / den : 0;
}

export function measure(samples, beats, scriptBeats) {
  const track = pitchTrack(samples);
  return beats.map((b, k) => {
    const sb = scriptBeats[k];
    const voiced = track.filter((p) => p.f0 > 0 && p.t >= b.speech_start && p.t <= b.speech_end).map((p) => [p.t, st(p.f0)]);
    const sts = voiced.map((p) => p[1]);
    const span = Math.max(0.3, b.speech_end - b.speech_start);
    const tailFrom = b.speech_end - Math.min(0.5, span * 0.35);
    const next = beats[k + 1];
    return {
      id: b.id,
      words: wordCount(sb.text),
      wpm: round((wordCount(sb.text) / span) * 60, 0),
      pause_after_ms: next ? Math.round((next.speech_start - b.speech_end) * 1000) : null,
      pitch_median_st: sts.length ? round(pct(sts, 0.5), 1) : null,
      pitch_range_st: sts.length > 5 ? round(pct(sts, 0.9) - pct(sts, 0.1), 1) : null,
      end_slope_st_per_s: round(slope(voiced.filter((p) => p[0] >= tailFrom)), 1),
      energy_db: round(20 * Math.log10(rms(samples, b.speech_start * SR, b.speech_end * SR) + 1e-9), 1),
      declarative: /[.!]$/.test(sb.text.trim()),
      match: b.match,
    };
  });
}

// ---------- 2. Coach ----------

export function coach(metrics, cfgDirector) {
  const [wLo, wHi] = cfgDirector.target_wpm;
  const [pLo, pHi] = cfgDirector.target_pause_ms;
  const medEnergy = pct(metrics.map((m) => m.energy_db), 0.5);
  const notes = [];
  for (const m of metrics) {
    const add = (kind, what, todo) => notes.push({ beat: m.id, kind, what, todo });
    if (m.match < 0.7) add('retake', `transcript matches only ${Math.round(m.match * 100)}% of the script`, 'Re-read the line exactly as written.');
    if (m.wpm > wHi * 1.12) add('retake', `rushed: ${m.wpm} wpm (target ${wLo}-${wHi})`, 'Slow down; give the key word room.');
    else if (m.wpm > wHi) add('auto', `a little fast: ${m.wpm} wpm`, 'Pace correction applied.');
    if (m.wpm < wLo * 0.85) add('retake', `dragging: ${m.wpm} wpm (target ${wLo}-${wHi})`, 'Tighten it up; read it as one thought.');
    else if (m.wpm < wLo) add('auto', `a little slow: ${m.wpm} wpm`, 'Pace correction applied.');
    if (m.pause_after_ms !== null && (m.pause_after_ms < pLo || m.pause_after_ms > pHi)) add('auto', `pause after is ${m.pause_after_ms}ms (target ${pLo}-${pHi})`, 'Pause surgery applied.');
    if (m.pitch_range_st !== null && m.pitch_range_st < 2.0) add('retake', `flat: pitch range ${m.pitch_range_st} semitones`, 'Lift the stressed word, let the end fall.');
    if (m.declarative && m.end_slope_st_per_s > 6) add('retake', `ends going up (+${m.end_slope_st_per_s} st/s) on a statement`, 'Land the last word downward, like a full stop.');
    if (m.energy_db < medEnergy - 6) add('retake', `quiet: ${m.energy_db} dB vs median ${medEnergy} dB`, 'Same distance from the mic, a touch more voice.');
  }
  return notes;
}

export function writeCoachReport(file, metrics, notes, totals) {
  const retakes = [...new Set(notes.filter((n) => n.kind === 'retake').map((n) => n.beat))];
  const L = [
    '# Voice Director report',
    '',
    `Final length **${totals.final_sec.toFixed(1)}s** (raw ${totals.raw_sec.toFixed(1)}s) · overall ${totals.wpm} wpm`,
    '',
    retakes.length
      ? `**Worth a retake: ${retakes.join(', ')}.** Record only those lines as \`retake_<beat>.wav\` in this folder and run \`ace resume\`. Optional: the video has already been built from this take.`
      : '**No retakes needed.** Nice read.',
    '',
    '| beat | wpm | pause after | pitch range | end slope | energy | match |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...metrics.map((m) => `| ${m.id} | ${m.wpm} | ${m.pause_after_ms ?? '-'}ms | ${m.pitch_range_st ?? '-'} st | ${m.end_slope_st_per_s} st/s | ${m.energy_db} dB | ${Math.round(m.match * 100)}% |`),
    '',
    '## Notes',
    ...(notes.length ? notes.map((n) => `- **${n.beat}** ${n.kind === 'retake' ? 'RETAKE' : 'auto-fixed'}: ${n.what}. ${n.todo}`) : ['- none']),
    '',
  ];
  fs.writeFileSync(file, L.join('\n'));
  return retakes;
}

// ---------- 3. Correct ----------

/** Pause surgery: insert/trim silence only inside gaps between words. Returns new samples + time map. */
export function pauseSurgery(samples, beats, words, d) {
  const [pLo, pHi] = d.target_pause_ms.map((v) => v / 1000);
  const edits = []; // { at (orig sec), delta (sec) }  delta<0 removes [at, at-delta)
  const lead = words.length ? words[0].start : 0;
  const leadTarget = 0.12;
  if (lead > leadTarget + 0.05) edits.push({ at: 0.02, delta: -(lead - leadTarget - 0.02) });
  for (let k = 0; k < beats.length - 1; k++) {
    const a = beats[k].speech_end, b = beats[k + 1].speech_start, gap = b - a;
    const mid = (a + b) / 2;
    if (gap < pLo) edits.push({ at: mid, delta: pLo + 0.05 - gap });
    else if (gap > d.max_pause_ms / 1000) {
      const cut = gap - pHi;
      edits.push({ at: mid - cut / 2, delta: -cut });
    }
  }
  // overlong hesitations inside a line
  for (let j = 0; j < words.length - 1; j++) {
    const gap = words[j + 1].start - words[j].end;
    const isBoundary = beats.some((b) => Math.abs(b.speech_end - words[j].end) < 0.01);
    if (!isBoundary && gap > 1.0) edits.push({ at: words[j].end + 0.25, delta: -(gap - 0.55) });
  }
  const last = words.length ? words[words.length - 1].end : samples.length / SR;
  const tail = samples.length / SR - last;
  if (tail > d.trailing_air_sec) edits.push({ at: last + d.trailing_air_sec, delta: -(tail - d.trailing_air_sec) });
  else edits.push({ at: samples.length / SR, delta: d.trailing_air_sec - tail });

  edits.sort((x, y) => x.at - y.at);
  const parts = [];
  let cursor = 0;
  for (const e of edits) {
    const at = Math.round(e.at * SR);
    if (at < cursor) continue;
    parts.push(samples.slice(cursor, at));
    if (e.delta > 0) {
      parts.push(new Float32Array(Math.round(e.delta * SR)));
      cursor = at;
    } else cursor = Math.min(samples.length, at + Math.round(-e.delta * SR));
  }
  parts.push(samples.slice(cursor));
  // short crossfade-free joins are inside silence; soften joins anyway
  const out = concatF32(parts);
  const map = (t) => {
    let shift = 0;
    for (const e of edits) {
      if (e.delta > 0 && t >= e.at) shift += e.delta;
      if (e.delta < 0 && t >= e.at) shift += Math.max(e.delta, e.at - t);
    }
    return t + shift;
  };
  return { samples: out, map, edits: edits.map((e) => ({ at: round(e.at), delta: round(e.delta) })) };
}

/** Per-beat tempo factors within 0.92-1.08 toward the target wpm. */
export function paceFactors(metrics, d) {
  const target = (d.target_wpm[0] + d.target_wpm[1]) / 2;
  return metrics.map((m) => {
    if (m.wpm >= d.target_wpm[0] && m.wpm <= d.target_wpm[1]) return 1;
    const f = Math.max(0.92, Math.min(1.08, target / m.wpm));
    return Math.abs(1 - f) < 0.02 ? 1 : round(f, 3);
  });
}

/** Apply atempo per beat span (pitch preserved). spans tile the file. Returns time-map. */
export async function applyPace(inFile, outFile, spans, factors) {
  if (factors.every((f) => f === 1)) {
    fs.copyFileSync(inFile, outFile);
    return (t) => t;
  }
  const parts = spans.map((s, i) => {
    const f = factors[i];
    return `[0:a]atrim=start=${s.start}:end=${s.end},asetpts=PTS-STARTPTS${f !== 1 ? `,atempo=${f}` : ''}[a${i}]`;
  });
  const fc = parts.join(';') + ';' + spans.map((_, i) => `[a${i}]`).join('') + `concat=n=${spans.length}:v=0:a=1[out]`;
  await ffmpeg(['-i', inFile, '-filter_complex', fc, '-map', '[out]', '-ar', String(SR), '-c:a', 'pcm_s24le', outFile]);
  const newStarts = [];
  let acc = 0;
  spans.forEach((s, i) => { newStarts.push(acc); acc += (s.end - s.start) / factors[i]; });
  return (t) => {
    const i = Math.max(0, spans.findIndex((s) => t >= s.start && t < s.end));
    const k = spans.findIndex((s) => t >= s.start && t < s.end) === -1 ? spans.length - 1 : i;
    return newStarts[k] + (Math.min(t, spans[k].end) - spans[k].start) / factors[k];
  };
}

export { decode, writeWav };
export const directorCfg = () => config().voice.director;
export const tmpPath = (dir, n) => path.join(dir, n);
