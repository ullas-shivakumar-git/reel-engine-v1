// Voice processing: your recording, shaped by a deterministic FFmpeg chain. No AI.
// The chain preserves duration, so vo_clean.wav shares vo.wav's time base (retakes rely on it).
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config.js';
import { ffmpeg } from '../core/tools.js';
import { decode, writeWav, speechBounds, concatF32, fadeEdges, SR } from './pcm.js';
import { log } from '../core/log.js';

const AUDIO_EXT = ['.wav', '.m4a', '.mp3', '.flac', '.ogg', '.webm', '.aac'];

export function findRecording(dir, base = 'vo') {
  for (const ext of AUDIO_EXT) {
    const p = path.join(dir, base + ext);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function findRetakes(dir) {
  return fs
    .readdirSync(dir)
    .map((f) => f.match(/^retake_(b\d+)\.(wav|m4a|mp3|flac|ogg|webm|aac)$/i))
    .filter(Boolean)
    .map((m) => ({ beat: m[1].toLowerCase(), file: path.join(dir, m[0]), mtime: fs.statSync(path.join(dir, m[0])).mtimeMs }));
}

/**
 * Splice retakes into the raw take. Uses the raw-time beat spans from the last alignment:
 * beat N's span is replaced by the retake's speech, with ~150ms of air either side.
 */
export async function spliceRetakes(rawFile, retakes, rawBeats, outFile) {
  let base = await decode(rawFile);
  const spans = Object.fromEntries(rawBeats.map((b) => [b.id, b]));
  const ordered = retakes.filter((r) => spans[r.beat]).sort((a, b) => spans[b.beat].start - spans[a.beat].start);
  for (const r of ordered) {
    const span = spans[r.beat];
    const take = await decode(r.file);
    const { first, last } = speechBounds(take);
    const air = Math.round(SR * 0.15);
    const seg = fadeEdges(take.slice(Math.max(0, first - air), Math.min(take.length, last + air)));
    const a = Math.round(span.speech_start * SR) - air, b = Math.round(span.speech_end * SR) + air;
    base = concatF32([base.slice(0, Math.max(0, a)), seg, base.slice(Math.max(0, b))]);
    log.info(`spliced ${path.basename(r.file)} over ${r.beat} (${span.speech_start.toFixed(2)}-${span.speech_end.toFixed(2)}s)`);
  }
  writeWav(outFile, base);
  return outFile;
}

/** AI voice: it is already clean, so only set the loudness (about −14 LUFS for Shorts). Keeps duration. */
export async function levelVoice(src, dst) {
  await ffmpeg(['-i', src, '-af', config().voice.loudnorm, '-ac', '1', '-ar', String(SR), '-c:a', 'pcm_s24le', dst]);
  return dst;
}

/** Filter chain, order fixed: rumble, denoise, gate, compress, de-ess, presence, limit, loudness. */
export async function cleanVoice(src, dst) {
  const v = config().voice;
  const chain = [...v.filter_chain, v.loudnorm].join(',');
  await ffmpeg(['-i', src, '-af', chain, '-ac', '1', '-ar', String(SR), '-c:a', 'pcm_s24le', dst]);
  return dst;
}
