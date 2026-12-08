// AI voice: Kokoro (open model, Apache-2.0) speaks the script on this PC. Free, no key, no quota,
// nothing leaves the computer. The model (~90 MB) downloads once from Hugging Face on first use.
//
// Each beat (line) is spoken on its own and the clips are joined with a short pause, so we know
// EXACTLY where every line starts and ends: no guessing from a transcript.
//
//   b1 "Your fridge never cools..."  →  [0.15 s air][ b1 speech ][0.45 s pause][ b2 speech ]...[0.6 s air]
//                                         speech_start ↑        ↑ speech_end
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { config } from '../core/config.js';
import { writeWav, speechBounds, concatF32 } from './pcm.js';
import { round } from '../core/util.js';
import { log } from '../core/log.js';

const require = createRequire(import.meta.url);
const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';

/** Settings from engine.config.json "voice.tts", with defaults. */
export function ttsSettings() {
  const t = config().voice?.tts || {};
  return { voice: t.voice || 'am_michael', speed: t.speed || 1.0, gap_sec: t.gap_sec ?? 0.45, lead_sec: 0.15, tail_sec: 0.6 };
}

/** True when the AI speaks the script: AI voice is switched on and you have not put your own vo.wav in the folder. */
export function aiVoiceOn() {
  return (config().voice?.source || 'ai') === 'ai';
}

let model = null; // loaded once per process: loading takes a few seconds (first time: download)
async function loadModel() {
  if (model) return model;
  // kokoro-js is an ES module; on Windows a dynamic import needs a file:// URL
  const { KokoroTTS } = await import(pathToFileURL(require.resolve('kokoro-js')).href);
  log.info('voice: loading the AI voice model (first time: downloads ~90 MB)');
  model = await KokoroTTS.from_pretrained(MODEL, { dtype: 'q8', device: 'cpu' });
  return model;
}

/** A fingerprint of everything that changes the sound, so an unchanged script is not spoken twice. */
function fingerprint(beats, st) {
  return JSON.stringify({ v: 1, voice: st.voice, speed: st.speed, gap: st.gap_sec, lines: beats.map((b) => b.text) });
}

/**
 * Speak every beat and write one WAV file.
 * Returns { sr, total_sec, beats: [{ id, speech_start, speech_end }] } (seconds), also saved next to the WAV as JSON.
 * If the same script was already spoken with the same settings, the saved result is reused.
 */
export async function speakScript(beats, wavFile, infoFile) {
  const st = ttsSettings();
  const fp = fingerprint(beats, st);
  if (fs.existsSync(wavFile) && fs.existsSync(infoFile)) {
    const old = JSON.parse(fs.readFileSync(infoFile, 'utf8'));
    if (old.fingerprint === fp) return old;
  }
  const tts = await loadModel();
  const parts = [], spans = [];
  let sr = 24000, t = 0;
  const silence = (sec) => new Float32Array(Math.round(sec * sr));
  for (let i = 0; i < beats.length; i++) {
    const b = beats[i];
    const audio = await tts.generate(b.text, { voice: st.voice, speed: st.speed });
    sr = audio.sampling_rate;
    if (i === 0) { parts.push(silence(st.lead_sec)); t = st.lead_sec; }
    // cut the model's own silence at both ends, keeping 50 ms so words don't start abruptly
    const { first, last } = speechBounds(audio.audio, sr);
    const pad = Math.round(sr * 0.05);
    const clip = audio.audio.slice(Math.max(0, first - pad), Math.min(audio.audio.length, last + pad));
    spans.push({ id: b.id, speech_start: round(t + Math.min(pad, first) / sr), speech_end: round(t + (clip.length - pad) / sr) });
    parts.push(clip);
    t += clip.length / sr;
    const after = i === beats.length - 1 ? st.tail_sec : st.gap_sec;
    parts.push(silence(after));
    t += after;
    log.info(`voice: ${b.id} spoken (${(clip.length / sr).toFixed(1)} s)`);
  }
  writeWav(wavFile, concatF32(parts), sr);
  const info = { fingerprint: fp, voice: st.voice, speed: st.speed, sr, total_sec: round(t), beats: spans };
  fs.writeFileSync(infoFile, JSON.stringify(info, null, 2));
  return info;
}

/**
 * Beat cut points from the exact speech spans: each beat runs from the previous cut to the middle
 * of the pause before the next line (the same rule mapBeats uses for a recording).
 */
export function beatsFromSpans(spans, totalSec) {
  return spans.map((sp, k) => {
    const next = spans[k + 1];
    const end = next ? round((sp.speech_end + next.speech_start) / 2) : round(totalSec);
    const start = k === 0 ? 0 : round((spans[k - 1].speech_end + sp.speech_start) / 2);
    return { id: sp.id, start, end, speech_start: sp.speech_start, speech_end: sp.speech_end, match: 1, missing: false };
  });
}

/**
 * Fallback word times when whisper fails: spread each line's words over its speech span by length.
 * Rough, so it is only used when the real alignment is not available, and the log says so.
 */
export function estimateWords(scriptBeats, spans) {
  const words = [];
  for (const b of scriptBeats) {
    const sp = spans.find((x) => x.id === b.id);
    if (!sp) continue;
    const ws = b.text.split(/\s+/).filter(Boolean);
    const total = ws.reduce((a, w) => a + w.length + 1, 0);
    let t = sp.speech_start;
    for (const w of ws) {
      const dur = ((w.length + 1) / total) * (sp.speech_end - sp.speech_start);
      words.push({ w, start: round(t), end: round(t + dur * 0.9) });
      t += dur;
    }
  }
  return words;
}
