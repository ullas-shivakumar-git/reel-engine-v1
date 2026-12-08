// Cleans anything an AI or a person puts into a shot. Output is data only: no markup,
// no scripts, no links, no clocks. Unknown values become safe defaults.
import { catalog } from './catalog.js';

const FILLS = ['none', 'paper', 'ink', 'accent', 'soft', 'shade', 'blue', 'green', 'sun'];
const num = (v, lo, hi, dflt) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : dflt);
const str = (v, max) => (v == null || typeof v === 'object' ? undefined : String(v).replace(/[<>]/g, '').slice(0, max) || undefined);
const oneOf = (v, list, dflt) => (list.includes(v) ? v : dflt);
const nums = (a, n) => Array.isArray(a) && a.length >= n && a.slice(0, 5).every((x) => Number.isFinite(x) && Math.abs(x) <= 400);

/** Line art in a 200x200 box: paths, circles, ellipses and rects in the channel's own colours. */
export function cleanShapes(shapes) {
  if (!Array.isArray(shapes)) return null;
  const out = [];
  for (const h of shapes.slice(0, 24)) {
    if (!h || typeof h !== 'object') continue;
    const style = { ...(FILLS.includes(h.s) ? { s: h.s } : {}), ...(FILLS.includes(h.f) ? { f: h.f } : {}) };
    if (typeof h.d === 'string' && h.d.length <= 900 && /^\s*M[\d\s.,+\-eMLHVCSQTAZmlhvcsqtaz]*$/.test(h.d)) out.push({ d: h.d, ...style });
    else if (nums(h.c, 3) && h.c[2] > 0) out.push({ c: h.c.slice(0, 3), ...style });
    else if (nums(h.e, 4) && h.e[2] > 0 && h.e[3] > 0) out.push({ e: h.e.slice(0, 4), ...style });
    else if (nums(h.r, 4) && h.r[2] > 0 && h.r[3] > 0) out.push({ r: h.r.slice(0, 5), ...style });
  }
  return out.length ? out : null;
}

/** A file name inside the run's assets folder and nothing else. */
export const cleanSrc = (v) => (typeof v === 'string' && /^[\w-]+\.(png|jpe?g|webp)$/i.test(v) ? v : undefined);

export function cleanCamera(c, cat = catalog()) {
  if (typeof c === 'string') c = { move: c };
  if (!c || !cat.camera.includes(c.move) || c.move === 'none') return undefined;
  return { move: c.move, x: num(c.x, 0, 100, 50), y: num(c.y, 0, 100, 55), ...(str(c.at, 30) ? { at: str(c.at, 30) } : {}) };
}

function cleanLayer(L, cat, fixes, id) {
  if (!L || typeof L !== 'object') return null;
  const kind = oneOf(L.kind, ['figure', 'prop', 'art', 'image', 'text', 'swarm'], null);
  if (!kind) return null;
  const o = { kind, x: num(L.x, 0, 100, 50), y: num(L.y, 0, 100, 55), size: num(L.size, 8, 92, kind === 'figure' ? 55 : 30) };
  for (const k of ['at', 'out']) if (str(L[k], 30)) o[k] = str(L[k], 30);
  if (cat.motions.includes(L.enter)) o.enter = L.enter;
  if (cat.loops.includes(L.loop) && L.loop !== 'none') o.loop = L.loop;
  if (num(L.rotate, -180, 180, 0)) o.rotate = num(L.rotate, -180, 180, 0);
  if (L.move && typeof L.move === 'object') {
    o.move = { x: num(L.move.x, -10, 110, o.x), y: num(L.move.y, -10, 110, o.y), scale: num(L.move.scale, 0.2, 3, 1), rotate: num(L.move.rotate, -360, 360, 0), dur: num(L.move.dur, 0.2, 4, 0.8) };
    if (str(L.move.at, 30)) o.move.at = str(L.move.at, 30);
  }
  const pose = () => { o.pose = oneOf(L.pose, cat.poses, 'standing'); o.expression = oneOf(L.expression, cat.expressions, 'neutral'); if (L.flip) o.flip = true; };
  const picture = () => {
    const shapes = cleanShapes(L.shapes);
    const src = cleanSrc(L.src);
    if (src) o.src = src;
    else if (shapes) { o.shapes = shapes; o.name = str(L.name, 30) || 'drawing'; }
    else if (cat.props.includes(L.name) || cat.art.includes(L.name)) o.name = L.name;
    else { fixes.push(`${id}: no picture called "${str(L.name, 30)}"`); return false; }
    return true;
  };
  if (kind === 'figure') { pose(); if (L.talk) o.talk = true; }
  else if (kind === 'text') { o.text = str(L.text, 60); if (!o.text) return null; if (L.big) o.big = true; }
  else if (kind === 'swarm') {
    if (L.name === 'figure') { o.name = 'figure'; pose(); } else if (!picture()) return null;
    o.n = Math.round(num(L.n, 2, 24, 9));
    o.item_size = num(L.item_size, 5, 25, 11);
    o.from = oneOf(L.from, cat.patterns, 'scatter');
    o.to = oneOf(L.to, cat.patterns, o.from);
    if (str(L.cue, 30)) o.cue = str(L.cue, 30);
    if (L.links) o.links = true;
    if (L.drift === false) o.drift = false;
  } else {
    if (!picture()) return null;
    if (L.flip) o.flip = true;
    if (str(L.label, 24)) o.label = str(L.label, 24);
    if (o.name === 'speech_bubble' && str(L.text, 60)) o.text = str(L.text, 60);
  }
  return o;
}

/**
 * Keep a layer inside the frame: its centre moves in until the whole object fits.
 * Size is a % of the frame width; the stage is about 940 x 1100 px, so a 30% object
 * (~324 px) needs its centre at least ~17 units from the left and right edges.
 */
function keepInside(o, fixes, id) {
  if (o.kind === 'swarm' || o.kind === 'text') return o;
  const halfX = Math.min(50, (o.size / 2) * (1080 / 940));
  const halfY = Math.min(50, (o.size / 2) * (1080 / 1100) * (o.kind === 'figure' ? 0.98 : 1));
  const x = Math.min(100 - halfX, Math.max(halfX, o.x)), y = Math.min(100, Math.max(halfY, o.y));
  if (Math.abs(x - o.x) > 3 || Math.abs(y - o.y) > 3) fixes.push(`${id}: ${o.name || o.kind} moved inside the frame`);
  return { ...o, x: Math.round(x), y: Math.round(y) };
}

export function cleanComposition(d, cat, fixes, id) {
  const layers = [];
  for (const L of (Array.isArray(d.layers) ? d.layers : []).slice(0, 8)) {
    const o = cleanLayer(L, cat, fixes, id);
    if (!o) continue;
    const placed = keepInside(o, fixes, id);
    // the same picture twice in nearly the same place reads as a mistake (two suns on top of each other)
    if (placed.name && layers.some((q) => q.name === placed.name && q.kind === placed.kind && !q.at && !placed.at && Math.hypot(q.x - placed.x, q.y - placed.y) < 15)) {
      fixes.push(`${id}: duplicate ${placed.name} dropped`);
      continue;
    }
    layers.push(placed);
  }
  return { ...(str(d.headline, 50) ? { headline: str(d.headline, 50) } : {}), layers };
}
