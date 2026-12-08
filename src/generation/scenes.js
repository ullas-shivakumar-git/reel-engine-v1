// Scene design: one structured LLM call that picks a template per beat and fills its
// slots. It never writes CSS. Durations come from the voice, never from the model.
import { llm, llmAvailable, QuotaExceeded } from '../llm/index.js';
import { catalog, catalogSummary } from './catalog.js';
import { loadFormat } from '../formats/index.js';
import { round, seededRandom, compareTokens } from '../core/util.js';
import { cleanComposition, cleanCamera, cleanSrc } from './compose.js';
import { isKit, cleanKit, kitBrief } from './kits.js';
import { log } from '../core/log.js';

export const DIRECTOR_SYSTEM = `You are the art director for AnythingClub, a hand-drawn stick-figure explainer channel. For each narration beat you design one or more SHOTS as JSON data. You never write CSS or HTML.
Principles:
- Prefer a SCENE KIT whenever one fits: kits are animated diagrams (things flowing, splitting, zooming in, cause chains, comparisons, cycles, scale, waves) that always draw cleanly. You only fill in their settings. Use "composition" only for what no kit shows (a figure reacting, a metaphor with characters).
- SHOW the thing being said. If the line is about molecules, molecules are on screen doing what the line says. A figure pointing at a generic object is a failure.
- Something changes on a spoken word: use "at", "move", "out" and swarm "cue" with words copied exactly from that beat. Pick the FIRST word that names the thing shown, so the picture appears as the explanation starts, not after it.
- Use visual metaphor and dry humour: figures can BE the thing (molecules holding hands, electrons queueing).
- Vary shot size, background and camera between neighbours. Never repeat the same layout twice in a row.
- Nothing factually wrong in the picture.
- Captions already show every word, so on-screen text is only a label or a number. Wrap at most one key word per text in *asterisks* for the accent colour.
- Keep it uncluttered: one main subject, 1-5 layers. Objects must not cover each other or a figure's face. Keep y between 25 and 90; leave y under 28 free when there is a headline.
Return JSON only.`;

export function directorGuide() {
  const cat = catalog();
  const plain = Object.fromEntries(Object.entries(cat.templates).filter(([, v]) => !v.kit));
  return `${catalogSummary()}
Motions: ${cat.motions.join(', ')}. Loops: ${cat.loops.join(', ')}. Swarm patterns: ${cat.patterns.join(', ')}.

Scene kits ("template" is the kit name, "data" is its settings; text fields may wrap one word in *asterisks* for the accent colour):
${kitBrief()}

Other templates and their slots:
${JSON.stringify(plain)}
Types: ${JSON.stringify(cat.types)}

A shot is {"beat_id", "at", "template", "data", "enter", "exit", "bg", "camera"}.
- "at": omit for a beat's first shot. For a second shot in the same beat, a word copied from that beat where the cut happens, at least 1.5 seconds in.
- "camera": {"move": one of camera, "x": 0-100, "y": 0-100, "at": word?}. "exit" is "none" or "fade".`;
}

export const beatBrief = (script, timings) => script.beats.map((b, i) => ({ id: b.id, role: b.role, text: b.text, visual_hint: b.visual || undefined, cue: b.cue?.length ? b.cue : undefined, seconds: round(timings.beats[i].end - timings.beats[i].start, 1) }));

/** Beat ids that have at least one shot the visual system can draw. */
export function coveredBeats(shots, cat = catalog()) {
  const ok = (s) => s && cat.templates[s.template] && (s.template !== 'composition' || (Array.isArray(s.data?.layers) && s.data.layers.length));
  return new Set((shots || []).filter(ok).map((s) => s.beat_id));
}

/**
 * Shots for every beat. `planned` are shots already designed (the shot sheet from Ideation);
 * the AI is asked only for beats that have none, and asked once more for any it skipped.
 * Without AI capacity the missing beats get the deterministic fallback in finaliseScenes.
 */
export async function designScenes(state, { concept, script, timings, dossier = null, planned = [] }) {
  const scenes = [...planned];
  let source = planned.length ? 'shot_sheet' : 'llm';
  for (let round = 0; round < 2; round++) {
    const have = coveredBeats(scenes);
    const missing = script.beats.filter((b) => !have.has(b.id)).map((b) => b.id);
    if (!missing.length) break;
    if (!llmAvailable()) { source = planned.length ? source : 'heuristic'; break; }
    try {
      log.info(`animation: AI designing ${missing.length === script.beats.length ? 'every beat' : `beats ${missing.join(', ')}`}${round ? ' (retry for beats it skipped)' : ''}`);
      const got = await askDirector(state, { concept, script, timings, dossier, only: missing, planned: scenes });
      scenes.push(...got.filter((s) => missing.includes(s?.beat_id)));
      if (planned.length) source = 'shot_sheet+llm';
    } catch (e) {
      // with nothing planned, a broken first answer is a real failure; otherwise fill the gaps
      if (!(e instanceof QuotaExceeded) && round === 0 && !planned.length) throw e;
      log.warn(`scene design: the deterministic pattern fills the gaps (${e.message.split('\n')[0]})`);
      if (!planned.length) source = 'heuristic';
      break;
    }
  }
  // keep the script's beat order: shots of one beat stay together, in the order they came
  const order = new Map(script.beats.map((b, i) => [b.id, i]));
  scenes.sort((a, b) => (order.get(a?.beat_id) ?? 99) - (order.get(b?.beat_id) ?? 99));
  return { scenes, source };
}

async function askDirector(state, { concept, script, timings, dossier, only, planned }) {
  const look = dossier ? loadFormat(dossier.format)?.visual : null;
  const director = dossier?.review?.director;
  // the real voice: each beat's words with the second they are spoken (from the beat's start),
  // so cuts land on real pauses and pictures land on real words
  const brief = beatBrief(script, timings).map((b, i) => {
    const tb = timings.beats[i];
    const spoken = (timings.words || []).filter((w) => w.start >= tb.start - 0.01 && w.start < tb.end).map((w) => `${w.w}@${round(w.start - tb.start, 1)}`);
    return { ...b, ...(timings.draft ? {} : { spoken: spoken.join(' ') }) };
  });
  const prompt = `Concept: ${concept.title} — ${concept.angle}
${concept.payoff ? `Payoff: ${concept.payoff}
` : ''}Facts: ${JSON.stringify(concept.key_facts || [])}
${concept.characters?.length ? `Characters (keep each one recognisable in every shot): ${concept.characters.map((c) => `${c.name}: ${c.look}`).join('; ')}
` : ''}${look ? `Look of this format: ${look}
` : ''}${director?.problems?.length ? `The director asked for: ${director.problems.map((p) => `${p.beat}: ${p.fix}`).join('; ')}
` : ''}
${directorGuide()}

Rules:
- Design shots for these beats only, in order: ${only.join(', ')}. Every one of them needs at least one shot.
- Beats over 6 seconds usually get 2 shots (the second starts on a word, "at"); a kit already moves on its own words, so one kit shot can carry a long beat.
- The hook beat must show the question itself, strikingly. The final "cta" beat is one "end_card".
- Follow each beat's "visual_hint" (the storyboard's picture idea) and cut on its "cue" words.
- "spoken" lists each word with the second it is said, counted from the beat's start (word@seconds). Every "at" must be one of these words, normally said in the first half of the beat, so the picture appears as the explanation starts. A second shot in a beat starts on a word after a pause.
- Never repeat the same kit with the same settings twice in a row.
${planned.length ? `\nShots already made for the other beats (match their look, do not redo them): ${JSON.stringify(planned.slice(0, 12).map((s) => ({ beat_id: s.beat_id, template: s.template })))}\n` : ''}
Beats:
${JSON.stringify(brief.filter((b) => only.includes(b.id)), null, 1)}

Return {"scenes": [shot, ...]}`;
  const res = await llm(state, { system: DIRECTOR_SYSTEM, prompt, label: 'animation', temperature: 0.7 });
  return Array.isArray(res?.scenes) ? res.scenes : [];
}

/** Deterministic fallback: keyword-driven pose/prop choice. No model, same output every time. */
export function heuristicScenes(script, concept, seed) {
  const rnd = seededRandom(seed);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const propFor = (t) => {
    const l = t.toLowerCase();
    for (const [re, p] of ART_WORDS) if (re.test(l)) return p;
    return null;
  };
  const n = script.beats.length;
  return script.beats.map((b, i) => {
    const t = b.text;
    const NUMW = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000, million: 1e6 };
    const spelled = t.toLowerCase().match(new RegExp(`\\b(${Object.keys(NUMW).join('|')})\\s+(percent|times)\\b`));
    const num = t.match(/(\d[\d,.]*)\s*(%|percent|times|x)?/) || (spelled ? [spelled[0], String(NUMW[spelled[1]]), spelled[2]] : null);
    if (b.role === 'cta' || i === n - 1) return { beat_id: b.id, template: 'end_card', data: {}, enter: 'pop', exit: 'none' };
    if (b.role === 'hook' || i === 0)
      return { beat_id: b.id, template: 'title_card', data: { title: concept.title, figure: { pose: /\?/.test(t) ? 'confused' : 'thinking', expression: 'confused' } }, enter: 'pop', exit: 'none' };
    if (num && parseFloat(num[1].replace(/,/g, '')) > 1)
      return {
        beat_id: b.id, template: 'stat_reveal',
        data: { value: parseFloat(num[1].replace(/,/g, '')), suffix: num[2] ? (num[2].startsWith('p') || num[2] === '%' ? '%' : 'x') : '', label: t.split(/\s+/).slice(0, 7).join(' '), figure: { pose: 'surprised', expression: 'surprised' } },
        enter: 'pop', exit: 'none',
      };
    // the payoff: the whole line on screen if it is short; never half a sentence
    if (b.role === 'payoff' && t.split(/\s+/).length <= 10) return { beat_id: b.id, template: 'big_text', data: { text: t, emphasis: (b.stress || [])[0] }, enter: 'pop', exit: 'none' };
    if (b.role === 'payoff') return { beat_id: b.id, template: 'figure_scene', data: { figure: { pose: 'pointing', expression: 'pleased' }, props: [{ name: 'lightbulb', position: 'right' }] }, enter: 'slide_up', exit: 'none' };
    const prop = propFor(t);
    const pose = /\?/.test(t) ? 'confused' : /but|actually|turns out|surprising/i.test(t) ? 'surprised' : prop ? 'pointing' : pick(['standing', 'thinking', 'walking']);
    const expression = pose === 'surprised' ? 'surprised' : pose === 'confused' ? 'confused' : pick(['neutral', 'pleased']);
    const bg = BG_WORDS.find(([re]) => re.test(t.toLowerCase()))?.[1] || 'plain';
    const camera = { move: ['push_in', 'pan_left', 'pull_out', 'pan_right'][i % 4] };
    const layers = [{ kind: 'figure', x: prop ? 24 : 50, y: 72, size: 50, pose, expression }];
    if (prop) layers.push({ kind: 'art', name: prop, x: 70, y: 55, size: 42, at: prop.split('_')[0], loop: pick(['float', 'sway', 'pulse']) });
    return { beat_id: b.id, template: 'composition', data: { layers }, enter: 'slide_up', exit: 'none', bg, camera };
  });
}

// word -> picture, for runs without an AI key
export const ART_WORDS = [
  [/molecule|hydrogen|oxygen|chemical/, 'molecule'], [/\bice\b|freez|frozen|cold/, 'ice_cube'], [/fish|lake|sea|ocean/, 'fish'], [/water|liquid|rain|wet|drop/, 'water_drop'],
  [/fire|burn|hot|heat|melt|molten|warm/, 'flame'], [/sun|light|bright|sky/, 'sun'], [/moon|night|sleep/, 'moon'], [/cloud|weather|air/, 'cloud'], [/electric|energy|power|shock/, 'lightning'],
  [/tree|plant|forest/, 'tree'], [/mountain|rock|stone/, 'mountain'], [/heart|blood|love/, 'heart'], [/brain|think|memory|mind/, 'brain'], [/eye|see|look|colou?r/, 'eye'], [/ear|hear|listen/, 'ear'],
  [/sound|noise|music|wave/, 'sound_waves'], [/headphone/, 'headphones'], [/idea|invent/, 'lightbulb'], [/machine|engine|work/, 'gear'], [/phone|call/, 'phone'], [/computer|internet/, 'laptop'],
  [/car|drive|road/, 'car'], [/plane|fly|flight/, 'plane'], [/rocket|launch/, 'rocket'], [/earth|world/, 'earth'], [/planet|space/, 'planet'], [/fridge|refrigerator/, 'fridge'],
  [/money|cost|price|pay|cheap|expensive|rupee|dollar/, 'money_note'], [/secure|lock|safe/, 'lock'], [/book|read|learn/, 'book'], [/battery|charge/, 'battery'], [/magnet/, 'magnet'], [/temperature|degree/, 'thermometer'],
  [/skin|hand|touch/, 'hand'], [/cell|germ|bacteria/, 'cell'], [/atom|electron/, 'atom'], [/people|everyone|crowd/, 'crowd'], [/house|home|room/, 'house'], [/time|second|minute|hour|year|day/, 'clock'],
  [/grow|rate|increase|decrease/, 'chart'], [/tiny|small|closer|detail/, 'magnifier'], [/why|how|what|wonder/, 'question_mark'],
];
const BG_WORDS = [[/lake|float|sea|ocean/, 'water'], [/fish|under/, 'underwater'], [/ice|freez|cold|winter/, 'cold'], [/hot|heat|fire|molten|melt/, 'warm'], [/night|space|star|moon/, 'night'], [/city|street|road/, 'city'], [/tree|sky|plant|sun/, 'outdoors'], [/molecule|atom|cell|chemical/, 'lab'], [/room|home|house|sleep/, 'room']];

const MIN_SHOT = 1.0;

/** When `phrase` is spoken inside [start, end): the first matching word, or null. */
export function spokenAt(phrase, words, start, end) {
  const want = compareTokens(phrase || '').filter((w) => w.length > 2);
  if (!want.length) return null;
  const hit = words.find((w) => w.start >= start && w.start < end && compareTokens(w.w).some((t) => want.includes(t)));
  return hit ? hit.start : null;
}

/** Clamp model output into the design system, then attach durations from the voice. A beat may hold several shots; together they tile it exactly. */
export function finaliseScenes(raw, script, timings, fps) {
  const cat = catalog();
  const fallback = heuristicScenes(script, { title: script.beats[0].text }, 'fallback');
  const fixes = [];
  const scenes = [];
  script.beats.forEach((b, i) => {
    let shots = raw.filter((s) => s && s.beat_id === b.id);
    const bad = shots.filter((s) => !cat.templates[s.template]);
    for (const s of bad) fixes.push(`${b.id}: template ${s.template} replaced`);
    shots = shots.filter((s) => !bad.includes(s)).map((s) => ({ ...s, data: sanitize(s.template, s.data || {}, cat, fixes, b.id) }));
    const empty = shots.filter((s) => s.template === 'composition' && !s.data.layers.length);
    if (empty.length) fixes.push(`${b.id}: empty composition dropped`);
    shots = shots.filter((s) => !empty.includes(s));
    if (!shots.length) {
      if (!bad.length && !empty.length) fixes.push(`${b.id}: missing shot replaced`);
      shots = fallback.filter((s) => s.beat_id === b.id).map((s) => ({ ...s, data: sanitize(s.template, s.data, cat, fixes, b.id) }));
    }
    const tb = timings.beats[i];
    // each later shot starts on its word; a cut that can't be placed is dropped, never guessed
    const kept = [{ s: shots[0], start: tb.start }];
    for (const s of shots.slice(1)) {
      const at = spokenAt(s.at, timings.words || [], kept.at(-1).start + MIN_SHOT, tb.end - MIN_SHOT);
      if (at == null) fixes.push(`${b.id}: no room for a cut at "${s.at}"`);
      else kept.push({ s, start: at });
    }
    kept.forEach(({ s, start }, k) => {
      const f0 = Math.round(start * fps), f1 = Math.round((kept[k + 1]?.start ?? tb.end) * fps);
      // A kit is laid out to fill the safe area and animates itself, so it never gets a
      // camera move: zooming or panning would push its labels off the frame.
      const camera = isKit(s.template) ? undefined : cleanCamera(s.camera, cat);
      scenes.push({
        id: `sc${scenes.length + 1}`, beat_id: b.id, start: f0 / fps, duration: (f1 - f0) / fps,
        template: s.template, data: s.data,
        enter: cat.motions.includes(s.enter) ? s.enter : 'slide_up',
        exit: s.exit === 'fade' ? 'fade' : 'none',
        ...(cat.backgrounds.includes(s.bg) && s.bg !== 'plain' ? { bg: s.bg } : {}),
        ...(camera ? { camera } : {}),
        ...(s.uid ? { uid: s.uid } : {}),
      });
    });
  });
  return { scenes, fixes };
}

function sanitize(template, d, cat, fixes, id) {
  if (isKit(template)) return cleanKit(template, d, cat, fixes, id);
  const fig = (f, dflt = 'standing') => {
    if (!f || typeof f !== 'object') return { pose: dflt, expression: 'neutral' };
    let pose = Array.isArray(f.pose) ? f.pose.filter((p) => cat.poses.includes(p)).slice(0, 2) : cat.poses.includes(f.pose) ? f.pose : dflt;
    if (Array.isArray(pose) && pose.length === 0) pose = dflt;
    if (Array.isArray(pose) && pose.length === 1) pose = pose[0];
    return { pose, expression: cat.expressions.includes(f.expression) ? f.expression : 'neutral', flip: !!f.flip, ...(f.label ? { label: String(f.label).slice(0, 30) } : {}) };
  };
  const str = (v, max = 80) => (v == null ? undefined : String(v).slice(0, max));
  switch (template) {
    case 'composition':
      return cleanComposition(d, cat, fixes, id);
    case 'title_card':
      return { title: str(d.title, 70) || ' ', subtitle: str(d.subtitle, 60), figure: d.figure ? fig(d.figure, 'thinking') : null };
    case 'figure_scene':
      return {
        headline: str(d.headline, 50),
        figure: fig(d.figure),
        props: (Array.isArray(d.props) ? d.props : []).filter((p) => p && (cat.props.includes(p.name) || cat.art.includes(p.name) || cleanSrc(p.src))).slice(0, 2).map((p) => ({
          name: p.name, position: cat.prop_positions.includes(p.position) ? p.position : 'right', label: str(p.label, 24), text: str(p.text, 60), src: cleanSrc(p.src),
        })),
      };
    case 'two_figures':
      return { headline: str(d.headline, 50), left: fig(d.left), right: fig(d.right), vs: !!d.vs };
    case 'stat_reveal': {
      const value = Number(String(d.value).replace(/[^0-9.\-]/g, ''));
      if (!Number.isFinite(value)) fixes.push(`${id}: stat value "${d.value}" not numeric`);
      return { value: Number.isFinite(value) ? value : 0, prefix: str(d.prefix, 4) || '', suffix: str(d.suffix, 6) || '', decimals: Number.isInteger(d.decimals) ? d.decimals : undefined, label: str(d.label, 60) || '', figure: d.figure ? fig(d.figure, 'surprised') : undefined };
    }
    case 'list_reveal':
      return { headline: str(d.headline, 40) || '', items: (Array.isArray(d.items) ? d.items : []).slice(0, 4).map((x) => str(x, 40)), figure: d.figure === null ? null : d.figure ? fig(d.figure, 'pointing') : undefined };
    case 'speech_bubble':
      return { text: str(d.text, 80) || '', figure: fig(d.figure, 'pointing') };
    case 'big_text': {
      // too long to show: cut at the last whole word and mark it, rather than stop mid-word
      const full = String(d.text ?? '');
      const text = full.length <= 90 ? full : `${full.slice(0, 88).replace(/\s+\S*$/, '')}…`;
      return { text, emphasis: str(d.emphasis, 20) };
    }
    case 'end_card':
      return { line: str(d.line, 60) };
    default:
      return d;
  }
}

/** Shots are in beat order, tile each beat exactly, and add up to the audio. */
export function assertInvariants(scenes, timings, fps) {
  const errs = [];
  const cat = catalog();
  const frame = 1 / fps;
  timings.beats.forEach((tb) => {
    const mine = scenes.filter((s) => s.beat_id === tb.id);
    const span = mine.reduce((a, s) => a + s.duration, 0);
    if (!mine.length) errs.push(`${tb.id} has no shot`);
    else if (Math.abs(span - (tb.end - tb.start)) > frame + 1e-6) errs.push(`${tb.id} shots last ${span}, beat lasts ${tb.end - tb.start}`);
  });
  scenes.forEach((s, i) => {
    if (!cat.templates[s.template]) errs.push(`${s.id} template ${s.template} not in visual system`);
    if (s.duration <= 0) errs.push(`${s.id} has no duration`);
    if (i && Math.abs(scenes[i - 1].start + scenes[i - 1].duration - s.start) > 1e-6) errs.push(`${s.id} leaves a gap`);
  });
  const sum = scenes.reduce((a, s) => a + s.duration, 0);
  if (Math.abs(sum - timings.total_sec) > frame + 1e-6) errs.push(`sum(duration) ${sum.toFixed(3)} != total ${timings.total_sec}`);
  return errs;
}
