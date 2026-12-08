// Scene kits: hand-built animated diagrams (visual-system/kits/<name>.js) with a few settings.
// visual-system/kits/kits.json describes each kit's settings. That one file drives:
//   - the AI prompt (kitBrief): what each kit is for and what to fill in
//   - the cleaner (cleanKit): anything an AI or a person writes becomes safe, complete settings
//   - the Studio editor: one form field per setting
import fs from 'node:fs';
import path from 'node:path';
import { VISUAL_DIR, readJson } from '../core/paths.js';

export const KITS_DIR = path.join(VISUAL_DIR, 'kits');

let cached = null;
/** { name: { use, params } } for every kit that has both a schema and a drawing file. */
export function kits() {
  if (!cached) {
    const all = readJson(path.join(KITS_DIR, 'kits.json'));
    cached = Object.fromEntries(Object.entries(all).filter(([name]) => fs.existsSync(path.join(KITS_DIR, `${name}.js`))));
  }
  return cached;
}

export const isKit = (template) => Object.hasOwn(kits(), template);

/** The colours a kit may use (the same list as AC.KIT_COLORS in visual-system/lib/kit.js). */
export const KIT_COLORS = ['white', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'ink', 'accent', 'muted'];

// ---------- cleaning ----------

/** Clean text; too long is cut at the last whole word (never half a word on screen). */
function text(v, max) {
  if (v == null || typeof v === 'object') return undefined;
  const s = String(v).replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s || undefined;
  return s.slice(0, max + 1).replace(/\s+\S*$/, '') || s.slice(0, max);
}

/**
 * Clean one value against its schema entry. Returns undefined when the value is unusable
 * (the caller then uses the default). `ctx` has the catalog and the fix list.
 */
function cleanValue(spec, v, ctx, where) {
  switch (spec.type) {
    case 'text':
      return text(v, spec.max || 40);
    case 'word':
      return text(v, 30);
    case 'color':
      return KIT_COLORS.includes(v) ? v : undefined;
    case 'choice':
      return spec.of.includes(v) ? v : undefined;
    case 'number': {
      const n = Number(v);
      return v !== '' && v != null && Number.isFinite(n) ? Math.min(spec.max, Math.max(spec.min, n)) : undefined;
    }
    case 'bool':
      return typeof v === 'boolean' ? v : undefined;
    case 'art': {
      if (v == null || v === '') return undefined;
      if ((spec.none && v === 'none') || (spec.figure && v === 'figure') || spec.extra?.includes(v)) return v;
      if (ctx.cat.art.includes(v) || ctx.cat.props.includes(v)) return v;
      ctx.fixes.push(`${ctx.id}: no picture called "${text(v, 30)}" (${where})`);
      return undefined;
    }
    case 'group':
      return cleanParams(spec.item, v && typeof v === 'object' ? v : {}, ctx, where);
    case 'list': {
      if (!Array.isArray(v)) return undefined;
      const items = v.slice(0, spec.max).filter((x) => x && typeof x === 'object').map((x, i) => cleanParams(spec.item, x, ctx, `${where} ${i + 1}`));
      return items.length >= (spec.min || 0) ? items : undefined;
    }
  }
  return undefined;
}

/** Clean an object of settings: every key in the schema, nothing else, defaults filled in. */
function cleanParams(schema, data, ctx, where = '') {
  const out = {};
  for (const [key, spec] of Object.entries(schema)) {
    let v = cleanValue(spec, data?.[key], ctx, where ? `${where} ${key}` : key);
    if (v === undefined && spec.default !== undefined) v = structuredClone(spec.default);
    if (v === undefined && spec.type === 'group') v = cleanParams(spec.item, {}, ctx, key);
    if (v !== undefined) out[key] = v;
  }
  return out;
}

/** Safe, complete settings for a kit shot. */
export function cleanKit(name, data, cat, fixes = [], id = '') {
  return cleanParams(kits()[name].params, data && typeof data === 'object' ? data : {}, { cat, fixes, id });
}

/** A kit's settings with every default filled in (Studio's "switch to this kit"). */
export const kitDefaults = (name, cat) => cleanKit(name, {}, cat);

// ---------- describing kits to the AI ----------

function describe(spec) {
  switch (spec.type) {
    case 'text': return `text max ${spec.max} chars`;
    case 'word': return 'a word copied from this beat\'s line (the moment it happens)';
    case 'color': return `colour: ${KIT_COLORS.join('|')}`;
    case 'choice': return spec.of.join('|');
    case 'number': return `number ${spec.min}-${spec.max}`;
    case 'bool': return 'true|false';
    case 'art': return `art name${spec.none ? ' or "none"' : ''}${spec.figure ? ' or "figure"' : ''}${spec.extra ? ` or ${spec.extra.map((x) => `"${x}"`).join(' or ')}` : ''}`;
    case 'group': return `{${Object.entries(spec.item).map(([k, s]) => `${k}: ${describe(s)}`).join(', ')}}`;
    case 'list': return `[${spec.min}-${spec.max} of {${Object.entries(spec.item).map(([k, s]) => `${k}: ${describe(s)}`).join(', ')}}]`;
  }
  return '';
}

/** One paragraph per kit: what it is for and its settings. `only` limits it to some kits. */
export function kitBrief(only = null) {
  return Object.entries(kits())
    .filter(([name]) => !only || only.includes(name))
    .map(([name, k]) => `- ${name}: ${k.use}\n  settings: {${Object.entries(k.params).map(([p, s]) => `${p}: ${describe(s)}`).join('; ')}}`)
    .join('\n');
}

/** Just names and uses, for the storyboard (which only picks a kit per beat). */
export const kitMenu = () => Object.entries(kits()).map(([name, k]) => `- ${name}: ${k.use}`).join('\n');
