// Publish: a separate, independently retryable stage. A failed upload never costs a re-render.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../core/config.js';
import { OUTBOX_DIR, ensureDir, writeJson } from '../core/paths.js';
import { uploadVideo, youtubeConfigured } from './youtube.js';

export async function publish({ state, finalFile, thumbFile, metadata, slug }) {
  const p = config().publish;
  const meta = {
    title: metadata?.title || slug,
    description: metadata?.description || '',
    tags: metadata?.tags || [],
  };
  // Always drop a copy in the outbox: it is the manual-upload path and a local archive.
  ensureDir(OUTBOX_DIR);
  const stamp = new Date().toISOString().slice(0, 10);
  const base = path.join(OUTBOX_DIR, `${stamp}_${slug}`);
  fs.copyFileSync(finalFile, base + '.mp4');
  if (thumbFile && fs.existsSync(thumbFile)) fs.copyFileSync(thumbFile, base + '.png');
  writeJson(base + '.json', { ...meta, job_id: state.job_id });

  if (p.target === 'youtube') {
    if (!youtubeConfigured()) throw new Error('publish.target is youtube but YT_* credentials are missing in .env');
    const r = await uploadVideo({ file: finalFile, ...meta, privacy: p.youtube_privacy, madeForKids: p.made_for_kids, thumbnail: thumbFile });
    return { platform: 'youtube', ...r, outbox: base + '.mp4' };
  }
  return { platform: 'local', post_id: `local-${state.job_id.slice(0, 8)}`, outbox: base + '.mp4' };
}
