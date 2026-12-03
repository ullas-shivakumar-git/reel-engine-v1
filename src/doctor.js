import fs from 'node:fs';
import path from 'node:path';
import { config, visualSystemVersion } from './core/config.js';
import { VISUAL_DIR, BEDS_DIR, MANUAL_TOPICS } from './core/paths.js';
import { ffmpegPath, ffprobePath, whisperPath, whisperModelPath, run } from './core/tools.js';
import { llmAvailable } from './llm/index.js';
import { youtubeConfigured } from './publish/youtube.js';

export async function doctor() {
  const cfg = config();
  const rows = [];
  const check = async (name, fn) => {
    try {
      const r = await fn();
      rows.push([r === false ? 'WARN' : 'ok', name, r === false ? '' : r || '']);
    } catch (e) {
      rows.push(['FAIL', name, e.message.split('\n')[0]]);
    }
  };
  await check('ffmpeg', async () => (await run(ffmpegPath(), ['-version'])).stdout.split('\n')[0].slice(0, 60));
  await check('ffmpeg filters', async () => {
    const { stdout } = await run(ffmpegPath(), ['-hide_banner', '-filters']);
    const need = ['afftdn', 'agate', 'acompressor', 'deesser', 'alimiter', 'loudnorm', 'sidechaincompress', 'atempo'];
    const miss = need.filter((f) => !new RegExp(`\\s${f}\\s`).test(stdout));
    if (miss.length) throw new Error(`missing: ${miss.join(', ')}`);
    return 'voice chain filters present';
  });
  await check('ffprobe', async () => (await run(ffprobePath(), ['-version'])).stdout.split('\n')[0].slice(0, 60));
  await check('whisper.cpp', async () => {
    const p = whisperPath();
    if (!p) throw new Error('not found; run npm run setup');
    return p;
  });
  await check('whisper model', async () => {
    const p = whisperModelPath(cfg.voice.whisper_model);
    if (!p) throw new Error(`${cfg.voice.whisper_model} missing; run npm run setup`);
    return path.basename(p);
  });
  await check('chromium', async () => {
    const { chromium } = await import('playwright');
    const b = await chromium.launch();
    const v = b.version();
    await b.close();
    return v;
  });
  await check('fonts', async () => {
    const f = path.join(VISUAL_DIR, 'fonts', 'ac-hand-700.woff2');
    if (!fs.existsSync(f)) throw new Error('missing; run npm run setup');
    return 'self-hosted';
  });
  await check('visual system', async () => visualSystemVersion());
  await check('AI', async () => { const { pool } = await import('./ai/index.js'); const p = [...new Set(pool().map((x) => x.provider))]; return p.length ? `${p.join(', ')} (${pool().length} models)` : false; });
  await check('formats', async () => (await import('./formats/index.js')).listFormats().map((f) => f.id).join(', '));
  await check('evergreen', async () => {
    if (!fs.existsSync(MANUAL_TOPICS)) return false;
    const n = fs.readFileSync(MANUAL_TOPICS, 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).length;
    return `${n} topics in data/topics.txt`;
  });
  await check('YouTube key', async () => (process.env.YT_API_KEY ? 'set (Shorts + popular videos in trends)' : false));
  await check('publish', async () => (cfg.publish.target === 'youtube' ? (youtubeConfigured() ? 'youtube configured' : (() => { throw new Error('target youtube but YT_* missing'); })()) : 'local outbox/'));

  for (const [st, name, info] of rows) console.log(`${st.padEnd(5)} ${name.padEnd(16)} ${info}`);
  const warns = rows.filter((r) => r[0] === 'WARN').map((r) => r[1]);
  if (warns.includes('AI')) console.log('\nNo AI key: Ideation and the animation need one. Add a free key to .env (see .env.example), then: ace ai test');
  if (warns.includes('YouTube key')) console.log('No YT_API_KEY: trends still come from Google, news, Wikipedia and social sites, without YouTube.');
  if (rows.some((r) => r[0] === 'FAIL')) process.exitCode = 1;
}
