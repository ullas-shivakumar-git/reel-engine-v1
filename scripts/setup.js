#!/usr/bin/env node
// One-off setup: fonts into the visual system, whisper.cpp CLI + model into tools/,
// Chromium for Playwright. Everything free, everything local.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, TOOLS_DIR, VISUAL_DIR, DATA_DIR, BEDS_DIR, MANUAL_TOPICS, ensureDir } from '../src/core/paths.js';

const UA = { 'user-agent': 'anythingclub-engine-setup' };
const MODEL = process.argv.find((a) => a.startsWith('--model='))?.split('=')[1] || 'ggml-base.en.bin';

async function download(url, dest) {
  const r = await fetch(url, { headers: UA, redirect: 'follow' });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const tmp = dest + '.part';
  fs.writeFileSync(tmp, Buffer.from(await r.arrayBuffer()));
  fs.renameSync(tmp, dest);
}

function step(msg) {
  console.log(`\n== ${msg}`);
}

async function fonts() {
  step('fonts');
  const src = path.join(ROOT, 'node_modules', '@fontsource', 'kalam', 'files');
  const dst = ensureDir(path.join(VISUAL_DIR, 'fonts'));
  for (const w of ['400', '700']) {
    fs.copyFileSync(path.join(src, `kalam-latin-${w}-normal.woff2`), path.join(dst, `ac-hand-${w}.woff2`));
  }
  fs.copyFileSync(path.join(ROOT, 'node_modules', '@fontsource', 'kalam', 'LICENSE'), path.join(dst, 'LICENSE-OFL.txt'));
  console.log('Kalam (SIL OFL) copied to visual-system/fonts');
}

async function whisper() {
  step('whisper.cpp');
  const dir = ensureDir(path.join(TOOLS_DIR, 'whisper'));
  const exe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const existing = [path.join(dir, exe), path.join(dir, 'Release', exe)].find((p) => fs.existsSync(p));
  if (existing) {
    console.log('already installed:', existing);
  } else if (process.platform !== 'win32') {
    console.log('Non-Windows: build whisper.cpp from source and set WHISPER_CLI in .env (https://github.com/ggml-org/whisper.cpp).');
  } else {
    const rels = await (await fetch('https://api.github.com/repos/ggml-org/whisper.cpp/releases?per_page=10', { headers: UA })).json();
    const asset = rels.flatMap((r) => r.assets || []).find((a) => a.name === 'whisper-bin-x64.zip');
    if (!asset) throw new Error('Could not find whisper-bin-x64.zip in recent releases');
    const zip = path.join(dir, 'whisper-bin-x64.zip');
    console.log('downloading', asset.browser_download_url);
    await download(asset.browser_download_url, zip);
    // Use Windows' bsdtar explicitly; GNU tar from Git Bash treats "C:" as a remote host.
    const winTar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    execFileSync(fs.existsSync(winTar) ? winTar : 'tar', ['-xf', zip, '-C', dir]);
    fs.rmSync(zip);
    console.log('extracted to tools/whisper');
  }
  const modelDir = ensureDir(path.join(TOOLS_DIR, 'models'));
  const modelPath = path.join(modelDir, MODEL);
  if (fs.existsSync(modelPath)) console.log('model present:', MODEL);
  else {
    console.log('downloading model', MODEL, '(~150MB for base.en)');
    await download(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL}`, modelPath);
  }
}

function folders() {
  step('folders');
  ensureDir(DATA_DIR);
  ensureDir(BEDS_DIR);
  if (!fs.existsSync(MANUAL_TOPICS)) {
    fs.writeFileSync(
      MANUAL_TOPICS,
      [
        '# One topic per line. These outrank trending topics. Consumed lines are removed.',
        'Why the sky is blue',
        'How a refrigerator moves heat out of the box',
        'Why we get goosebumps',
        'How noise-cancelling headphones work',
        'Why ice floats',
        '',
      ].join('\n'),
    );
  }
  const env = path.join(ROOT, '.env');
  if (!fs.existsSync(env)) fs.copyFileSync(path.join(ROOT, '.env.example'), env);
  console.log('data/, audio/beds/, .env ready');
}

function chromium() {
  step('chromium (playwright)');
  try {
    execFileSync(process.execPath, [path.join(ROOT, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium'], { stdio: 'inherit' });
  } catch (e) {
    console.log('playwright install failed:', e.message);
  }
}

await fonts();
folders();
await whisper();
chromium();
console.log('\nSetup done. Run: node src/cli.js doctor');
