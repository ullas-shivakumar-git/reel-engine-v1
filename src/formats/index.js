// Formats: one card per kind of video (src/formats/<id>.json): structure, voice, length, look.
// Ideation and Generation read the card instead of hard-coding what a video looks like.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const cache = {};

export function loadFormat(id) {
  if (!/^[a-z_]+$/.test(id || '')) throw new Error(`bad format id "${id}"`);
  return (cache[id] ||= JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8')));
}

export const listFormats = () => fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map((f) => loadFormat(f.slice(0, -5)));

/** The beat skeleton in words, for prompts. */
export const structureText = (f) => f.structure.map((s) => `${s.role}${s.repeat ? ' (one or more)' : ''}: ${s.job}`).join('\n');

/** Roles a format allows, in order. */
export const roles = (f) => f.structure.map((s) => s.role);
