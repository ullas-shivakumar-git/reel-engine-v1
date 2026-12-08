// The sound planner (prompt12): which sounds play, and on which spoken word.
// Idea from stickman-video-director: three layers, and every cue must have a cause.
//
//   action   : a short sound caused by something on screen   ("pop" when the compressor appears)
//   emotion  : a hit on the key moment                        ("ding" on the payoff)
//   ambience : a quiet bed under one or more lines            ("hum" while the fridge runs)
//
// The AI only chooses from our library and names the word; code turns words into seconds and
// throws away anything that is not in the library, not in the line, or too crowded.
import { libraryText } from './library.js';

const str = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9']/g, '');

export const SOUND_SYSTEM = `You are the sound designer for AnythingClub, calm and dry stick-figure explainer shorts. Sound supports the picture and never competes with the voice: few sounds, each with a clear cause on screen. Silence is a good answer for most words. Return JSON only.`;

/** What the planner sees for each line: the words with their seconds, and what the picture does. */
export function soundPrompt({ script, scenes, timings, lib }) {
  const beats = script.beats.map((b, i) => {
    const tb = timings.beats[i];
    const words = (timings.words || []).filter((w) => w.start >= tb.start - 0.01 && w.start < tb.end).map((w) => w.w).join(' ');
    const shots = scenes.filter((s) => s.beat_id === b.id).map((s) => {
      const cues = [];
      JSON.stringify(s.data || {}, (k, v) => { if (k === 'at' && typeof v === 'string') cues.push(v); return v; });
      return `${s.template}${cues.length ? ` (things change on: ${cues.join(', ')})` : ''}`;
    });
    return `[${b.id} ${b.role}] PICTURE: ${shots.join(' then ')}\n   SAID: ${words || b.text}`;
  }).join('\n');
  return `Sound library (use these names only):
${libraryText(lib)}

The video, line by line:
${beats}

Rules:
- "cues": action or emotion sounds. "at" is ONE word copied from that line's SAID text: the moment the sound plays. "why" names what on screen causes it.
- At most 2 cues per line, and about 6-10 in the whole video. The hook and the payoff deserve one each.
- "ambience": 0-2 quiet beds, each over a run of lines where the place makes a sound (a machine, wind, water). Leave it out when nothing on screen makes a sound.
Return {"cues": [{"beat": "b2", "layer": "action|emotion", "sound": "name", "at": "word", "why": "max 10 words"}], "ambience": [{"from": "b1", "to": "b3", "sound": "name", "why": "max 10 words"}]}`;
}

/** The time a word is first said inside a beat, or null. */
function wordTime(word, tb, words) {
  const want = norm(word);
  if (!want) return null;
  const hit = words.find((w) => w.start >= tb.start - 0.01 && w.start < tb.end && norm(w.w) === want);
  return hit ? hit.start : null;
}

/**
 * Check the planner's answer against the library and the voice. Returns
 * { cues: [{ beat, layer, sound, t, why }], beds: [{ sound, start, end, why }] } in seconds.
 */
export function shapeSound(res, { script, timings, lib }) {
  const byName = new Map(lib.map((x) => [x.name, x]));
  const ids = script.beats.map((b) => b.id);
  const cues = [];
  for (const c of Array.isArray(res?.cues) ? res.cues.slice(0, 20) : []) {
    const i = ids.indexOf(String(c?.beat));
    const s = byName.get(String(c?.sound));
    if (i < 0 || !s || s.kind === 'ambience') continue;
    const tb = timings.beats[i];
    const t = wordTime(c.at, tb, timings.words || []) ?? (tb.speech_start ?? tb.start);
    if (cues.filter((x) => x.beat === ids[i]).length >= 2) continue; // at most 2 per line
    if (cues.some((x) => Math.abs(x.t - t) < 0.3)) continue; // never two sounds on top of each other
    cues.push({ beat: ids[i], layer: s.kind, sound: s.name, t: Math.round(t * 100) / 100, why: str(c.why, 80) });
  }
  const beds = [];
  for (const a of Array.isArray(res?.ambience) ? res.ambience.slice(0, 2) : []) {
    const s = byName.get(String(a?.sound));
    const i = ids.indexOf(String(a?.from)), j = ids.indexOf(String(a?.to ?? a?.from));
    if (!s || s.kind !== 'ambience' || i < 0 || j < i) continue;
    beds.push({ sound: s.name, start: timings.beats[i].start, end: timings.beats[j].end, why: str(a.why, 80) });
  }
  cues.sort((a, b) => a.t - b.t);
  return { cues, beds };
}

/** Without AI: a soft pop when each new picture starts, and a ding on the payoff. Simple and safe. */
export function fallbackSound({ script, scenes, timings }) {
  const cues = [];
  for (const s of scenes) {
    const b = script.beats.find((x) => x.id === s.beat_id);
    if (!b || b.role === 'cta' || s.start < 0.3) continue;
    cues.push({ beat: b.id, layer: 'action', sound: 'pop', t: Math.round((s.start + 0.05) * 100) / 100, why: 'a new picture' });
  }
  const p = script.beats.findIndex((b) => b.role === 'payoff');
  if (p >= 0) {
    const t = timings.beats[p].speech_start ?? timings.beats[p].start;
    const free = cues.filter((c) => Math.abs(c.t - t) >= 0.3);
    free.push({ beat: script.beats[p].id, layer: 'emotion', sound: 'ding', t: Math.round(t * 100) / 100, why: 'the payoff' });
    return { cues: free.sort((a, b) => a.t - b.t), beds: [] };
  }
  return { cues, beds: [] };
}

/** Credit lines for the sounds used (own work and CC0 need none). */
export function soundCredits(plan, lib) {
  const used = new Set([...plan.cues, ...plan.beds].map((c) => c.sound));
  return [...new Set(lib.filter((x) => used.has(x.name) && x.credit).map((x) => x.credit))];
}
