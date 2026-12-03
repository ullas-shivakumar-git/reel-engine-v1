// Assembly: FFmpeg only, no AI. The voice track is the spine; video is laid against it.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config.js';
import { BEDS_DIR } from '../core/paths.js';
import { ffmpeg, probe, probeDuration } from '../core/tools.js';
import { seededRandom } from '../core/util.js';

export function pickBed(seed) {
  if (!config().music.enabled || !fs.existsSync(BEDS_DIR)) return null;
  const beds = fs.readdirSync(BEDS_DIR).filter((f) => /\.(mp3|wav|m4a|ogg|flac)$/i.test(f)).sort();
  if (!beds.length) return null;
  const f = beds[Math.floor(seededRandom(seed)() * beds.length)];
  const energy = (f.match(/^(calm|mid|upbeat|high)[_-]/i) || [, 'unlabelled'])[1].toLowerCase();
  return { file: path.join(BEDS_DIR, f), name: f, energy };
}

async function measureLoudness(src) {
  const { stderr } = await ffmpeg(['-i', src, '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  const tail = stderr.slice(stderr.lastIndexOf('Summary:'));
  return {
    i: parseFloat((tail.match(/I:\s*(-?[\d.]+)\s*LUFS/) || [])[1]),
    tp: parseFloat((tail.match(/Peak:\s*(-?[\d.]+)\s*dBFS/) || [])[1]),
  };
}

/** Measured gain to -14 LUFS, then a true-peak limiter at -1.5 dBTP. Deterministic, linear. */
async function normalise(src, dst) {
  const before = await measureLoudness(src);
  let gain = -14 - before.i, after;
  // the limiter eats some of the gain on peaky reads; one corrective pass closes the gap
  for (let pass = 0; pass < 2; pass++) {
    // 4x oversampled limiting approximates true-peak control
    const af = `volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${Math.pow(10, -1.5 / 20).toFixed(4)}:attack=3:release=60:level=false,aresample=48000`;
    await ffmpeg(['-i', src, '-af', af, '-c:a', 'pcm_s24le', dst]);
    after = await measureLoudness(dst);
    if (Math.abs(-14 - after.i) < 0.4) break;
    gain += -14 - after.i;
  }
  return { input_i: before.i, gain_db: +gain.toFixed(2), output_i: after.i, true_peak_dbfs: after.tp };
}

export async function assemble({ videoFile, voiceFile, totalSec, outFile, workDir, seed, music = true }) {
  const bed = music ? pickBed(seed) : null; // music: false while the music slot is empty
  const mix = path.join(workDir, 'mix.wav');
  if (bed) {
    const below = config().music.bed_db_below_voice;
    const fc = [
      `[1:a]aformat=sample_rates=48000:channel_layouts=mono,loudnorm=I=${-14 - below}:TP=-6,atrim=0:${totalSec.toFixed(3)},afade=t=in:d=0.4,afade=t=out:st=${Math.max(0, totalSec - 1.2).toFixed(3)}:d=1.2[bed]`,
      `[0:a]aformat=sample_rates=48000:channel_layouts=mono,asplit=2[v][sc]`,
      `[bed][sc]sidechaincompress=threshold=0.03:ratio=5:attack=15:release=350:makeup=1[duck]`,
      `[v][duck]amix=inputs=2:normalize=0:duration=first[mix]`,
    ].join(';');
    await ffmpeg(['-i', voiceFile, '-stream_loop', '-1', '-i', bed.file, '-filter_complex', fc, '-map', '[mix]', '-t', totalSec.toFixed(3), '-c:a', 'pcm_s24le', mix]);
  } else {
    await ffmpeg(['-i', voiceFile, '-t', totalSec.toFixed(3), '-c:a', 'pcm_s24le', mix]);
  }
  const norm = path.join(workDir, 'mix_norm.wav');
  const loud = await normalise(mix, norm);
  await ffmpeg([
    '-i', videoFile, '-i', norm, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
    '-movflags', '+faststart', '-t', totalSec.toFixed(3), outFile,
  ]);
  fs.rmSync(mix, { force: true });
  return { music: bed ? { name: bed.name, energy: bed.energy } : null, loudness: loud, mix_file: norm };
}

/** Validation before publish. Failure -> built_not_published, never a discard. */
export async function validateOutput(file) {
  const issues = [];
  const info = await probe(file);
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  const dur = await probeDuration(file);
  if (dur > config().voice.max_sec + 0.05) issues.push(`duration ${dur.toFixed(2)}s over ${config().voice.max_sec}s`);
  if (!v || v.width !== 1080 || v.height !== 1920) issues.push(`resolution ${v?.width}x${v?.height}`);
  if (v && v.pix_fmt !== 'yuv420p') issues.push(`pix_fmt ${v.pix_fmt}`);
  if (!a) issues.push('no audio stream');
  else {
    const { stderr } = await ffmpeg(['-i', file, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-']);
    const mean = parseFloat((stderr.match(/mean_volume:\s*(-?[\d.]+)/) || [])[1]);
    if (!(mean > -45)) issues.push(`audio near-silent (mean ${mean} dB)`);
  }
  const { stderr: bd } = await ffmpeg(['-t', '1', '-i', file, '-vf', 'blackdetect=d=0.1:pix_th=0.10', '-an', '-f', 'null', '-']);
  if (/black_start/.test(bd)) issues.push('black frames in the first second');
  const size = fs.statSync(file).size;
  if (size > 256 * 1024 * 1024) issues.push(`file ${Math.round(size / 1048576)}MB too large`);
  return { ok: issues.length === 0, issues, duration: dur, size_mb: +(size / 1048576).toFixed(1) };
}
