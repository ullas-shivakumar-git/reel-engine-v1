#!/usr/bin/env node
// ace — AnythingClub Engine CLI.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './core/config.js';
import { runDir, writeJson, readJson, RUNS_DIR } from './core/paths.js';
import { createRun, loadState, saveState, listRuns, resolveJob, artifact } from './core/state.js';
import { log } from './core/log.js';
import { runGeneration, retryPublish, isStale } from './orchestrator.js';
import { findRecording, findRetakes } from './voice/process.js';
import { aiVoiceOn } from './voice/tts.js';
import { measureAll, buildRecord } from './publish/measure.js';
import { writeRecord } from './signal/performance.js';
import { doctor } from './doctor.js';

const argv = process.argv.slice(2);
const cmd = argv[0];
const flags = {};
const pos = [];
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const [k, v] = a.slice(2).split('=');
    flags[k] = v ?? (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true);
  } else pos.push(a);
}

const HELP = `AnythingClub Engine v1

  Phase A: IDEATION (automatic, about 8 AI calls)
  ace ideate                     trends -> 8 ideas -> 4 storyboards -> 2 stories -> round table -> 1 script
  ace ideate status              how far today's ideation got, and why ideas dropped out
      --new                      start a fresh ideation instead of resuming a failed one
      --from storyboard|story|roundtable|script   redo the latest ideation from that stage (ideas kept)
  ace trends [--list] [--no-ai]  collect today's trends (IN + US) and let AI pick 20 (--list: just show them)

  you: read script.txt and save vo.wav in the run folder

  Phase B: GENERATION (automatic, 1 AI call)
  ace watch                      waits for vo.wav and runs Generation by itself
  ace generate [job]             narration -> animation -> render -> music (empty) -> censor (empty) -> outbox
  ace rerender [job]             render again (--from animation|render|director)

  Tools
  ace doctor                     check tools, keys and folders
  ace ai | ace ai test | ace ai models   recent AI calls / try the pool / models each key can use
  ace status [job]               list runs, or show one
  ace studio                     preview and adjust shots in your browser (--port 4870)
  ace publish [job]              retry copying to the outbox / uploading
  ace measure | ace record <job> views=1200 avg_view_pct=71 --window 24h
  ace preview                    render the visual-system gallery
  ace demo                       end-to-end Generation self-test with a synthetic voice (Windows)

job = full id, a unique prefix, or "latest" (default).`;

function printRun(s, detail = false) {
  const age = ((Date.now() - Date.parse(s.created_at)) / 3600e3).toFixed(1);
  const title = s.outputs?.idea?.title || '';
  const stale = isStale(s) ? ' STALE' : '';
  console.log(`${s.job_id.slice(0, 8)}  ${(s.exit || s.phase || '').padEnd(20)}${stale} last=${(s.stage || '-').padEnd(10)} ${age}h  ${title}`);
  if (!detail) return;
  console.log(`  dir: ${runDir(s.job_id)}`);
  if (s.blocked) console.log(`  waiting: ${s.blocked.reason}`);
  if (s.exit === 'awaiting_audio' && !s.blocked) console.log(`  next: read script.txt, save vo.wav into the run folder`);
  console.log(`  llm calls: ${s.llm_calls_used}/${s.max_llm_calls}   visual system: ${s.system_version}`);
  for (const [k, v] of Object.entries(s.outputs || {})) console.log(`  ${k.padEnd(11)} ${JSON.stringify(v).slice(0, 160)}  (${s.timings_sec?.[k] ?? '-'}s)`);
  if (s.errors?.length) console.log(`  last error: [${s.errors.at(-1).stage}] ${s.errors.at(-1).message.slice(0, 300)}`);
}

function done(s) {
  if (s.exit === 'awaiting_audio' && aiVoiceOn()) {
    console.log(`\nIdeation complete. Job ${s.job_id.slice(0, 8)} is ready.`);
    console.log(`  Check:  ${artifact(s, 'facts.md')}`);
    console.log(`  Build:  ace resume ${s.job_id.slice(0, 8)}   (the AI voice reads the script; or open \`ace studio\` first)`);
    console.log(`  Own voice instead: save ${path.join(runDir(s.job_id), 'vo.wav')} before building.`);
  } else if (s.exit === 'awaiting_audio') {
    console.log(`\nIdeation complete. Job ${s.job_id.slice(0, 8)} is waiting for your voice.`);
    console.log(`  Read:   ${artifact(s, 'script.txt')}`);
    console.log(`  Check:  ${artifact(s, 'facts.md')}`);
    console.log(`  Save:   ${path.join(runDir(s.job_id), 'vo.wav')}`);
    console.log(`  Then:   ace resume ${s.job_id.slice(0, 8)}   (or leave \`ace watch\` running)`);
  } else printRun(s, true);
}

async function cmdGenerate(id) {
  const jobId = resolveJob(id);
  let s = loadState(jobId);
  if (!s.completed.includes('ideation')) return printRun(s, true); // not made by Ideation
  if (s.exit === 'built_not_published') return printRun(await retryPublish(jobId), true);
  const dir = runDir(jobId);
  // no recording: with the AI voice on, the AI speaks the script; otherwise wait for vo.wav
  if (!findRecording(dir) && !aiVoiceOn()) return done(s);
  const retakes = findRetakes(dir);
  let from = flags.from;
  if (!from && retakes.length) from = 'voice';
  if (!from && s.exit === 'shipped') {
    const rec = findRecording(dir);
    if (rec && fs.statSync(rec).mtimeMs > Date.parse(s.shipped_at || 0)) from = 'voice';
    else return printRun(s, true);
  }
  if (!from && s.blocked?.stage) from = s.blocked.stage === 'align' || s.blocked.stage === 'director' ? 'voice' : s.blocked.stage;
  s = await runGeneration(jobId, { from });
  finishB(s);
}

function finishB(s) {
  printRun(s, true);
  if (s.exit === 'shipped') {
    console.log(`\nShipped. ${s.outputs.publish?.url || s.outputs.publish?.outbox}`);
    const rt = s.outputs.director?.retake_suggested || [];
    if (rt.length) console.log(`Voice Director suggests retakes for ${rt.join(', ')} (see coach.md). Optional.`);
  }
}

async function cmdWatch() {
  const interval = Number(flags.interval || 5) * 1000;
  const attempts = {};
  const seen = {};
  log.info(`watching ${RUNS_DIR} for recordings (Ctrl+C to stop)`);
  for (;;) {
    for (const s of listRuns()) {
      const dir = runDir(s.job_id);
      if (s.exit === 'awaiting_audio' && isStale(s) && !s.stale) {
        s.stale = true;
        saveState(s);
        log.warn(`${s.job_id.slice(0, 8)} has waited > ${config().run.stale_after_hours}h; script marked stale (topic may have aged)`);
      }
      const rec = findRecording(dir);
      const wantsB = (s.exit === 'awaiting_audio' || (s.exit === 'failed' && s.phase === 'generation')) && rec;
      const retakes = s.exit !== null && findRetakes(dir).length > 0;
      if (!wantsB && !retakes) continue;
      // wait until the file stops growing
      const files = [rec, ...findRetakes(dir).map((r) => r.file)].filter(Boolean);
      const sig = files.map((f) => `${f}:${fs.statSync(f).size}:${fs.statSync(f).mtimeMs}`).join('|');
      if (seen[s.job_id] !== sig) {
        seen[s.job_id] = sig;
        continue;
      }
      if (s.blocked && !retakes && s.blocked.sig === sig) continue; // same files already judged
      attempts[s.job_id] = (attempts[s.job_id] || 0) + 1;
      if (s.exit === 'failed' && attempts[s.job_id] > 2) continue; // retry once
      log.info(`recording found for ${s.job_id.slice(0, 8)}; starting Generation`);
      try {
        const from = retakes || s.blocked ? 'voice' : undefined;
        const out = await runGeneration(s.job_id, { from });
        if (out.blocked) {
          out.blocked.sig = sig;
          saveState(out);
        }
        finishB(out);
      } catch (e) {
        log.error(`Generation failed for ${s.job_id.slice(0, 8)}: ${e.message.split('\n')[0]}`);
      }
    }
    await new Promise((r) => setTimeout(r, interval));
  }
}

async function cmdRecord() {
  const s = loadState(resolveJob(pos[0]));
  const kv = Object.fromEntries(pos.slice(1).map((p) => p.split('=')).map(([k, v]) => [k, Number(v)]));
  const rec = buildRecord(s, flags.window || '24h', kv);
  rec.post_id = rec.post_id || `local-${s.job_id.slice(0, 8)}`;
  writeRecord(rec);
  console.log('recorded', JSON.stringify(rec.outcome));
}

async function cmdAi() {
  const A = await import('./ai/index.js');
  if (pos[0] === 'models') return console.log(JSON.stringify(await A.listModels(), null, 1));
  if (pos[0] === 'test') {
    console.log(`Pool (in order): ${A.pool().map((x) => `${x.provider}/${x.model}`).join(', ') || 'empty: add a key to .env'}`);
    const r = await A.ai({ task: 'test', system: 'Reply with JSON only.', prompt: 'Return {"ok": true}' });
    return console.log('Answer:', JSON.stringify(r), '(which model answered: ace ai)');
  }
  for (const c of A.recentCalls(Number(flags.limit) || 20).reverse()) {
    console.log(`${c.at.slice(5, 19).replace('T', ' ')}  ${c.ok ? 'ok  ' : 'FAIL'} ${String(c.ms).padStart(6)}ms  ${(c.task || '').padEnd(12)} ${c.provider}/${c.model}${c.error ? `  ${c.error.slice(0, 80)}` : ''}`);
  }
}

async function cmdTrends() {
  const { runTrends } = await import('./trends/index.js');
  const { getPicks } = await import('./trends/store.js');
  if (!flags.list) {
    const r = await runTrends(flags['no-ai'] ? { callAI: null } : {});
    console.log(`
Trends ${r.date}: ${r.counts.trends} scored, ${r.counts.picked} picked. Saved: ${r.file}`);
  }
  for (const t of getPicks()) console.log(`${String(t.rank).padStart(3)}. ${t.name}  (${t.subkind || t.kind}, ${t.status})
       ${t.why}`);
}

async function cmdIdeate() {
  const { runIdeation, ideationStatus } = await import('./ideation/index.js');
  if (pos[0] === 'status') {
    const st = ideationStatus();
    if (!st) return console.log('No ideation yet. Run: ace ideate');
    console.log(`Ideation ${st.id}: ${st.status} after "${st.stage}" (${st.ai_calls} AI calls)${st.error ? `
  error: ${st.error}` : ''}`);
    for (const d of st.dossiers) console.log(`  ${d.id} ${d.status.padEnd(10)} ${(d.format || '').padEnd(12)} ${d.title || ''}${d.score != null ? `  ${d.score}/10` : ''}${d.why_out ? `
        ${d.why_out}` : ''}`);
    return;
  }
  const r = await runIdeation({ fresh: Boolean(flags.new), from: flags.from || null });
  const s = loadState(r.job_id);
  console.log(`
Ideation done: "${r.winner}" (${r.format}), ${r.ai_calls} AI calls.`);
  done(s);
}

async function main() {
  config();
  switch (cmd) {
    case 'doctor': return doctor();
    case 'ideate': return cmdIdeate();
    case 'generate': case 'resume': return cmdGenerate(pos[0]);
    case 'watch': return cmdWatch();
    case 'studio': return (await import('./studio/server.js')).startStudio(Number(flags.port) || 4870);
    case 'rerender': {
      const id = resolveJob(pos[0]);
      return finishB(await runGeneration(id, { from: flags.from || 'animation' }));
    }
    case 'publish': return printRun(await retryPublish(resolveJob(pos[0])), true);
    case 'status': {
      if (pos[0]) return printRun(loadState(resolveJob(pos[0])), true);
      const runs = listRuns();
      if (!runs.length) return console.log('No runs yet. Try: ace new');
      return runs.forEach((r) => printRun(r));
    }
    case 'ai': return cmdAi();
    case 'trends': return cmdTrends();
    case 'measure': return measureAll();
    case 'record': return cmdRecord();
    case 'preview': return (await import('./preview.js')).preview();
    case 'demo': return (await import('./demo.js')).demo(flags);
    default:
      console.log(HELP);
  }
}

main().catch((e) => {
  log.error(process.env.ACE_DEBUG === '1' ? e.stack || e.message : `${e.message}  (details: ACE_DEBUG=1)`);
  process.exit(1);
});
