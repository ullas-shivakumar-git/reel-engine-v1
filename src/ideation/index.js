// Phase A: IDEATION. Fully automatic, about 9 AI calls, ends with one script for you to approve.
//
//   trends (reused if collected today)  ->  idea: 6  ->  idea check  ->  story spine: 3  ->  story: 2
//   ->  round table: director + viewer (in parallel), judge picks 1  ->  script + read sheet
//   ->  spoken check (review notes)  ->  a run folder; you approve the script in Studio
//
// No pictures are planned here: shots are planned in Studio once the voice exists (PLAN.md 1b).
//
// Each finished stage is saved, so a failure (an overloaded AI) resumes where it stopped.
import { config } from '../core/config.js';
import { log } from '../core/log.js';
import { readJson, writeJson, TOPICS_INDEX } from '../core/paths.js';
import { createRun, saveState, loadState, artifact } from '../core/state.js';
import { ai } from '../ai/index.js';
import { listFormats, loadFormat } from '../formats/index.js';
import { getPicks } from '../trends/store.js';
import { runTrends, trendsReady, pickOnly } from '../trends/index.js';
import { ymd } from '../trends/format.js';
import { queuedTopics, recordTopic } from '../signal/topics-index.js';
import { writeReadSheet, writeFactSheet } from './script.js';
import { openIdeation, newIdeation, update, saveDossiers, dossiers, latest } from './db.js';
import * as S from './stages.js';
import { eligibleSlots, chooseSlots, evergreenType } from './recipes.js';
import { saveNotes } from '../review/notes.js';

export const STAGES = ['trends', 'idea', 'storyboard', 'story', 'roundtable', 'script'];
const cfg = () => config().ideation;

/**
 * Run (or resume) today's ideation. Options for tests: callAI({task, system, prompt, start}),
 * trends (skip the Trend Engine), date. Returns { id, job_id, winner, ai_calls }.
 */
export async function runIdeation({ callAI, trends = true, date = ymd(Date.now()), fresh = false, from = null } = {}) {
  const db = openIdeation();
  const last = latest(db);
  if (from && last) redoFrom(db, last, from);
  const id = !fresh && last && last.date === date && (last.status !== 'done' || from) ? last.id : newIdeation(db, date);
  const resumed = id === last?.id;
  const call = async (p) => {
    db.prepare('UPDATE ideations SET ai_calls = ai_calls + 1 WHERE id = ?').run(id);
    return (callAI || ai)(p);
  };
  const done = (stage) => update(db, id, { stage, status: 'running', error: null });
  const at = () => STAGES.indexOf(db.prepare('SELECT stage FROM ideations WHERE id = ?').get(id).stage);
  const c = cfg();
  if (resumed) log.info(`ideation ${id}: resuming after "${STAGES[at()] || 'start'}"`);
  try {
    // trends: collected once a day, reused by every later ideation that day
    if (at() < 0) {
      if (trends && !trendsReady(date) && (await pickOnly(date)) == null) await runTrends({ date });
      done('trends');
    }
    const formats = listFormats().slice(0, c.max_formats);
    const made = readJson(TOPICS_INDEX, []);
    const published = made.map((p) => p.title || p.slug || '');
    // a trend a recent video already rode is not used again for a while
    const usedKeys = new Set(made.filter((p) => Date.now() - Date.parse(p.date) < config().trends.reuse_trend_days * 864e5).flatMap((p) => p.keys || []));
    const trendList = getPicks({ date, limit: c.max_trends }).filter((t) => !usedKeys.has(t.key))
      .map((t) => ({ key: t.key, name: t.name, kind: t.kind, subkind: t.subkind, description: t.description, why: t.why, angles: t.angles, rank: t.rank, score: t.score }));
    const evergreen = queuedTopics(config().trends.dedup_days).slice(0, c.max_evergreen)
      .map((q, i) => ({ ...evergreenType(q.title), rank: i + 1 }))
      .filter((e) => S.novelty(e.title, published) >= 0.4);

    // 1. idea: code picks the recipe slots, the AI writes one idea per slot
    if (at() < 1) {
      const slots = chooseSlots(eligibleSlots({ formats, trends: trendList, evergreen }), { n: c.slots, evergreenMin: c.evergreen_min });
      if (!slots.length) throw new Error('No recipe fits today\'s trends or data/topics.txt.');
      log.info(`ideation: ${slots.length} recipe slots from ${trendList.length} trends and ${evergreen.length} evergreen topics`);
      log.debug(`slots: ${slots.map((s) => `${s.id} ${s.recipe.id} ${s.seeds.map((x) => x.name || x.title).join(' + ')}`).join(' | ')}`);
      const res = await call({ task: 'idea', system: S.IDEA_SYSTEM, prompt: S.ideaPrompt({ formats, slots }), temperature: 0.9 });
      const list = S.shapeIdeas(res, { slots, published }); // every slot is kept, with why it dropped out
      if (!list.some((d) => d.status === 'idea')) throw new Error('No usable idea came back.');
      list.filter((d) => d.status === 'idea').slice(c.ideas).forEach((d) => { d.status = 'out'; d.out_reason = `ranked below the top ${c.ideas}`; });
      // idea check: kill weak ideas before any writing (never all of them). Not fatal.
      const fresh = list.filter((d) => d.status === 'idea');
      try {
        const res = await call({ task: 'idea_check', system: S.IDEA_CHECK_SYSTEM, prompt: S.ideaCheckPrompt(fresh), start: 1 });
        S.applyIdeaCheck(res, fresh, c.stories); // keep at least as many as the round table compares
        const out = fresh.filter((d) => d.status === 'out').length;
        if (out) log.info(`ideation: idea check dropped ${out} idea(s)`);
      } catch (e) {
        log.warn(`ideation: idea check skipped (${e.message.split('\n')[0]})`);
      }
      saveDossiers(db, id, list);
      done('idea');
      log.info(`ideation: ${list.filter((d) => d.status === 'idea').length} ideas`);
    }

    // 2. storyboard: the top ideas
    if (at() < 2) {
      const top = dossiers(db, id).filter((d) => d.status === 'idea').slice(0, c.storyboards);
      const res = await call({ task: 'storyboard', system: S.STORYBOARD_SYSTEM, prompt: S.storyboardPrompt(top, formats), temperature: 0.8 });
      const got = new Map((Array.isArray(res?.storyboards) ? res.storyboards : []).map((x) => [String(x?.id), x]));
      for (const d of top) {
        const r = S.shapeStoryboard(got.get(d.id), d, loadFormat(d.data.format));
        d.data.storyboard = r.storyboard;
        d.status = r.problem ? 'out' : 'storyboard';
        d.out_reason = r.problem ? `storyboard: ${r.problem}` : null;
      }
      saveDossiers(db, id, top);
      if (!top.some((d) => d.status === 'storyboard')) throw new Error('No storyboard passed the checks.');
      done('storyboard');
      log.info(`ideation: ${top.filter((d) => d.status === 'storyboard').length} storyboards`);
    }

    // 3. story: the top storyboards
    if (at() < 3) {
      const top = dossiers(db, id).filter((d) => d.status === 'storyboard').slice(0, c.stories);
      const res = await call({ task: 'story', system: S.STORY_SYSTEM, prompt: S.storyPrompt(top, formats), temperature: 0.8 });
      const stories = Array.isArray(res?.stories) ? res.stories : [];
      const got = new Map(stories.map((x) => [String(x?.id), x]));
      for (const [i, d] of top.entries()) {
        const r = S.shapeStory(got.get(d.id) || stories[i], d); // by id, else by order
        d.data.story = r.story;
        d.status = r.problem ? 'out' : 'story';
        d.out_reason = r.problem ? `story: ${r.problem}` : null;
      }
      saveDossiers(db, id, top);
      if (!top.some((d) => d.status === 'story')) throw new Error('No story came back complete.');
      done('story');
      log.info(`ideation: ${top.filter((d) => d.status === 'story').length} stories`);
    }

    // 4. round table: director and viewer at the same time (different models), then the judge
    if (at() < 4) {
      const two = dossiers(db, id).filter((d) => d.status === 'story');
      const text = S.tableText(two);
      log.info('ideation: round table (director, viewer, judge)');
      const [director, viewer] = await Promise.all([
        call({ task: 'director', system: S.DIRECTOR.system, prompt: S.DIRECTOR.prompt(text), start: 0 }),
        call({ task: 'viewer', system: S.VIEWER.system, prompt: S.VIEWER.prompt(text), start: 1 }),
      ]);
      const verdict = S.shapeVerdict(await call({ task: 'judge', system: S.JUDGE.system, prompt: S.JUDGE.prompt(text, director, viewer), start: 2 }), two.map((d) => d.id));
      for (const d of two) {
        d.data.review = { director: S.notesFor(director, d.id, two.length), viewer: S.notesFor(viewer, d.id, two.length), score: verdict.scores.find((s) => s.id === d.id) || null, fixes: d.id === verdict.winner ? verdict.fixes : [] };
        d.status = d.id === verdict.winner ? 'winner' : 'out';
        d.out_reason = d.id === verdict.winner ? null : 'lost the round table';
      }
      saveDossiers(db, id, two);
      done('roundtable');
      const w = two.find((d) => d.status === 'winner');
      log.info(`ideation: winner "${w.data.idea.title}" (${w.data.review.score?.overall ?? '?'}/10)`);
    }

    // 5. script for the winner, then the run folder
    const w = dossiers(db, id).find((d) => d.status === 'winner');
    const format = loadFormat(w.data.format);
    let shaped = S.shapeScript(await call({ task: 'script', system: S.SCRIPT_SYSTEM, prompt: S.scriptPrompt(w, format) }), w);
    if (shaped.errors) log.info(`ideation: script broke the rules (${shaped.errors.slice(0, 120)}); one retry`);
    if (shaped.errors) shaped = S.shapeScript(await call({ task: 'script', system: S.SCRIPT_SYSTEM, prompt: S.scriptPrompt(w, format, shaped.errors) }), w); // one retry
    if (shaped.errors) throw new Error(`The script broke the contract twice: ${shaped.errors}`);
    w.data.script = shaped.script;
    saveDossiers(db, id, [w]);

    const job = makeRun(id, w);

    // 6. spoken check (gate R2): code checks plus one AI listen, as review notes in the run.
    // You see them in Studio before approving the script. Not fatal.
    const run = loadState(job);
    let spoken = S.spokenCodeChecks(w.data.script, w.data.storyboard);
    try {
      spoken = [...spoken, ...S.shapeSpoken(await call({ task: 'spoken', system: S.SPOKEN_SYSTEM, prompt: S.spokenPrompt(w.data.script), start: 1 }), w.data.script)];
    } catch (e) {
      log.warn(`ideation: spoken check by AI skipped (${e.message.split('\n')[0]})`);
    }
    saveNotes(run, ['code:breath', 'code:numbers', 'code:budget', 'ai:spoken'], spoken);
    if (spoken.length) log.info(`ideation: spoken check left ${spoken.length} note(s) for Studio`);
    update(db, id, { stage: 'script', status: 'done', job_id: job });
    const calls = db.prepare('SELECT ai_calls FROM ideations WHERE id = ?').get(id).ai_calls;
    return { id, job_id: job, winner: w.data.idea.title, format: w.data.format, ai_calls: calls };
  } catch (e) {
    update(db, id, { status: 'failed', error: String(e.message).slice(0, 500) });
    throw e;
  } finally {
    db.close();
  }
}

/** The run folder for the winning dossier: everything Generation and you need. */
function makeRun(ideationId, d) {
  const s = createRun({ ideation: ideationId, format: d.data.format });
  const concept = {
    topic_slug: d.data.idea.slug, title: d.data.idea.title, angle: d.data.idea.angle, logline: d.data.idea.logline, format: d.data.format,
    payoff: d.data.storyboard.payoff, key_facts: d.data.storyboard.key_facts, characters: d.data.storyboard.characters, sources: d.data.sources,
  };
  const script = { beats: d.data.script.beats, metadata: d.data.script.metadata, word_count: d.data.script.word_count, hook_variants: [], hook_selected: 0, read_sheet: 'script.txt' };
  writeJson(artifact(s, 'concept.json'), concept);
  writeJson(artifact(s, 'script.json'), script);
  writeJson(artifact(s, 'dossier.json'), { ideation: ideationId, ...d.data });
  writeFactSheet(artifact(s, 'facts.md'), concept);
  writeReadSheet(artifact(s, 'script.txt'), s, concept, script);
  recordTopic(concept.topic_slug, s.job_id, concept.title, d.data.sources.map((x) => x.key).filter(Boolean)); // never made twice
  s.completed = ['ideation'];
  s.outputs.ideation = { id: ideationId, title: concept.title, format: concept.format };
  s.phase = 'awaiting_audio';
  s.exit = 'awaiting_audio';
  s.awaiting_since = new Date().toISOString();
  saveState(s);
  return s.job_id;
}

/** Today's ideation at a glance: each dossier, how far it got, and why it stopped. */
export function ideationStatus() {
  const db = openIdeation();
  try {
    const f = latest(db);
    return f ? { ...f, dossiers: dossiers(db, f.id).map((d) => ({ id: d.id, status: d.status, format: d.data.format, title: d.data.idea?.title, why_out: d.out_reason, score: d.data.review?.score?.overall ?? null })) } : null;
  } finally {
    db.close();
  }
}

/**
 * Redo the latest ideation from a stage (e.g. "storyboard"): the ideas stay, everything after is
 * cleared and made again. A run already made from it is set aside (exit "replaced"), not deleted.
 */
function redoFrom(db, f, from) {
  const order = ['idea', 'storyboard', 'story', 'roundtable', 'script'];
  const k = order.indexOf(from);
  if (k < 1) throw new Error(`--from must be one of: ${order.slice(1).join(', ')}`);
  const layers = { storyboard: ['storyboard', 'story', 'review', 'script'], story: ['story', 'review', 'script'], roundtable: ['review', 'script'], script: ['script'] }[from];
  const back = { storyboard: 'idea', story: 'storyboard', roundtable: 'story', script: 'winner' }[from];
  const later = new Set(order.slice(k));
  const list = dossiers(db, f.id).map((d) => {
    const reached = d.status === 'winner' || (d.status !== 'idea' && d.status !== 'out' && later.has(d.status)) || (d.status === 'out' && /^(storyboard|story):|round table/.test(d.out_reason || '') && layers.some((l) => d.data[l] || l === 'storyboard'));
    if (!reached) return null;
    for (const l of layers) delete d.data[l];
    return { ...d, status: from === 'script' ? 'winner' : back, out_reason: null };
  }).filter(Boolean);
  saveDossiers(db, f.id, list);
  update(db, f.id, { stage: order[k - 1] === 'idea' ? 'idea' : order[k - 1], status: 'running', job_id: null });
  if (f.job_id) {
    try {
      const s = loadState(f.job_id);
      s.exit = 'replaced';
      saveState(s);
      writeJson(TOPICS_INDEX, readJson(TOPICS_INDEX, []).filter((p) => p.job_id !== f.job_id));
    } catch {}
  }
  log.info(`ideation ${f.id}: redoing from "${from}"`);
}
