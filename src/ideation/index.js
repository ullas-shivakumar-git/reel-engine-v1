// Phase A: IDEATION. Fully automatic, about 8 AI calls, ends with one script to record.
//
//   trends (reused if collected today)  ->  idea: 8  ->  storyboard: 4  ->  story: 2
//   ->  round table: director + viewer (in parallel), judge picks 1  ->  script + read sheet
//   ->  a run folder waiting for your recording (Phase B: Generation starts when vo.wav arrives)
//
// Each finished stage is saved, so a failure (an overloaded AI) resumes where it stopped.
import { config } from '../core/config.js';
import { log } from '../core/log.js';
import { readJson, writeJson, TOPICS_INDEX } from '../core/paths.js';
import { createRun, saveState, artifact } from '../core/state.js';
import { ai } from '../ai/index.js';
import { listFormats, loadFormat } from '../formats/index.js';
import { getPicks } from '../trends/store.js';
import { runTrends, trendsReady } from '../trends/index.js';
import { ymd } from '../trends/format.js';
import { queuedTopics, recordTopic } from '../signal/topics-index.js';
import { writeReadSheet, writeFactSheet } from './script.js';
import { openIdeation, newIdeation, update, saveDossiers, dossiers, latest } from './db.js';
import * as S from './stages.js';

export const STAGES = ['trends', 'idea', 'storyboard', 'story', 'roundtable', 'script'];
const cfg = () => config().ideation;

/**
 * Run (or resume) today's ideation. Options for tests: callAI({task, system, prompt, start}),
 * trends (skip the Trend Engine), date. Returns { id, job_id, winner, ai_calls }.
 */
export async function runIdeation({ callAI, trends = true, date = ymd(Date.now()) } = {}) {
  const db = openIdeation();
  const last = latest(db);
  const id = last && last.date === date && last.status !== 'done' ? last.id : newIdeation(db, date);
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
      if (trends && !trendsReady(date)) await runTrends({ date });
      done('trends');
    }
    const formats = listFormats().slice(0, c.max_formats);
    const trendList = getPicks({ date, limit: c.max_trends }).map((t, i) => ({ id: `t${i + 1}`, key: t.key, name: t.name, kind: t.subkind || t.kind, why: t.why, angles: t.angles }));
    const published = readJson(TOPICS_INDEX, []).map((p) => p.title || p.slug || '');
    const evergreen = queuedTopics(config().trends.dedup_days).slice(0, c.max_evergreen).map((q, i) => ({ id: `e${i + 1}`, title: q.title }));

    // 1. idea
    if (at() < 1) {
      if (!trendList.length && !evergreen.length) throw new Error('Nothing to make ideas from: no trends picked today and data/topics.txt is empty.');
      log.info(`ideation: ideas from ${formats.length} formats, ${trendList.length} trends, ${evergreen.length} evergreen topics`);
      const res = await call({ task: 'idea', system: S.IDEA_SYSTEM, prompt: S.ideaPrompt({ formats, trends: trendList, evergreen, n: c.ideas }), temperature: 0.9 });
      const list = S.shapeIdeas(res, { formats, trends: trendList, evergreen, published });
      if (!list.some((d) => d.status === 'idea')) throw new Error('No usable idea came back.');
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
      const got = new Map((Array.isArray(res?.stories) ? res.stories : []).map((x) => [String(x?.id), x]));
      for (const d of top) {
        const r = S.shapeStory(got.get(d.id), d);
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
        d.data.review = { director: S.notesFor(director, d.id), viewer: S.notesFor(viewer, d.id), score: verdict.scores.find((s) => s.id === d.id) || null, fixes: d.id === verdict.winner ? verdict.fixes : [] };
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
    if (shaped.errors) shaped = S.shapeScript(await call({ task: 'script', system: S.SCRIPT_SYSTEM, prompt: S.scriptPrompt(w, format, shaped.errors) }), w); // one retry
    if (shaped.errors) throw new Error(`The script broke the contract twice: ${shaped.errors}`);
    w.data.script = shaped.script;
    saveDossiers(db, id, [w]);
    const job = makeRun(id, w);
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
  recordTopic(concept.topic_slug, s.job_id, concept.title); // never made twice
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
