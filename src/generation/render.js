// Render: compose the scene list into one HTML document, seek it frame by frame in
// headless Chrome, pipe frames to FFmpeg. Deterministic: the clock is set, never run.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { VISUAL_DIR, readJson } from '../core/paths.js';
import { config } from '../core/config.js';
import { ffmpegPath, ffprobePath, ffmpeg, run } from '../core/tools.js';
import { log } from '../core/log.js';
import { isKit } from './kits.js';

const LIBS = ['core.js', 'figure.js', 'props.js', 'templates.js', 'stage.js', 'kit.js'];

const inline = (v) => JSON.stringify(v).replace(/</g, '\\u003c'); // data can never close the script tag

export function composeHtml(file, { scenes, words, fps }) {
  const vs = (p) => pathToFileURL(path.join(VISUAL_DIR, p)).href;
  const assetsBase = pathToFileURL(path.join(path.dirname(file), 'assets') + path.sep).href;
  fs.writeFileSync(file, pageHtml({ scenes, words, fps, vs, assetsBase }));
  return file;
}

/** The video page. `vs` maps a visual-system path to a URL: file: for renders, http: in Studio. */
export function pageHtml({ scenes, words, fps, vs, assetsBase, extra = '' }) {
  const poses = readJson(path.join(VISUAL_DIR, 'poses.json'));
  const ch = config().channel;
  const art = readJson(path.join(VISUAL_DIR, 'art.json'));
  // only the scene kits this video uses are loaded; runtime.js comes last and builds the page
  const used = [...new Set(scenes.map((s) => s.template))].filter(isKit).map((k) => `kits/${k}.js`);
  const scripts = [...LIBS.map((l) => `lib/${l}`), ...used, 'lib/runtime.js'];
  return `<!doctype html>
<html><head><meta charset="utf-8">
<link rel="stylesheet" href="${vs('tokens.css')}">
<link rel="stylesheet" href="${vs('components.css')}">
<script>
window.__SCENES__ = ${inline(scenes)};
window.__WORDS__ = ${inline(words)};
window.__POSES__ = ${inline(poses)};
window.__ART__ = ${inline(art)};
window.__CHANNEL__ = ${inline({ name: ch.name, handle: ch.handle, cta: ch.cta })};
window.__FPS__ = ${fps};
window.__ASSETS__ = ${inline(assetsBase)};
</script>
</head><body><div id="stage"></div>
${scripts.map((f) => `<script src="${vs(f)}"></script>`).join('\n')}${extra}
</body></html>`;
}

async function openPage(browser, htmlFile) {
  const ctx = await browser.newContext({ viewport: { width: 1080, height: 1920 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(pathToFileURL(htmlFile).href);
  await page.evaluate(() => window.__ready);
  if (errors.length) throw new Error(`page error: ${errors[0]}`);
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp, errors };
}

async function grab(cdp, quality) {
  const r = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality, captureBeyondViewport: false, optimizeForSpeed: true });
  return Buffer.from(r.data, 'base64');
}

function encoder(outFile, fps) {
  const args = ['-hide_banner', '-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(fps), outFile];
  const p = spawn(ffmpegPath(), args, { windowsHide: true });
  let err = '';
  p.stderr.on('data', (d) => (err += d));
  const done = new Promise((res, rej) => p.on('close', (c) => (c === 0 ? res() : rej(new Error('encoder: ' + err.slice(-800))))));
  const write = (buf) => new Promise((res) => (p.stdin.write(buf) ? res() : p.stdin.once('drain', res)));
  return { write, end: () => (p.stdin.end(), done) };
}

/** Render frames [from, to) of the page to an mp4 chunk. */
async function renderChunk(browser, htmlFile, from, to, fps, outFile, quality, onFrame) {
  const { ctx, page, cdp, errors } = await openPage(browser, htmlFile);
  const enc = encoder(outFile, fps);
  try {
    for (let f = from; f < to; f++) {
      await page.evaluate((t) => window.__seek(t), f / fps);
      await enc.write(await grab(cdp, quality));
      onFrame();
      if (errors.length) throw new Error(`page error at frame ${f}: ${errors[0]}`);
    }
    await enc.end();
  } finally {
    await ctx.close();
  }
}

/**
 * Render the whole video. Measures throughput on the first frames and degrades the frame
 * rate a step if the projected time would overrun max_render_sec.
 */
export async function renderVideo({ htmlFile, totalSec, fps, outFile, workDir, maxRenderSec }) {
  const rc = config().render;
  const browser = await chromium.launch({ args: ['--disable-gpu', '--font-render-hinting=none', '--disable-lcd-text', '--force-color-profile=srgb'] });
  try {
    // throughput probe + QC + thumbnail on one page
    const { ctx, page, cdp } = await openPage(browser, htmlFile);
    const qcIssues = await page.evaluate(() => window.__qc());
    const t0 = Date.now();
    for (let i = 0; i < 12; i++) {
      await page.evaluate((t) => window.__seek(t), (i * totalSec) / 12);
      await grab(cdp, rc.jpeg_quality);
    }
    const perFrame = (Date.now() - t0) / 12 / 1000;
    const workers = Math.max(1, rc.workers);
    let chosenFps = fps;
    const projected = (n) => (n * perFrame) / Math.max(1, workers * 0.8);
    for (const alt of rc.fps_fallback) {
      if (projected(Math.round(totalSec * chosenFps)) <= maxRenderSec) break;
      log.warn(`projected render ${Math.round(projected(totalSec * chosenFps))}s > cap ${maxRenderSec}s: dropping to ${alt}fps`);
      chosenFps = alt;
    }
    await ctx.close();

    const frames = Math.round(totalSec * chosenFps);
    log.info(`rendering ${frames} frames @ ${chosenFps}fps on ${workers} worker(s) (~${(perFrame * 1000).toFixed(0)}ms/frame)`);
    const chunks = [];
    const per = Math.ceil(frames / workers);
    let done = 0, lastLog = Date.now();
    const tick = () => {
      done++;
      if (Date.now() - lastLog > 10000) {
        lastLog = Date.now();
        log.info(`  ${done}/${frames} frames`);
      }
    };
    const started = Date.now();
    await Promise.all(
      Array.from({ length: workers }, (_, w) => {
        const from = w * per, to = Math.min(frames, from + per);
        if (from >= to) return null;
        const f = path.join(workDir, `chunk_${w}.mp4`);
        chunks.push(f);
        return renderChunk(browser, htmlFile, from, to, chosenFps, f, rc.jpeg_quality, tick);
      }),
    );
    chunks.sort();
    const list = path.join(workDir, 'chunks.txt');
    fs.writeFileSync(list, chunks.map((c) => `file '${c.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'));
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', outFile]);
    for (const c of chunks) fs.rmSync(c, { force: true });
    fs.rmSync(list, { force: true });
    return { fps: chosenFps, frames, render_sec: Math.round((Date.now() - started) / 1000), qcIssues };
  } finally {
    await browser.close();
  }
}

/** Full-resolution PNG of one moment (thumbnail from the hook scene, previews). */
export async function stillFrame(htmlFile, t, outFile) {
  const browser = await chromium.launch({ args: ['--disable-gpu'] });
  try {
    const { page } = await openPage(browser, htmlFile);
    await page.evaluate((x) => window.__seek(x), t);
    await page.screenshot({ path: outFile, type: 'png' });
  } finally {
    await browser.close();
  }
}

// ---------- QC on the encoded file ----------

export async function videoQc(file, { expectFrames, fps }) {
  const issues = [];
  const { stdout } = await run(ffprobePath(), [
    '-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,width,height', '-of', 'json', file,
  ]);
  const st = JSON.parse(stdout).streams[0];
  const n = parseInt(st.nb_read_frames, 10);
  if (n !== expectFrames) issues.push({ check: 'frame_count', detail: `rendered ${n}, expected ${expectFrames}` });
  if (st.width !== 1080 || st.height !== 1920) issues.push({ check: 'resolution', detail: `${st.width}x${st.height}` });
  // blank frames: sample 2fps, tiny greyscale, flat = blank
  const raw = await new Promise((res, rej) => {
    const p = spawn(ffmpegPath(), ['-v', 'error', '-i', file, '-vf', 'fps=2,scale=54:96,format=gray', '-f', 'rawvideo', '-'], { windowsHide: true });
    const ch = [];
    p.stdout.on('data', (d) => ch.push(d));
    p.on('close', (c) => (c === 0 ? res(Buffer.concat(ch)) : rej(new Error('blank-frame scan failed'))));
  });
  const sz = 54 * 96;
  for (let i = 0; i * sz < raw.length; i++) {
    const fr = raw.subarray(i * sz, (i + 1) * sz);
    let m = 0;
    for (const v of fr) m += v;
    m /= fr.length;
    let vr = 0;
    for (const v of fr) vr += (v - m) ** 2;
    if (Math.sqrt(vr / fr.length) < 1.5) issues.push({ check: 'blank_frame', detail: `~${(i / 2).toFixed(1)}s is a flat colour` });
  }
  return issues;
}
