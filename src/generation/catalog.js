// The visual system's vocabulary (visual-system/catalog.json): what Generation can draw.
import path from 'node:path';
import { VISUAL_DIR, readJson } from '../core/paths.js';

export function catalog() {
  return readJson(path.join(VISUAL_DIR, 'catalog.json'));
}

export function catalogSummary() {
  const c = catalog();
  return [
    `Templates: ${Object.entries(c.templates).map(([k, v]) => `${k} (${v.use})`).join('; ')}`,
    `Figure poses: ${c.poses.join(', ')}. Expressions: ${c.expressions.join(', ')}.`,
    `Props: ${c.props.join(', ')}. Art: ${c.art.join(', ')}.`,
    `Backgrounds: ${c.backgrounds.join(', ')}. Camera: ${c.camera.join(', ')}. Simple line drawings can be drawn when no art fits.`,
    'There is NO photography, NO real people, NO maps, NO logos. Everything is stick figures, simple line art, short text and numbers.',
  ].join('\n');
}
