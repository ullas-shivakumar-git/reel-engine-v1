// Raw PCM in and out through FFmpeg, so the Voice Director can do sample-exact,
// deterministic edits in plain JS.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { ffmpegPath, ffmpeg } from '../core/tools.js';

export const SR = 48000;

export function decode(file, sr = SR) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), ['-hide_banner', '-v', 'error', '-i', file, '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-'], { windowsHide: true });
    const chunks = [];
    let err = '';
    p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(`decode failed: ${err}`));
      const buf = Buffer.concat(chunks);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      resolve(new Float32Array(ab));
    });
  });
}

/** Write mono float samples as 24-bit PCM WAV. */
export function writeWav(file, samples, sr = SR) {
  const n = samples.length, bps = 3;
  const buf = Buffer.alloc(44 + n * bps);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * bps, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * bps, 28); buf.writeUInt16LE(bps, 32); buf.writeUInt16LE(24, 34);
  buf.write('data', 36); buf.writeUInt32LE(n * bps, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    buf.writeIntLE(Math.round(v * 8388607), 44 + i * bps, 3);
  }
  fs.writeFileSync(file, buf);
}

export function rms(samples, a = 0, b = samples.length) {
  let s = 0;
  a = Math.max(0, a | 0); b = Math.min(samples.length, b | 0);
  for (let i = a; i < b; i++) s += samples[i] * samples[i];
  return b > a ? Math.sqrt(s / (b - a)) : 0;
}

/** Leading/trailing speech bounds by a frame-energy threshold. */
export function speechBounds(samples, sr = SR, thresholdDb = -42) {
  const thr = Math.pow(10, thresholdDb / 20), hop = Math.round(sr * 0.01);
  let first = 0, last = samples.length;
  for (let i = 0; i + hop < samples.length; i += hop) if (rms(samples, i, i + hop) > thr) { first = i; break; }
  for (let i = samples.length - hop; i > 0; i -= hop) if (rms(samples, i, i + hop) > thr) { last = i + hop; break; }
  return { first, last };
}

export function concatF32(parts) {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Float32Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export function fadeEdges(seg, sr = SR, ms = 8) {
  const n = Math.min(Math.round((sr * ms) / 1000), seg.length >> 1);
  for (let i = 0; i < n; i++) {
    const g = i / n;
    seg[i] *= g;
    seg[seg.length - 1 - i] *= g;
  }
  return seg;
}

export async function toWhisperWav(src, dst) {
  await ffmpeg(['-i', src, '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', dst]);
}
