// Scene kits: settings are cleaned against visual-system/kits/kits.json, and a shot sheet
// covers the beats it plans so Generation only asks the AI for the rest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kits, cleanKit, kitBrief } from '../src/generation/kits.js';
import { catalog } from '../src/generation/catalog.js';
import { coveredBeats, finaliseScenes } from '../src/generation/scenes.js';

test('every kit has a schema, a drawing file and complete defaults', () => {
  const cat = catalog();
  for (const name of ['flow', 'split', 'zoom_into', 'cause_chain', 'compare_two', 'cycle', 'scale_compare', 'wave', 'transform']) {
    assert.ok(kits()[name], `${name} is loaded`);
    assert.ok(cat.templates[name]?.kit, `${name} is a template`);
    assert.ok(kitBrief([name]).includes(name), `${name} is described to the AI`);
    const d = cleanKit(name, {}, cat);
    assert.ok(Object.keys(d).length > 0, `${name} has defaults`);
  }
});

test('kit settings are cleaned: unknown values dropped, lists capped, text cut at a word', () => {
  const cat = catalog(), fixes = [];
  const d = cleanKit('flow', {
    source: 'dragon', medium: 'lava', style: 'wave', evil: '<script>',
    streams: [...Array(9)].map(() => ({ color: 'plaid', does: 'scatter', label: 'a very long label that keeps going' })),
  }, cat, fixes, 'b2');
  assert.equal(d.source, 'sun', 'an unknown picture falls back to the default');
  assert.equal(d.medium, 'particles', 'an unknown choice falls back to the default');
  assert.equal(d.style, 'wave');
  assert.equal(d.evil, undefined, 'keys outside the schema are dropped');
  assert.equal(d.streams.length, 4, 'lists are capped at their max');
  assert.equal(d.streams[0].color, 'blue', 'an unknown colour falls back to the default');
  assert.ok(d.streams[0].label.length <= 14 && !/\s$/.test(d.streams[0].label) && 'a very long label'.startsWith(d.streams[0].label), `text is cut at a whole word: "${d.streams[0].label}"`);
  assert.ok(fixes.some((f) => /dragon/.test(f)), 'the unknown picture is reported');
});

test('a shot sheet covers its beats; kit shots survive finalising', () => {
  const script = { beats: [{ id: 'b1', role: 'hook', text: 'Ice should sink.' }, { id: 'b2', role: 'body', text: 'Water molecules hold hands when they freeze.' }, { id: 'b3', role: 'cta', text: 'Follow for one thing explained a day.' }] };
  const shots = [
    { beat_id: 'b2', template: 'zoom_into', data: { outer: 'ice_cube', inner: 'molecule', at: 'freeze' } },
    { beat_id: 'b3', template: 'end_card', data: {} },
    { beat_id: 'b1', template: 'composition', data: { layers: [] } }, // empty: does not count
  ];
  assert.deepEqual([...coveredBeats(shots)].sort(), ['b2', 'b3']);
  const timings = { beats: [{ id: 'b1', start: 0, end: 2 }, { id: 'b2', start: 2, end: 6 }, { id: 'b3', start: 6, end: 8 }], words: [{ w: 'freeze', start: 4, end: 4.4 }], total_sec: 8 };
  const { scenes } = finaliseScenes(shots, script, timings, 30);
  const z = scenes.find((s) => s.beat_id === 'b2');
  assert.equal(z.template, 'zoom_into');
  assert.equal(z.data.inner_count, 7, 'defaults are filled in');
  assert.equal(z.data.at, 'freeze');
  assert.ok(scenes.find((s) => s.beat_id === 'b1'), 'a beat without a usable shot still gets the fallback');
});
