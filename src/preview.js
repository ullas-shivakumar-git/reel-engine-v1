// Visual-system gallery: every pose, expression, prop and template rendered to PNG,
// plus a contact sheet. Use it while editing tokens.css or poses.json.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { ROOT, VISUAL_DIR, readJson, ensureDir } from './core/paths.js';
import { composeHtml } from './generation/render.js';
import { ffmpeg } from './core/tools.js';
import { catalog } from './generation/catalog.js';
import { cleanKit } from './generation/kits.js';

export function sampleScenes() {
  const cat = readJson(path.join(VISUAL_DIR, 'catalog.json'));
  const raw = [];
  for (const pose of cat.poses) raw.push({ template: 'figure_scene', name: `pose_${pose}`, data: { headline: pose.replace('_', ' '), figure: { pose, expression: pose === 'surprised' ? 'surprised' : pose === 'confused' ? 'confused' : pose === 'celebrating' ? 'pleased' : 'neutral' } } });
  for (const expression of cat.expressions) raw.push({ template: 'figure_scene', name: `expr_${expression}`, data: { headline: expression, figure: { pose: 'standing', expression } } });
  const props = cat.props;
  for (let i = 0; i < props.length; i += 2)
    raw.push({ template: 'figure_scene', name: `props_${props[i]}`, data: { headline: `${props[i]} + ${props[i + 1] || ''}`, figure: { pose: 'pointing', expression: 'pleased' }, props: [{ name: props[i], position: 'right', label: props[i] }, ...(props[i + 1] ? [{ name: props[i + 1], position: 'top_left', label: props[i + 1] }] : [])] } });
  raw.push({ template: 'title_card', name: 'tpl_title_card', data: { title: 'Why does ice *float*?', subtitle: 'It should sink. It doesn’t.', figure: { pose: 'confused', expression: 'confused' } } });
  raw.push({ template: 'two_figures', name: 'tpl_two_figures', data: { headline: 'Water vs ice', left: { pose: 'standing', expression: 'neutral', label: 'Water' }, right: { pose: 'celebrating', expression: 'pleased', label: 'Ice' }, vs: true } });
  raw.push({ template: 'stat_reveal', name: 'tpl_stat_reveal', data: { value: 9, suffix: '%', label: 'bigger when water freezes', figure: { pose: 'surprised', expression: 'surprised' } } });
  raw.push({ template: 'list_reveal', name: 'tpl_list_reveal', data: { headline: 'Why it matters', items: ['Lakes freeze top-down', 'Fish survive winter', 'Pipes *burst*'] } });
  raw.push({ template: 'speech_bubble', name: 'tpl_speech_bubble', data: { text: 'So it is lighter? Kind of.', figure: { pose: 'pointing', expression: 'pleased' } } });
  raw.push({ template: 'big_text', name: 'tpl_big_text', data: { text: 'Ice is water with more space in it', emphasis: 'space' } });
  raw.push({ template: 'end_card', name: 'tpl_end_card', data: {} });
  // scene kits: one or two samples each, on several topics, cleaned exactly as a real shot is
  const cleanCat = catalog();
  for (const [name, bg, data] of KIT_SAMPLES) raw.push({ template: name, name: `kit_${name}_${raw.length}`, bg, data: cleanKit(name, data, cleanCat), kit: true });
  let t = 0;
  return raw.map((s, i) => {
    const d = s.kit ? 6 : 3;
    const out = { id: `sc${i + 1}`, beat_id: `b${i + 1}`, start: t, duration: d, enter: 'slide_up', exit: 'none', ...s };
    delete out.kit;
    t += d;
    return out;
  });
}

const KIT_SAMPLES = [
  ['flow', 'sky_day', { headline: 'Air *scatters* blue', source: 'sun', medium: 'particles', medium_label: 'air', target: 'figure', target_label: 'you', streams: [{ color: 'red', does: 'through', label: 'red' }, { color: 'blue', does: 'scatter', label: 'blue' }] }],
  ['flow', null, { headline: 'Heat through a wall', source: 'flame', medium: 'wall', target: 'house', style: 'wave', streams: [{ color: 'orange', does: 'absorb', label: 'heat' }, { color: 'blue', does: 'bounce', label: 'cold' }, { color: 'red', does: 'through' }] }],
  ['flow', 'lab', { headline: 'Compressor heats refrigerant', source: 'gear', source_label: 'compressor', medium: 'none', target: 'fridge', target_label: 'condenser coil', style: 'arrow', streams: [{ color: 'red', does: 'through', label: 'hot gas' }] }],
  ['split', null, { headline: 'White is *every* colour', input_label: 'sunlight', splitter: 'prism' }],
  ['split', null, { headline: 'Where a coin goes', input_label: 'one rupee', input_color: 'yellow', splitter: 'coin', style: 'arrow', parts: [{ color: 'green', label: 'farmer' }, { color: 'blue', label: 'truck' }, { color: 'red', label: 'shop' }, { color: 'violet', label: 'tax' }] }],
  ['zoom_into', null, { headline: 'Inside an ice cube', outer: 'ice_cube', outer_label: 'ice', inner: 'molecule', inner_count: 7, inner_label: 'molecules holding hands', inner_motion: 'huddle' }],
  ['cause_chain', null, { headline: 'So the sky is blue', steps: [{ text: 'Sunlight has *every* colour', art: 'sun' }, { text: 'Air bounces blue around', art: 'molecule' }, { text: 'Blue comes from *everywhere*', art: 'eye' }] }],
  ['compare_two', null, { headline: 'Noon vs sunset', left: { title: 'Noon', art: 'sun', note: 'short trip through air', mark: 'check' }, right: { title: 'Sunset', art: 'sun', note: 'long trip, blue is lost', color: 'orange', mark: 'cross' } }],
  ['cycle', 'outdoors', { headline: 'The water cycle', steps: [{ text: 'evaporates', art: 'sun' }, { text: 'condenses', art: 'cloud' }, { text: 'falls', art: 'rain_cloud' }, { text: 'collects', art: 'wave' }] }],
  ['scale_compare', null, { headline: 'How big is the Sun?', mode: 'size', small: 'earth', small_label: 'Earth', big: 'sun', big_label: 'Sun', ratio: 109 }],
  ['scale_compare', null, { headline: 'Cells in one drop', mode: 'count', small: 'cell', small_label: 'one cell', ratio: 64, big_label: 'a tiny drop' }],
  ['wave', null, { headline: 'Short waves, long waves', waves: [{ color: 'blue', length: 'short', label: 'blue: short' }, { color: 'red', length: 'long', label: 'red: long' }] }],
  ['wave', null, { headline: 'Higher pitch', waves: [{ color: 'violet', length: 'long', height: 'big', label: 'a sound' }], change: 'shorter' }],
  ['transform', null, { headline: 'The valve *chills* it', before: { art: 'thermometer', label: 'hot gas', color: 'red' }, stage: 'gear', stage_label: 'valve', after: { art: 'ice_cube', label: 'cold liquid', color: 'blue' }, gauge: 'temperature', gauge_from: 85, gauge_to: 10 }],
  ['transform', 'outdoors', { headline: 'Water becomes ice', before: { art: 'water_drop', label: 'water' }, after: { art: 'ice_cube', label: 'ice' } }],
];

export async function preview() {
  const out = ensureDir(path.join(ROOT, 'preview'));
  const scenes = sampleScenes();
  // a couple of fake words so captions show
  const words = scenes.flatMap((s) => ['this', 'is', AC_name(s.name)].map((w, i) => ({ w, start: s.start + 0.4 + i * 0.3, end: s.start + 0.65 + i * 0.3 })));
  const html = composeHtml(path.join(out, 'preview.html'), { scenes, words, fps: 30 });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1080, height: 1920 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(pathToFileURL(html).href);
  await page.evaluate(() => window.__ready);
  const qc = await page.evaluate(() => window.__qc());
  const files = [];
  for (const s of scenes) {
    await page.evaluate((t) => window.__seek(t), s.start + s.duration - 0.6); // the finished picture
    const f = path.join(out, `${s.name}.png`);
    await page.screenshot({ path: f });
    files.push(f);
  }
  await browser.close();
  // contact sheet, 6 across
  const cols = 6, rows = Math.ceil(files.length / cols);
  const inputs = files.flatMap((f) => ['-i', f]);
  const scaled = files.map((_, i) => `[${i}:v]scale=270:480[s${i}]`).join(';');
  const pads = Array.from({ length: cols * rows - files.length }, (_, k) => `color=c=white:s=270x480:d=1[p${k}]`);
  const tiles = [...files.map((_, i) => `[s${i}]`), ...pads.map((_, k) => `[p${k}]`)];
  const layout = tiles.map((_, i) => `${(i % cols) * 270}_${Math.floor(i / cols) * 480}`).join('|');
  const fc = [scaled, ...pads, `${tiles.join('')}xstack=inputs=${tiles.length}:layout=${layout}[out]`].join(';');
  await ffmpeg([...inputs, '-filter_complex', fc, '-map', '[out]', '-frames:v', '1', path.join(out, 'contact_sheet.png')]);
  fs.writeFileSync(path.join(out, 'qc.json'), JSON.stringify({ page_errors: errs, qc }, null, 2));
  console.log(`preview: ${files.length} frames + contact_sheet.png in ${out}`);
  if (errs.length) console.log('page errors:', errs);
  if (qc.length) console.log('QC:', qc);
}

function AC_name(n) {
  return n.replace(/^(pose|expr|props|tpl)_/, '').replace(/_/g, ' ');
}
