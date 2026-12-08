// Code checks: the reviewer's free, exact half (PLAN.md S3). No AI. Each check returns review notes.
//
//   R3 shot sheet : cue words really said, list items with their own cue, late cues, monotony, arsenal gaps
//   R4 layout     : text outside the safe area (from the render's QC)
//   R5 video      : picture standing still, silence in the voice, loudness
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ffmpegPath } from '../core/tools.js';
import { decode, rms, SR } from '../voice/pcm.js';
import { note } from './notes.js';

const run = promisify(execFile);
const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9']/g, '');
const beatAt = (timings, t) => timings.beats.find((b) => t >= b.start && t < b.end)?.id || timings.beats.at(-1)?.id || null;

/** Every cue word in a shot's settings, with where it sits ("steps 2 at"). */
function cueWords(data, path = '') {
  const out = [];
  for (const [k, v] of Object.entries(data || {})) {
    if (k === 'at' && typeof v === 'string' && v) out.push({ path: path || 'at', word: v });
    else if (v && typeof v === 'object') out.push(...cueWords(v, path ? `${path} ${k}` : k));
  }
  return out;
}

/** R3: checks on the shots against the real (or estimated) word times. */
export function shotChecks({ script, timings, scenes }) {
  const notes = [];
  const words = timings.words || [];
  script.beats.forEach((b, i) => {
    const tb = timings.beats[i];
    const said = words.filter((w) => w.start >= tb.start - 0.01 && w.start < tb.end);
    const speech0 = tb.speech_start ?? said[0]?.start ?? tb.start;
    const speech1 = tb.speech_end ?? said.at(-1)?.end ?? tb.end;
    if (b.drawable === false) notes.push(note({ gate: 'R3', by: 'code:gap', beat: b.id, at: tb.start, severity: 'polish', issue: 'The storyboard said nothing in the arsenal can draw this line', evidence: b.visual || '', fix_hint: 'pick the closest kit by hand; note the missing kit for the backlog' }));
    for (const sc of scenes.filter((x) => x.beat_id === b.id)) {
      for (const c of cueWords(sc.data)) {
        const hit = said.find((w) => norm(w.w) === norm(c.word));
        if (!hit) {
          notes.push(note({ gate: 'R3', by: 'code:cue', beat: b.id, at: sc.start, issue: `Cue word "${c.word}" is not said in this line`, evidence: `${sc.template}: ${c.path}`, fix_hint: 'pick a word from the line, or "automatic"', fix_route: 'auto' }));
        } else if (speech1 - speech0 > 2 && (hit.start - speech0) / (speech1 - speech0) > 0.6) {
          const pct = Math.round(((hit.start - speech0) / (speech1 - speech0)) * 100);
          notes.push(note({ gate: 'R3', by: 'code:late', beat: b.id, at: hit.start, severity: 'polish', issue: `Cue "${c.word}" is said ${pct}% into the line, after most of the explanation`, evidence: `${sc.template}: ${c.path}`, fix_hint: 'cue on the first word that names the thing shown' }));
        }
      }
      // list items sharing one cue word appear together instead of one by one
      for (const [key, list] of Object.entries(sc.data || {})) {
        if (!Array.isArray(list) || list.length < 2) continue;
        const ats = list.map((x) => (x && typeof x === 'object' ? norm(x.at || '') : '')).filter(Boolean);
        const dup = ats.find((w, k) => ats.indexOf(w) !== k);
        if (dup) notes.push(note({ gate: 'R3', by: 'code:list', beat: b.id, at: sc.start, issue: `Several ${key} share the cue "${dup}", so they appear at the same moment`, evidence: `${sc.template}: ${ats.join(', ')}`, fix_hint: 'give each item its own word, in spoken order' }));
      }
    }
  });
  // the same picture type 3+ times in a row looks monotonous
  let runStart = 0;
  for (let i = 1; i <= scenes.length; i++) {
    if (i < scenes.length && scenes[i].template === scenes[runStart].template) continue;
    if (i - runStart >= 3 && scenes[runStart].template !== 'end_card') {
      notes.push(note({ gate: 'R3', by: 'code:monotony', beat: scenes[runStart].beat_id, at: scenes[runStart].start, severity: 'polish', issue: `${i - runStart} "${scenes[runStart].template}" shots in a row`, fix_hint: 'change one of them to a different kit or a figure' }));
    }
    runStart = i;
  }
  // one note per problem: list items with the same late cue are one note, not four
  return [...new Map(notes.map((n) => [n.key, n])).values()];
}

/** R4: the render's own layout QC (text outside the safe area, overflow), as notes. */
export function layoutChecks(qc, scenes) {
  return (qc || []).filter((q) => q.scene && q.scene !== 'captions').map((q) => {
    const sc = scenes.find((x) => x.id === q.scene);
    return note({ gate: 'R4', by: 'code:layout', beat: sc?.beat_id || null, at: sc?.start ?? null, issue: q.check === 'safe_area' ? 'Text reaches outside the safe area (may be covered by the app\'s buttons)' : `Layout problem: ${q.check}`, evidence: String(q.detail || ''), fix_hint: 'shorten the label or move it inward' });
  });
}

/**
 * R5: the picture standing still. Looks at 4 frames a second of the picture area only (captions
 * change all the time, so they are cut away) and finds stretches where nothing moves.
 */
export async function staticPictureChecks(videoFile, timings, { minSec = 2.5 } = {}) {
  const W = 54, H = 54, fps = 4;
  // stage area: below the headline zone top, above the captions band
  const { stdout } = await run(ffmpegPath(), ['-hide_banner', '-loglevel', 'error', '-i', videoFile, '-vf', `fps=${fps},crop=1080:1050:0:250,scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 });
  const n = Math.floor(stdout.length / (W * H));
  const still = [];
  for (let f = 1; f < n; f++) {
    let d = 0;
    for (let p = 0; p < W * H; p++) d += Math.abs(stdout[f * W * H + p] - stdout[(f - 1) * W * H + p]);
    still.push(d / (W * H) < 0.35);
  }
  const notes = [];
  let a = null;
  for (let f = 0; f <= still.length; f++) {
    if (f < still.length && still[f]) { if (a == null) a = f; continue; }
    if (a != null) {
      const t0 = (a + 1) / fps, t1 = (f + 1) / fps;
      if (t1 - t0 >= minSec) {
        notes.push(note({ gate: 'R5', by: 'code:static', beat: beatAt(timings, t0), at: t0, issue: `The picture does not change for ${(t1 - t0).toFixed(1)} s`, evidence: `frames ${t0.toFixed(1)}–${t1.toFixed(1)} s are almost identical (captions ignored)`, fix_hint: 'add a cue on a word in that stretch, or split the shot', key: `R5|code:static|${beatAt(timings, t0)}` }));
      }
      a = null;
    }
  }
  return notes;
}

/** R5: long silences inside the voice (dead air), and the final loudness. */
export async function audioChecks(voiceFile, timings, loudness) {
  const notes = [];
  const samples = await decode(voiceFile);
  const hop = Math.round(SR * 0.1);
  const first = timings.words?.[0]?.start ?? 0, last = timings.words?.at(-1)?.end ?? timings.total_sec;
  let quiet = null;
  for (let i = Math.floor(first * 10); i <= Math.ceil(last * 10); i++) {
    const loud = rms(samples, i * hop, (i + 1) * hop) > 0.004;
    if (!loud && quiet == null) quiet = i;
    if (loud && quiet != null) {
      const sec = (i - quiet) / 10;
      if (sec >= 1.2) notes.push(note({ gate: 'R5', by: 'code:silence', beat: beatAt(timings, quiet / 10), at: quiet / 10, severity: 'polish', issue: `${sec.toFixed(1)} s of silence in the voice`, fix_hint: 'shorten the pause between lines (voice settings: gap)' }));
      quiet = null;
    }
  }
  if (loudness?.output_i != null && Math.abs(loudness.output_i + 14) > 1) {
    notes.push(note({ gate: 'R5', by: 'code:loudness', severity: 'polish', issue: `Loudness is ${loudness.output_i} LUFS; Shorts expect about -14`, fix_hint: 'rebuild; the mix is normalised to -14' }));
  }
  return notes;
}

/** The checkers this file owns, for saveNotes(). */
export const CODE_CHECKERS = ['code:gap', 'code:cue', 'code:late', 'code:list', 'code:monotony', 'code:layout', 'code:static', 'code:silence', 'code:loudness'];
