// Studio: a local web page for directing shots. Listens on this computer only.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { config } from '../core/config.js';
import { VISUAL_DIR, ROOT, runDir, readJson, writeJson, ensureDir } from '../core/paths.js';
import { listRuns, loadState, saveState, artifact } from '../core/state.js';
import { makePilot } from './pilot.js';
import { runReview } from '../review/index.js';
import { loadReview, setStatus } from '../review/notes.js';
import { rateBeat } from '../review/describer.js';
import { kits } from '../generation/kits.js';
import { ensureLibrary } from '../sound/library.js';
import { pageHtml } from '../generation/render.js';
import { catalog } from '../generation/catalog.js';
import { validateScript, writeReadSheet } from '../ideation/script.js';
import { findRecording } from '../voice/process.js';
import { aiVoiceOn } from '../voice/tts.js';
import { llmAvailable, QuotaExceeded } from '../llm/index.js';
import { runGeneration } from '../orchestrator.js';
import { log } from '../core/log.js';
import * as B from './board.js';

const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.wav': 'audio/wav', '.mp4': 'video/mp4' };
const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
const pending = new Map(); // job -> { uid, ideas }
const jobs = new Map(); // run id -> { kind, running, message, at }: the long tasks (voice, plan, pilot, build, review)

/**
 * Start a long task in the background; the page (or an agent) polls GET /api/<id> for `job`.
 * One task at a time on this computer: renders and the voice model would fight for memory, and
 * the run log is shared. fn(say) returns the final message; say(msg) updates progress.
 */
function startJob(id, kind, message, fn) {
  const busy = [...jobs].find(([, j]) => j.running);
  need(!busy, busy && busy[0] === id ? `Already busy: ${busy[1].kind}. Wait for it to finish.` : 'Another video is busy. Wait for it to finish.');
  const job = { kind, running: true, message, at: new Date().toISOString() };
  jobs.set(id, job);
  fn((msg) => { job.message = msg; }).then(
    (msg) => jobs.set(id, { kind, running: false, ok: true, message: msg, at: new Date().toISOString() }),
    (e) => jobs.set(id, { kind, running: false, ok: false, message: `Failed: ${String(e.message).split('\n')[0].replace(/^Stopped: /, 'Stopped: ')}`, at: new Date().toISOString() }),
  );
}

/** Where this video is in the order: script → voice → shots → pilot → build → review (PLAN.md 1b). */
function flow(s, board) {
  const has = (f) => fs.existsSync(artifact(s, f));
  const recorded = Boolean(findRecording(runDir(s.job_id)));
  const steps = {
    script: Boolean(s.script_approved_at) || recorded,
    voice: has('timings.json') && s.completed.includes('director'),
    shots: has('timings.json') && board.planned !== false,
    pilot: Boolean(s.pilot_approved_at) && has('pilot.mp4'),
    build: has('final.mp4') && s.exit === 'shipped',
    review: has('review.json') && Boolean(loadReview(s).runs?.['code:cue']),
  };
  const order = ['script', 'voice', 'shots', 'pilot', 'build', 'review'];
  return { ...steps, next: order.find((k) => !steps[k]) || 'done', pilot_made: has('pilot.mp4'), recorded, ai_voice: !recorded && aiVoiceOn() };
}

class Bad extends Error {}
const need = (ok, msg) => {
  if (!ok) throw new Bad(msg);
};

function sendFile(req, res, base, rel) {
  const full = path.resolve(base, rel);
  const type = TYPES[path.extname(full).toLowerCase()];
  if (!full.startsWith(path.resolve(base) + path.sep) || !type || !fs.existsSync(full)) return res.writeHead(404).end();
  const size = fs.statSync(full).size;
  const head = { 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' };
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (m && Number(m[1]) < size) {
    const a = Number(m[1]), b = Math.min(size - 1, m[2] ? Number(m[2]) : size - 1);
    res.writeHead(206, { ...head, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 });
    return fs.createReadStream(full, { start: a, end: b }).pipe(res);
  }
  res.writeHead(200, { ...head, 'content-length': size });
  fs.createReadStream(full).pipe(res);
}

const body = (req, max) =>
  new Promise((ok, no) => {
    const parts = [];
    let n = 0;
    req.on('data', (d) => {
      n += d.length;
      if (n > max) no(new Bad('That file is too large (8 MB limit).'));
      else parts.push(d);
    });
    req.on('end', () => {
      try {
        ok(JSON.parse(Buffer.concat(parts).toString() || '{}'));
      } catch {
        no(new Bad('bad request'));
      }
    });
    req.on('error', no);
  });

function getState(id) {
  need(ID.test(id) && fs.existsSync(path.join(runDir(id), 'script.json')), 'No such run, or its script is not ready yet.');
  return loadState(id);
}

function view(id) {
  const s = getState(id);
  const board = B.loadBoard(s);
  const c = B.compile(s, board);
  const p = pending.get(id);
  const assets = path.join(runDir(id), 'assets');
  return {
    id, v: board.v, title: readJson(artifact(s, 'concept.json')).title, draft: c.timings.draft, total: c.timings.total_sec,
    beats: c.script.beats.map((b, i) => ({ id: b.id, text: b.text, start: c.timings.beats[i].start, end: c.timings.beats[i].end })),
    words: c.timings.words, shots: board.shots, scenes: c.scenes, fixes: c.fixes, canUndo: board.history.length > 0,
    ideas: p ? { uid: p.uid, list: p.ideas.map(({ title, why }) => ({ title, why })) } : null,
    ai: llmAvailable(), calls: s.studio_calls_used || 0, maxCalls: config().llm.max_studio_calls,
    audio: fs.existsSync(artifact(s, 'vo_final.wav')), recorded: Boolean(findRecording(runDir(id))), dir: runDir(id),
    job: jobs.get(id) || null, build: jobs.get(id) || null,
    assets: fs.existsSync(assets) ? fs.readdirSync(assets) : [],
    flow: flow(s, board), planned: board.planned !== false,
    // step 1: the whole script, with the storyboard's picture idea per line
    script: { approved_at: s.script_approved_at || null, beats: c.script.beats.map((b) => ({ id: b.id, role: b.role, text: b.text, visual: b.visual || '', drawable: b.drawable !== false })), facts: readJson(artifact(s, 'concept.json')).key_facts || [] },
    review: loadReview(s),
    describer: readJson(artifact(s, 'describer.json'), null),
    sound: readJson(artifact(s, 'sound.json'), null),
    media: { pilot: fs.existsSync(artifact(s, 'pilot.mp4')), final: fs.existsSync(artifact(s, 'final.mp4')) },
  };
}

async function act(id, action, d) {
  const s = getState(id);
  s.max_studio_calls = config().llm.max_studio_calls;
  const board = B.loadBoard(s);
  const shot = board.shots.find((x) => x.uid === d.uid);
  const wantShot = () => need(shot, 'That shot no longer exists. Reload the page.');
  const open = () => {
    wantShot();
    need(shot.status !== 'approved', 'This shot is approved. Unlock it first.');
  };
  const put = (next) => {
    need(catalog().templates[next.template], 'Unknown picture type.');
    B.change(s, board, () => Object.assign(shot, { template: next.template, data: next.data || {}, enter: next.enter, exit: next.exit, bg: next.bg, camera: next.camera }));
  };
  // an AI reply takes seconds; never overwrite edits made meanwhile
  const fresh = () => need(B.loadBoard(s).v === board.v, 'The board changed while the AI was working, so nothing was overwritten. Try again.');

  switch (action) {
    case 'update':
      open();
      put(d.shot || {});
      return {};
    case 'approve':
      wantShot();
      B.change(s, board, () => (shot.status = d.on ? 'approved' : 'draft'));
      return {};
    case 'split': {
      open();
      need(typeof d.at === 'string' && d.at && d.at.length < 40, 'Choose a word to cut on.');
      const trial = JSON.parse(JSON.stringify(board));
      const made = B.split(trial, shot.uid, d.at);
      need(B.compile(s, trial).scenes.some((x) => x.uid === made), 'A cut there would make a shot shorter than one second.');
      B.change(s, board, (b) => (b.shots = trial.shots));
      return { uid: made };
    }
    case 'remove':
      open();
      need(board.shots.filter((x) => x.beat_id === shot.beat_id).length > 1, 'Every line needs at least one shot.');
      B.change(s, board, (b) => {
        const i = b.shots.indexOf(shot);
        if (!shot.at && b.shots[i + 1]?.beat_id === shot.beat_id) delete b.shots[i + 1].at;
        b.shots.splice(i, 1);
      });
      return {};
    case 'undo':
      need(board.history.length, 'Nothing to undo.');
      board.shots = board.history.pop();
      B.saveBoard(s, board);
      return {};
    case 'ideas': {
      open();
      const list = llmAvailable() ? await B.ideas(s, board, shot, d) : B.offlineIdeas(s, shot);
      need(list.length, 'The AI returned no usable ideas. Try again.');
      pending.set(id, { uid: shot.uid, ideas: list });
      return { say: llmAvailable() ? 'Three new ideas.' : 'No AI key yet, so these are simple recipes.' };
    }
    case 'use': {
      open();
      const p = pending.get(id);
      need(p?.uid === shot.uid && p.ideas[d.n], 'Those ideas have expired. Ask again.');
      put(p.ideas[d.n].shot);
      return {};
    }
    case 'feedback': {
      open();
      need(llmAvailable(), 'Typed feedback needs the AI key in .env. You can still edit by hand.');
      need(String(d.text || '').trim(), 'Type what you want changed.');
      const r = await B.feedback(s, board, shot, { text: String(d.text).slice(0, 500), layer: d.layer });
      fresh();
      put(r.shot);
      return { say: r.say };
    }
    case 'finish': {
      need(llmAvailable(), 'This needs the AI key in .env.');
      const made = await B.redraw(s, board);
      fresh();
      let n = 0;
      if (made.length) B.change(s, board, (b) => (n = B.replaceLines(b, readJson(artifact(s, 'script.json')), made)));
      return { say: n ? `Redrew ${n} lines. Approved shots were kept.` : 'Nothing to redraw.' };
    }
    case 'line': {
      // with the AI voice, a changed line is spoken again; the script then needs your approval again
      need(!findRecording(runDir(id)), 'You have already recorded this script, so the words are fixed.');
      const script = readJson(artifact(s, 'script.json'));
      const b = script.beats.find((x) => x.id === d.beat_id);
      need(b, 'No such line.');
      b.text = String(d.text || '').trim();
      const v = validateScript(script.beats);
      need(v.ok, v.errors.join('; '));
      script.word_count = v.word_count;
      writeJson(artifact(s, 'script.json'), script);
      writeReadSheet(artifact(s, 'script.txt'), s, readJson(artifact(s, 'concept.json')), script);
      const was = Boolean(s.script_approved_at);
      delete s.script_approved_at;
      saveState(s);
      return { say: was ? 'Line changed. Approve the script again, then make the voice again.' : 'Line changed.' };
    }

    // ---------- the steps: script → voice → shots → pilot → build → review ----------
    case 'approve_script': {
      const v = validateScript(readJson(artifact(s, 'script.json')).beats);
      need(v.ok, `The script breaks the rules: ${v.errors.join('; ')}`);
      if (d.on === false) delete s.script_approved_at;
      else s.script_approved_at = new Date().toISOString();
      saveState(s);
      return { say: d.on === false ? 'Script unlocked.' : 'Script approved. Next: make the voice.' };
    }
    case 'voice': {
      const rec = findRecording(runDir(id));
      need(rec || s.script_approved_at, 'Approve the script first (step 1).');
      need(rec || aiVoiceOn(), `Turn the AI voice on (voice.source "ai"), or save your recording as vo.wav in ${runDir(id)}.`);
      startJob(id, 'voice', rec ? 'Processing your recording…' : 'The AI voice is reading the script (about a minute)…', async () => {
        const o = await runGeneration(id, { from: 'voice', until: 'director' });
        if (o.blocked) throw new Error(o.blocked.reason);
        return `Voice ready: ${o.outputs.director?.total_sec ?? '?'} s. Next: plan the shots.`;
      });
      return {};
    }
    case 'plan': {
      need(fs.existsSync(artifact(s, 'timings.json')), 'Make the voice first (step 2): shots are planned on the real word times.');
      need(llmAvailable(), 'Planning shots needs an AI key in .env. You can still direct each shot by hand.');
      startJob(id, 'plan', 'The shot planner is designing every line on the real voice…', async () => {
        const st = loadState(id);
        const b = B.loadBoard(st);
        let r;
        B.change(st, b, () => {}); // remember the current shots for Undo
        r = await B.planShots(st, b);
        B.saveBoard(st, b);
        return `Planned ${r.lines} line(s) (${r.source}). Check each shot, then make the pilot.`;
      });
      return {};
    }
    case 'pilot': {
      need(fs.existsSync(artifact(s, 'timings.json')), 'Make the voice first (step 2).');
      need(board.planned !== false, 'Plan the shots first (step 3).');
      startJob(id, 'pilot', 'Making the 20-second pilot…', async (say) => {
        const r = await makePilot(loadState(id), say);
        return `Pilot ready: the first ${r.seconds} s with ${r.sounds} sound(s). Watch it, then approve the look.`;
      });
      return {};
    }
    case 'approve_pilot': {
      need(fs.existsSync(artifact(s, 'pilot.mp4')), 'Make the pilot first (step 4).');
      if (d.on === false) delete s.pilot_approved_at;
      else s.pilot_approved_at = new Date().toISOString();
      saveState(s);
      return { say: d.on === false ? 'Pilot approval removed.' : 'Look approved. Next: build the whole video.' };
    }
    case 'review': {
      startJob(id, 'review', 'Reviewing…', async (say) => {
        const st = loadState(id);
        const c = B.compile(st, B.loadBoard(st));
        const r = await runReview(st, { current: { script: c.script, timings: c.timings, scenes: c.scenes }, ai: d.ai !== false, say });
        const open = r.review.notes.filter((n) => n.status === 'open').length;
        return `Review done: ${open} open note(s)${r.built ? '' : ' (shots only: build the video for the full review)'}${r.describer_error ? `. Describer: ${r.describer_error}` : ''}.`;
      });
      return {};
    }
    case 'note': {
      need(typeof d.id === 'string', 'Which note?');
      need(['open', 'fixed', 'dismissed'].includes(d.status), 'Status is open, fixed or dismissed.');
      need(d.status !== 'dismissed' || String(d.reason || '').trim(), 'Say why you dismiss it: that teaches the reviewer.');
      setStatus(s, d.id, d.status, d.reason);
      return {};
    }
    case 'rate': {
      need(typeof d.beat === 'string', 'Which beat?');
      rateBeat(s, d.beat, d.right);
      return {};
    }
    case 'upload': {
      const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(d.data || '');
      need(m, 'Use a PNG, JPG or WebP image.');
      const stem = String(d.name || '').replace(/\.[^.]*$/, '').replace(/[^\w-]+/g, '_').slice(0, 40) || 'image';
      const name = `${stem}_${Date.now().toString(36)}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      fs.writeFileSync(path.join(ensureDir(path.join(runDir(id), 'assets')), name), Buffer.from(m[2], 'base64'));
      return { src: name };
    }
    case 'build': {
      need(!jobs.get(id)?.running, 'Already working on this video.');
      const rec = findRecording(runDir(id));
      need(rec || aiVoiceOn(), `Record script.txt and save it as vo.wav in ${runDir(id)} first.`);
      need(rec || s.script_approved_at, 'Approve the script first (step 1).');
      let from = s.completed.includes('director') ? 'animation' : undefined;
      // AI voice: if a line was reworded after the voice was made, speak the script again
      const spoken = artifact(s, 'vo_ai.json');
      if (from && !rec && fs.existsSync(spoken) && fs.statSync(artifact(s, 'script.json')).mtimeMs > fs.statSync(spoken).mtimeMs) from = 'voice';
      if (!B.loadBoard(s).v || !fs.existsSync(artifact(s, 'board.json'))) B.saveBoard(s, board); // build exactly what is on screen
      startJob(id, 'build', rec ? 'Building the video. This takes about two minutes.' : 'Building with the AI voice. This takes about three minutes.', async () => {
        const o = await runGeneration(id, { from });
        if (o.exit !== 'shipped') throw new Error(`Stopped: ${o.blocked?.reason || o.exit}`);
        return `Done: ${o.outputs.publish?.outbox}. Next: run the review.`;
      });
      return {};
    }
  }
  throw new Bad('Unknown action.');
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const json = (code, o) => res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(o));
    try {
      // local only: refuse other hostnames (DNS rebinding) and cross-site posts
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return res.writeHead(403).end();
      const url = new URL(req.url, 'http://127.0.0.1');
      const seg = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
      if (req.method === 'POST') {
        if (seg[0] !== 'api' || req.headers['x-studio'] !== '1') return res.writeHead(403).end();
        const out = await act(seg[1], seg[2], await body(req, 11.5e6));
        return json(200, { ...out, view: view(seg[1]) });
      }
      if (!seg.length) return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(fs.readFileSync(path.join(ROOT, 'src', 'studio', 'page.html')));
      if (seg[0] === 'ui.js') return sendFile(req, res, path.join(ROOT, 'src', 'studio'), 'ui.js');
      if (seg[0] === 'vs') return sendFile(req, res, VISUAL_DIR, seg.slice(1).join('/'));
      if (seg[0] === 'assets' && ID.test(seg[1])) return sendFile(req, res, path.join(runDir(seg[1]), 'assets'), seg.slice(2).join('/'));
      if (seg[0] === 'audio' && ID.test(seg[1])) return sendFile(req, res, runDir(seg[1]), 'vo_final.wav');
      // the pilot and the finished video, to watch in the page
      if (seg[0] === 'media' && ID.test(seg[1]) && ['pilot.mp4', 'final.mp4'].includes(seg[2])) return sendFile(req, res, runDir(seg[1]), seg[2]);
      // the arsenal: every kit (with its settings), picture, background, motion and sound
      if (seg[0] === 'api' && seg[1] === 'arsenal') {
        const lib = await ensureLibrary();
        return json(200, { catalog: catalog(), kits: kits(), sounds: lib.map(({ name, kind, use, licence, credit }) => ({ name, kind, use, licence, credit })) });
      }
      if (seg[0] === 'api' && seg[1] === 'runs') {
        const runs = listRuns().filter((r) => r.exit !== 'cut' && fs.existsSync(path.join(runDir(r.job_id), 'script.json'))).reverse();
        return json(200, { catalog: catalog(), runs: runs.map((r) => ({ id: r.job_id, title: r.outputs?.idea?.title || r.job_id.slice(0, 8), exit: r.exit, at: r.created_at })) });
      }
      if (seg[0] === 'api') {
        const s = getState(seg[1]);
        if (!fs.existsSync(artifact(s, 'board.json'))) B.saveBoard(s, B.loadBoard(s)); // give shots stable ids
        return json(200, view(seg[1]));
      }
      if (seg[0] === 'preview') {
        const s = getState(seg[1]);
        const p = pending.get(seg[1]);
        const n = url.searchParams.get('idea');
        const c = B.compile(s, B.loadBoard(s), n != null && p?.ideas[n] ? { uid: p.uid, shot: p.ideas[n].shot } : null);
        // ?only=<uid>: just that one shot (the shot sheet shows a still of each; much lighter to load)
        const only = url.searchParams.get('only');
        const scenes = only ? c.scenes.filter((x) => x.uid === only) : c.scenes;
        const html = pageHtml({ scenes: scenes.length ? scenes : c.scenes, words: c.timings.words, fps: s.fps, vs: (f) => `/vs/${f}`, assetsBase: `/assets/${seg[1]}/` });
        return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'" }).end(html);
      }
      res.writeHead(404).end();
    } catch (e) {
      const known = e instanceof Bad || e instanceof QuotaExceeded;
      if (!known) log.error(`studio: ${e.stack || e.message}`);
      if (!res.headersSent) json(known ? 400 : 500, { error: e.message.split('\n')[0].slice(0, 300) });
      else res.end();
    }
  });
}

export function startStudio(port = 4870) {
  return new Promise((ok, no) => {
    const srv = createServer();
    srv.on('error', no);
    srv.listen(port, '127.0.0.1', () => {
      console.log(`Studio is open at http://127.0.0.1:${srv.address().port}   (Ctrl+C to stop)`);
      ok(srv);
    });
  });
}
