import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { TOOLS_DIR } from './paths.js';

const require = createRequire(import.meta.url);

function firstExisting(cands) {
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  return null;
}

export function ffmpegPath() {
  let pkg = null;
  try { pkg = require('ffmpeg-static'); } catch {}
  const p = firstExisting([process.env.FFMPEG_PATH, path.join(TOOLS_DIR, 'ffmpeg', 'ffmpeg.exe'), pkg]);
  return p || 'ffmpeg';
}

export function ffprobePath() {
  let pkg = null;
  try { pkg = require('ffprobe-static').path; } catch {}
  const p = firstExisting([process.env.FFPROBE_PATH, path.join(TOOLS_DIR, 'ffmpeg', 'ffprobe.exe'), pkg]);
  return p || 'ffprobe';
}

export function whisperPath() {
  const exe = process.platform === 'win32' ? '.exe' : '';
  return firstExisting([
    process.env.WHISPER_CLI,
    path.join(TOOLS_DIR, 'whisper', `whisper-cli${exe}`),
    path.join(TOOLS_DIR, 'whisper', 'Release', `whisper-cli${exe}`),
    path.join(TOOLS_DIR, 'whisper', `main${exe}`),
  ]);
}

export function whisperModelPath(name) {
  return firstExisting([process.env.WHISPER_MODEL, path.join(TOOLS_DIR, 'models', name)]);
}

/** Run a process, collect stdout/stderr, reject on non-zero exit. */
export function run(cmd, args, { input, cwd, quiet = true } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => {
      err += d;
      if (!quiet) process.stderr.write(d);
    });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve({ stdout: out, stderr: err });
      else reject(new Error(`${path.basename(cmd)} exited ${code}\n${err.slice(-2500)}`));
    });
    if (input !== undefined) p.stdin.end(input);
  });
}

export const ffmpeg = (args, opts) => run(ffmpegPath(), ['-hide_banner', '-y', ...args], opts);

export async function probeDuration(file) {
  const { stdout } = await run(ffprobePath(), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]);
  return parseFloat(stdout.trim());
}

export async function probe(file) {
  const { stdout } = await run(ffprobePath(), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  return JSON.parse(stdout);
}
