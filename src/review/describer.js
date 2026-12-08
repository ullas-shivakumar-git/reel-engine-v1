// The describer (prompt19, roadmap S4): an AI that WATCHES the finished video with its sound and
// reports only facts, per beat. It does not judge: the R2 test showed small models see well but
// judge badly, so judging is a separate step (judge.js).
//
// Because we know the plan (which labels and pictures each shot should show), the describer's
// accuracy is measured automatically: no one has to label anything. You can also rate each beat
// in Studio (right / wrong), which is the S4 owner check.
import fs from 'node:fs';
import { artifact } from '../core/state.js';
import { readJson, writeJson } from '../core/paths.js';
import { aiVision } from '../ai/index.js';
import { catalog } from '../generation/catalog.js';

const str = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const toks = (s) => String(s).toLowerCase().replace(/[*_]/g, ' ').split(/[^a-z0-9]+/).filter((w) => w.length > 2);

export const DESCRIBER_SYSTEM = 'You describe what is on screen in a short vertical video. Facts only: no opinions, no advice, no scores. Return JSON only.';

export function describerPrompt(script, timings) {
  return `The video has these beats. SPOKEN is what the voice says (from the audio); it is NOT on screen unless you see it.
${script.beats.map((b, i) => `${b.id}  ${timings.beats[i].start.toFixed(1)}-${timings.beats[i].end.toFixed(1)} s  SPOKEN: ${b.text}`).join('\n')}

For each beat report what is ON SCREEN during its time. Ignore the subtitles near the bottom of the frame (they repeat the spoken words).
- "objects": the things drawn, as simple nouns (e.g. "gear", "fridge", "arrow", "stick figure")
- "screen_text": every piece of text exactly as shown, except the subtitles
- "motion": what moves or changes, max 20 words
- "changes_at": the seconds (from the start of the video) when the picture visibly changes
Return {"beats": [{"id": "b1", "objects": [], "screen_text": [], "motion": "", "changes_at": []}]}`;
}

export function shapeDescription(res, script) {
  const got = new Map((Array.isArray(res?.beats) ? res.beats : []).map((b) => [String(b?.id), b]));
  return script.beats.map((b) => {
    const g = got.get(b.id) || {};
    return {
      id: b.id,
      objects: (Array.isArray(g.objects) ? g.objects : []).slice(0, 12).map((x) => str(x, 40)).filter(Boolean),
      screen_text: (Array.isArray(g.screen_text) ? g.screen_text : []).slice(0, 12).map((x) => str(x, 80)).filter(Boolean),
      motion: str(g.motion, 160),
      changes_at: (Array.isArray(g.changes_at) ? g.changes_at : []).map(Number).filter(Number.isFinite).slice(0, 10),
      missing: !got.has(b.id),
    };
  });
}

/** What the plan says should be on screen in a beat: the labels (text) and the pictures (art names). */
export function planFacts(scenes, beatId) {
  const cat = catalog();
  const art = new Set([...cat.art, ...cat.props]);
  const labels = [], pics = [];
  const walk = (o) => {
    for (const [k, v] of Object.entries(o || {})) {
      if (typeof v === 'string') {
        if (art.has(v)) pics.push(v);
        else if (/headline|label|title|text|note|subtitle|caption/.test(k) && v.trim()) labels.push(v.replace(/\*/g, ''));
      } else if (v && typeof v === 'object') walk(v);
    }
  };
  for (const s of scenes.filter((x) => x.beat_id === beatId)) walk(s.data);
  return { labels: [...new Set(labels)], art: [...new Set(pics)] };
}

/**
 * How well the description matches the plan, per beat and overall:
 *   label found: most of its words appear in the described screen text
 *   picture found: one of its words appears among the described objects or text
 *   beat confirmed: at least half of what was planned for it was seen
 */
export function accuracy(described, scenes) {
  let labels = 0, labelsSeen = 0, art = 0, artSeen = 0, beats = 0, confirmed = 0;
  const per = described.map((d) => {
    const plan = planFacts(scenes, d.id);
    const textTok = new Set(d.screen_text.flatMap(toks));
    const allTok = new Set([...textTok, ...d.objects.flatMap(toks)]);
    const lHit = plan.labels.filter((l) => { const t = toks(l); return t.length && t.filter((w) => textTok.has(w)).length / t.length >= 0.6; });
    const aHit = plan.art.filter((a) => toks(a).some((w) => allTok.has(w)));
    labels += plan.labels.length; labelsSeen += lHit.length; art += plan.art.length; artSeen += aHit.length;
    const planned = plan.labels.length + plan.art.length;
    if (planned) { beats++; if ((lHit.length + aHit.length) / planned >= 0.5) confirmed++; }
    return { id: d.id, labels: plan.labels, labels_seen: lHit, art: plan.art, art_seen: aHit, confirmed: planned ? (lHit.length + aHit.length) / planned >= 0.5 : null };
  });
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : null);
  return { per_beat: per, label_recall: pct(labelsSeen, labels), art_recall: pct(artSeen, art), beats_confirmed: pct(confirmed, beats) };
}

/** S4 verdict, decided in PLAN.md before any test: is the describer good enough to use in Studio? */
export function describerVerdict(acc, validJson) {
  const ok = validJson && (acc.beats_confirmed ?? 0) >= 85 && (acc.label_recall ?? 0) >= 80;
  return ok ? 'use it' : 'not yet: review from code checks and the plan only';
}

/** Watch final.mp4 and describe it. Saves describer.json (keeping your ratings) and returns it. */
export async function describeVideo(state) {
  const file = artifact(state, 'final.mp4');
  if (!fs.existsSync(file)) throw new Error('Build the video first: the describer watches the finished MP4.');
  const size = fs.statSync(file).size;
  if (size > 15 * 1024 * 1024) throw new Error(`The video is ${Math.round(size / 1048576)} MB; the describer takes up to 15 MB.`);
  const script = readJson(artifact(state, 'script.json'));
  const timings = readJson(artifact(state, 'timings.json'));
  const { scenes } = readJson(artifact(state, 'scenes.json'));
  const res = await aiVision({ task: 'describer', system: DESCRIBER_SYSTEM, prompt: describerPrompt(script, timings), media: [{ mime: 'video/mp4', data: fs.readFileSync(file) }] });
  const beats = shapeDescription(res, script);
  const valid = Array.isArray(res?.beats) && beats.some((b) => !b.missing);
  const acc = accuracy(beats, scenes);
  const old = readJson(artifact(state, 'describer.json'), null);
  const out = { at: new Date().toISOString(), video: 'final.mp4', valid_json: valid, beats, accuracy: acc, verdict: describerVerdict(acc, valid), ratings: old?.ratings || {} };
  writeJson(artifact(state, 'describer.json'), out);
  return out;
}

/** Your check of the describer for one beat: right (true) or wrong (false). */
export function rateBeat(state, beat, right) {
  const d = readJson(artifact(state, 'describer.json'), null);
  if (!d) throw new Error('Run the describer first.');
  d.ratings[beat] = Boolean(right);
  const r = Object.values(d.ratings);
  d.owner_agrees = r.length ? Math.round((r.filter(Boolean).length / r.length) * 100) : null;
  writeJson(artifact(state, 'describer.json'), d);
  return d;
}
