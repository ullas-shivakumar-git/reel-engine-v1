// The sound mixer: lays the planned sounds under the voice. FFmpeg only, no AI.
//
//   voice ───────────────────────────────────────────►
//   cues        pop        whoosh            ding
//   ambience  ░░░░░░░ hum ░░░░░░░░
//   = one track, the same length as the voice; loudness is set afterwards by assemble().
//
// Every sound is brought to a target level from its measured average (mean_db in the manifest),
// so a loud hum and a quiet wind end up equally quiet under the voice.
import { ffmpeg } from '../core/tools.js';

// average level for each layer, in dB. The voice sits around -20 dB, so sounds stay well under it.
const TARGET = { action: -30, emotion: -28, ambience: -44 };

export async function mixVoiceAndSound({ voiceFile, plan, lib, totalSec, outFile }) {
  const byName = new Map(lib.map((x) => [x.name, x]));
  const inputs = ['-i', voiceFile];
  const parts = [];
  const labels = [];
  let k = 1;
  const gain = (s, layer) => (TARGET[layer] - (s.mean_db ?? -20)).toFixed(1);
  for (const c of plan.cues) {
    const s = byName.get(c.sound);
    if (!s || c.t >= totalSec) continue;
    inputs.push('-i', s.path);
    const ms = Math.max(0, Math.round(c.t * 1000));
    parts.push(`[${k}:a]aformat=sample_rates=48000:channel_layouts=mono,volume=${gain(s, c.layer)}dB,adelay=${ms}:all=1[s${k}]`);
    labels.push(`[s${k}]`);
    k++;
  }
  for (const b of plan.beds) {
    const s = byName.get(b.sound);
    if (!s) continue;
    const dur = Math.max(0.5, Math.min(totalSec, b.end) - b.start);
    inputs.push('-stream_loop', '-1', '-i', s.path);
    parts.push(`[${k}:a]aformat=sample_rates=48000:channel_layouts=mono,atrim=0:${dur.toFixed(3)},afade=t=in:d=0.6,afade=t=out:st=${Math.max(0, dur - 0.8).toFixed(3)}:d=0.8,volume=${gain(s, 'ambience')}dB,adelay=${Math.round(b.start * 1000)}:all=1[s${k}]`);
    labels.push(`[s${k}]`);
    k++;
  }
  if (!labels.length) {
    await ffmpeg(['-i', voiceFile, '-c:a', 'pcm_s24le', outFile]);
    return { sounds: 0 };
  }
  const fc = [
    `[0:a]aformat=sample_rates=48000:channel_layouts=mono[v]`,
    ...parts,
    `[v]${labels.join('')}amix=inputs=${labels.length + 1}:normalize=0:duration=first[out]`,
  ].join(';');
  await ffmpeg([...inputs, '-filter_complex', fc, '-map', '[out]', '-t', totalSec.toFixed(3), '-c:a', 'pcm_s24le', outFile]);
  return { sounds: labels.length };
}
