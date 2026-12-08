// The board: the editable list of shots for one run, plus undo history.
// board.json is read by the "animation" stage, so what you direct is what gets rendered.
import crypto from 'node:crypto';
import { config } from '../core/config.js';
import { artifact } from '../core/state.js';
import { readJson, writeJson } from '../core/paths.js';
import { llm } from '../llm/index.js';
import { round } from '../core/util.js';
import { finaliseScenes, heuristicScenes, designScenes, DIRECTOR_SYSTEM, directorGuide, beatBrief, ART_WORDS } from '../generation/scenes.js';

const J = (s, f, d) => readJson(artifact(s, f), d);
const uid = () => crypto.randomBytes(4).toString('hex');

/** Real timings once you have recorded; otherwise an estimate from word count. */
export function boardTimings(state) {
  const real = J(state, 'timings.json', null);
  if (real) return { ...real, draft: false };
  return draftTimings(J(state, 'script.json'));
}

/** Timings estimated from word count at the script's reading pace (no recording needed). */
export function draftTimings(script) {
  const step = 60 / config().script.wpm;
  let t = 0.2;
  const words = [], beats = [];
  for (const b of script.beats) {
    const start = beats.length ? t - 0.25 : 0;
    for (const w of b.text.split(/\s+/)) {
      words.push({ w, start: round(t), end: round(t + step * 0.85) });
      t += step;
    }
    t += 0.5;
    beats.push({ id: b.id, start: round(start), end: round(t - 0.25) });
  }
  return { draft: true, words, beats, total_sec: beats.at(-1).end };
}

export function loadBoard(state) {
  const saved = J(state, 'board.json', null);
  if (saved?.shots?.length) {
    const board = { v: 1, history: [], ...saved };
    if (saved.shots.some((s) => !s.uid)) { // a hand-written board: give its shots permanent ids once
      board.shots = saved.shots.map((s) => ({ uid: uid(), status: 'draft', ...s }));
      saveBoard(state, board);
    }
    return board;
  }
  const script = J(state, 'script.json');
  // start from: the AI's last design, else the shot sheet Ideation planned (gaps filled simply), else simple recipes
  const fallback = heuristicScenes(script, J(state, 'concept.json'), state.job_id);
  const planned = J(state, 'dossier.json', null)?.shots;
  const fromSheet = Array.isArray(planned) && planned.length
    ? script.beats.flatMap((b) => { const mine = planned.filter((s) => s.beat_id === b.id); return mine.length ? mine : fallback.filter((s) => s.beat_id === b.id); })
    : null;
  const fromPlanner = J(state, 'scenes_raw.json', null)?.scenes;
  const raw = fromPlanner || fromSheet || fallback;
  // planned:false = only a rough draft (simple recipes); "Plan shots" replaces it once the voice exists
  return { v: 1, history: [], planned: Boolean(fromPlanner || fromSheet), shots: raw.map((s) => ({ ...s, uid: uid(), status: 'draft' })) };
}

/**
 * The shot planner (prompt11), run from Studio after the voice exists: designs every line on the
 * real word times. Approved shots are kept as they are; the AI designs only the other lines.
 */
export async function planShots(state, board) {
  const timings = J(state, 'timings.json', null);
  if (!timings) throw new Error('Make the voice first: shots are planned on the real word times.');
  const script = J(state, 'script.json');
  const approved = board.shots.filter((s) => s.status === 'approved');
  const { scenes, source } = await designScenes(state, {
    concept: J(state, 'concept.json'), script, timings, dossier: J(state, 'dossier.json', null), planned: approved.map(strip),
  });
  const keep = new Set(approved.map((s) => s.beat_id));
  const made = scenes.filter((s) => !keep.has(s.beat_id)).map((s) => ({ ...s, uid: uid(), status: 'draft' }));
  // in script order: approved lines exactly as they were, every other line from the planner
  board.shots = script.beats.flatMap((b) => (keep.has(b.id) ? approved.filter((s) => s.beat_id === b.id) : made.filter((s) => s.beat_id === b.id)));
  board.planned = true;
  return { source, lines: script.beats.length - keep.size };
}

export function saveBoard(state, board) {
  board.v++;
  writeJson(artifact(state, 'board.json'), board);
}

/** Change the shots, remembering the previous version for undo. */
export function change(state, board, fn) {
  const before = JSON.parse(JSON.stringify(board.shots));
  fn(board);
  board.history = [...board.history, before].slice(-40);
  saveBoard(state, board);
}

export function compile(state, board, override) {
  const script = J(state, 'script.json');
  const timings = boardTimings(state);
  const shots = override ? board.shots.map((s) => (s.uid === override.uid ? { ...override.shot, uid: s.uid, beat_id: s.beat_id, at: s.at } : s)) : board.shots;
  return { ...finaliseScenes(shots, script, timings, state.fps), timings, script };
}

// ---------- AI ----------

const strip = ({ uid: _u, status: _s, ...s }) => s;

function context(state, board, shot) {
  const { script, timings } = compile(state, board);
  const concept = J(state, 'concept.json');
  const i = board.shots.findIndex((s) => s.uid === shot.uid);
  return `Concept: ${concept.title}
Facts: ${JSON.stringify(concept.key_facts || [])}
Script: ${JSON.stringify(beatBrief(script, timings))}

${directorGuide()}

Earlier shots (for continuity): ${JSON.stringify(board.shots.slice(Math.max(0, i - 3), i).map(strip))}
The shot being directed: ${JSON.stringify(strip(shot))}
It covers beat ${shot.beat_id}${shot.at ? ` from the word "${shot.at}"` : ''}. Keep beat_id and at unchanged.`;
}

export async function ideas(state, board, shot, { mode, note }) {
  const how = mode === 'continue'
    ? 'CONTINUE: carry on from the previous shot. Keep its main subject and place; move the action forward.'
    : 'JUMP: a fresh picture with a different subject, scale or place from the previous shot.';
  const res = await llm(state, {
    system: DIRECTOR_SYSTEM, label: 'ideas', budget: 'studio', temperature: 0.95,
    prompt: `${context(state, board, shot)}

${how}
${note ? `The director asks: ${String(note).slice(0, 400)}\n` : ''}
Offer exactly three clearly different ideas for this shot: one literal and clear, one a visual metaphor with figures, one bold or funny.
Return {"ideas":[{"title":"max 5 words","why":"max 14 words","shot":{...}}]}`,
  });
  return (res.ideas || []).filter((x) => x?.shot).slice(0, 3).map((x) => ({ title: String(x.title || 'Idea').slice(0, 60), why: String(x.why || '').slice(0, 140), shot: x.shot }));
}

/** Without an AI key: three fixed recipes built from the line's own words. */
export function offlineIdeas(state, shot) {
  const text = J(state, 'script.json').beats.find((b) => b.id === shot.beat_id).text.toLowerCase();
  const hits = [...new Set(ART_WORDS.filter(([re]) => re.test(text)).map(([, n]) => n))];
  const a = hits[0] || 'question_mark', b = hits[1] || a;
  const nice = (n) => n.replace(/_/g, ' ');
  return [
    { title: `Close-up: ${nice(a)}`, why: 'Fills the frame, camera pushes in.', shot: { template: 'composition', camera: { move: 'push_in' }, data: { layers: [{ kind: 'art', name: a, x: 50, y: 58, size: 62, loop: 'float' }] } } },
    { title: `Many of: ${nice(a)}`, why: 'A crowd that falls into order.', shot: { template: 'composition', bg: 'lab', data: { layers: [{ kind: 'swarm', name: a, n: 14, item_size: 14, x: 50, y: 60, size: 62, from: 'scatter', to: 'grid' }] } } },
    { title: `Figure meets ${nice(b)}`, why: 'A reaction beside the object.', shot: { template: 'composition', camera: { move: 'pan_left' }, data: { layers: [{ kind: 'figure', x: 24, y: 72, size: 50, pose: 'surprised', expression: 'surprised' }, { kind: 'art', name: b, x: 70, y: 55, size: 42, loop: 'sway' }] } } },
  ];
}

export async function feedback(state, board, shot, { text, layer }) {
  const focus = Number.isInteger(layer) && shot.data?.layers?.[layer] ? `The director clicked layer ${layer}: ${JSON.stringify(shot.data.layers[layer])}. Change that layer unless told otherwise.` : '';
  const res = await llm(state, {
    system: DIRECTOR_SYSTEM, label: 'feedback', budget: 'studio', temperature: 0.6,
    prompt: `${context(state, board, shot)}

${focus}
The director says: ${text}
Change only what was asked; keep everything else exactly as it is.
Return {"shot": {...the full revised shot}, "say": "what you changed, max 15 words"}`,
  });
  if (!res.shot) throw new Error('The AI returned no shot. Try rephrasing.');
  return { shot: res.shot, say: String(res.say || 'Changed.').slice(0, 160) };
}

/** New shots for every line that has no approved shot. Returns the shots; the caller applies them. */
export async function redraw(state, board) {
  const { script, timings } = compile(state, board);
  const concept = J(state, 'concept.json');
  const approved = board.shots.filter((s) => s.status === 'approved');
  const locked = new Set(approved.map((s) => s.beat_id));
  const open = script.beats.filter((b) => !locked.has(b.id)).map((b) => b.id);
  if (!open.length) return [];
  const res = await llm(state, {
    system: DIRECTOR_SYSTEM, label: 'finish', budget: 'studio',
    prompt: `Concept: ${concept.title}
Facts: ${JSON.stringify(concept.key_facts || [])}
Script: ${JSON.stringify(beatBrief(script, timings))}

${directorGuide()}

Already approved by the director, match their taste: ${JSON.stringify(approved.map(strip))}

Design shots for these beats only: ${open.join(', ')}. Beats over 4 seconds usually get 2 shots. The cta beat is one end_card.
Return {"scenes":[shot,...]}`,
  });
  return (res.scenes || []).filter((s) => open.includes(s?.beat_id));
}

/** Replace whole lines with new shots; lines not in `made` stay as they are. */
export function replaceLines(board, script, made) {
  const redone = new Set(made.map((s) => s.beat_id));
  board.shots = script.beats.flatMap((b) => (redone.has(b.id) ? made.filter((s) => s.beat_id === b.id).map((s) => ({ ...s, uid: uid(), status: 'draft' })) : board.shots.filter((s) => s.beat_id === b.id)));
  return redone.size;
}

export function split(board, u, at) {
  const i = board.shots.findIndex((s) => s.uid === u);
  const n = { ...JSON.parse(JSON.stringify(board.shots[i])), uid: uid(), at, status: 'draft' };
  board.shots.splice(i + 1, 0, n);
  return n.uid;
}
