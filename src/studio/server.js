// Studio: a local web page for directing shots. Listens on this computer only.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { config } from '../core/config.js';
import { VISUAL_DIR, ROOT, runDir, readJson, writeJson, ensureDir } from '../core/paths.js';
import { listRuns, loadState, artifact } from '../core/state.js';
import { pageHtml } from '../generation/render.js';
import { catalog } from '../generation/catalog.js';
import { validateScript, writeReadSheet } from '../ideation/script.js';
import { findRecording } from '../voice/process.js';
import { llmAvailable, QuotaExceeded } from '../llm/index.js';
import { runGeneration } from '../orchestrator.js';
import { log } from '../core/log.js';
import * as B from './board.js';

const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.wav': 'audio/wav' };
const ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/;
const pending = new Map(); // job -> { uid, ideas }
const builds = new Map(); // job -> { running, message }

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
    audio: fs.existsSync(artifact(s, 'vo_final.wav')), recorded: Boolean(findRecording(runDir(id))), dir: runDir(id), build: builds.get(id) || null,
    assets: fs.existsSync(assets) ? fs.readdirSync(assets) : [],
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
  const put = (next) => B.change(s, board, () => Object.assign(shot, { template: next.template, data: next.data || {}, enter: next.enter, exit: next.exit, bg: next.bg, camera: next.camera }));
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
      return { say: 'Line changed. The read sheet is updated.' };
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
      need(!builds.get(id)?.running, 'Already building.');
      // one build at a time: the log file is shared by the whole process, and two renders would fight for memory
      const other = [...builds].find(([, b]) => b.running);
      need(!other, 'Another video is building. Wait for it to finish, then build this one.');
      need(findRecording(runDir(id)), `Record script.txt and save it as vo.wav in ${runDir(id)} first.`);
      builds.set(id, { running: true, message: 'Building the video. This takes about two minutes.' });
      const from = s.completed.includes('director') ? 'animation' : undefined;
      if (!B.loadBoard(s).v || !fs.existsSync(artifact(s, 'board.json'))) B.saveBoard(s, board); // build exactly what is on screen
      runGeneration(id, { from }).then(
        (o) => builds.set(id, { running: false, message: o.exit === 'shipped' ? `Done: ${o.outputs.publish?.outbox}` : `Stopped: ${o.blocked?.reason || o.exit}` }),
        (e) => builds.set(id, { running: false, message: `Failed: ${e.message.split('\n')[0]}` }),
      );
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
        const html = pageHtml({ scenes: c.scenes, words: c.timings.words, fps: s.fps, vs: (f) => `/vs/${f}`, assetsBase: `/assets/${seg[1]}/` });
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
