// The visual system's vocabulary (visual-system/catalog.json): what Generation can draw.
// Scene kits (visual-system/kits) are added as templates too, marked kit: true.
import path from 'node:path';
import { VISUAL_DIR, readJson } from '../core/paths.js';
import { kits } from './kits.js';

export function catalog() {
  const c = readJson(path.join(VISUAL_DIR, 'catalog.json'));
  const k = kits();
  for (const [name, kit] of Object.entries(k)) c.templates[name] = { use: kit.use, kit: true, slots: 'see the kit settings' };
  c.kits = k;
  return c;
}

export function catalogSummary() {
  const c = catalog();
  return [
    `Scene kits (animated diagrams, drawn reliably): ${Object.keys(c.kits).join(', ')}.`,
    `Other templates: ${Object.entries(c.templates).filter(([, v]) => !v.kit).map(([k, v]) => `${k} (${v.use})`).join('; ')}`,
    `Figure poses: ${c.poses.join(', ')}. Expressions: ${c.expressions.join(', ')}.`,
    `Props: ${c.props.join(', ')}. Art: ${c.art.join(', ')}.`,
    `Backgrounds: ${c.backgrounds.join(', ')}. Camera: ${c.camera.join(', ')}.`,
    'There is NO photography, NO real people, NO maps, NO logos. Everything is stick figures, simple line art, short text and numbers.',
  ].join('\n');
}
