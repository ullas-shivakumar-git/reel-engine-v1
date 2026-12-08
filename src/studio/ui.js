// Studio page logic. The server owns the board; this draws it and sends changes.
const $ = (id) => document.getElementById(id);
const S = { v: null, cat: null, id: null, uid: null, layer: null, busy: false, playing: null };
let loaded = null, audio = null;

const nice = (x) => String(x).replace(/_/g, ' ');
const copy = (o) => JSON.parse(JSON.stringify(o));
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
function options(sel, list, cur) {
  sel.replaceChildren(...list.map((x) => el('option', { value: Array.isArray(x) ? x[0] : x, textContent: nice(Array.isArray(x) ? x[1] : x) })));
  if (cur !== undefined) sel.value = cur;
}
function say(msg, err) {
  $('say').textContent = msg || '';
  $('say').className = err ? 'err' : '';
}
const shot = () => S.v.shots.find((s) => s.uid === S.uid);
const scene = () => S.v.scenes.find((s) => s.uid === S.uid);
const beat = () => S.v.beats.find((b) => b.id === shot().beat_id);

// ---------- talking to the server ----------
async function call(action, data = {}, wait) {
  if (S.busy) return null;
  S.busy = true;
  document.body.style.cursor = 'progress';
  if (wait) say(wait);
  try {
    const r = await fetch(`/api/${S.id}/${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-studio': '1' }, body: JSON.stringify({ uid: S.uid, ...data }) });
    const j = await r.json();
    if (!r.ok) throw Error(j.error);
    S.v = j.view;
    say(j.say);
    return j;
  } catch (e) {
    say(e.message, true);
    return null;
  } finally {
    S.busy = false;
    document.body.style.cursor = '';
  }
}
async function act(action, data, wait) {
  stop();
  const keep = $('t').value, was = S.v.shots.findIndex((s) => s.uid === S.uid);
  const r = await call(action, data, wait);
  if (r) {
    if (!shot()) { S.uid = S.v.shots[Math.max(0, Math.min(was, S.v.shots.length) - 1)].uid; S.layer = null; }
    draw(keep);
  }
  return r;
}

// ---------- preview ----------
const fit = (frame, width) => { frame.style.transform = `scale(${width / 1080})`; };
function reload(keep) {
  loaded = new Promise((ok) => {
    const f = $('pv');
    f.onload = async () => {
      await f.contentWindow.__ready;
      wire();
      seek(keep);
      ok();
    };
    f.src = `/preview/${S.id}?v=${S.v.v}`;
  });
}
function seek(k) {
  if (k !== undefined) $('t').value = k;
  const s = scene(), w = $('pv').contentWindow;
  if (s && w.__seek) w.__seek(s.start + ((s.duration * $('t').value) / 1000) * 0.999);
  $('clock').textContent = s ? `${(($('t').value / 1000) * s.duration).toFixed(1)} of ${s.duration.toFixed(1)} s` : '';
}
/** Drag objects inside the preview. */
function wire() {
  const d = $('pv').contentDocument;
  let g = null;
  d.addEventListener('pointerdown', (e) => {
    const t = e.target.closest('[data-layer]');
    if (!t || shot().status === 'approved' || shot().template !== 'composition') return;
    S.layer = Number(t.dataset.layer);
    g = { t, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
    e.preventDefault();
  });
  d.addEventListener('pointermove', (e) => {
    if (!g) return;
    g.dx = e.clientX - g.x;
    g.dy = e.clientY - g.y;
    g.t.style.translate = `${g.dx}px ${g.dy}px`;
  });
  d.addEventListener('pointerup', () => {
    if (!g) return;
    const { dx, dy } = g;
    g = null;
    if (Math.hypot(dx, dy) < 6) return edit();
    const n = copy(shot()), L = n.data.layers[S.layer];
    const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));
    const ax = (dx / 940) * 100, ay = (dy / 1100) * 100; // the stage is 940 x 1100 px
    L.x = clamp((L.x ?? 50) + ax);
    L.y = clamp((L.y ?? 55) + ay);
    if (L.move) {
      if (L.move.x != null) L.move.x = Math.round(L.move.x + ax);
      if (L.move.y != null) L.move.y = Math.round(L.move.y + ay);
    }
    act('update', { shot: n });
  });
}
function stop() {
  cancelAnimationFrame(S.playing);
  S.playing = null;
  if (audio) audio.pause();
  audio = null;
}
async function play(all) {
  stop();
  await loaded;
  const s = scene();
  if (!s && !all) return;
  const from = all ? 0 : s.start, to = all ? S.v.total : s.start + s.duration - 0.03, t0 = performance.now();
  if (S.v.audio) {
    audio = new Audio(`/audio/${S.id}`);
    audio.currentTime = from;
    audio.play().catch(() => {});
  }
  const step = () => {
    const t = audio && !audio.paused && audio.currentTime >= from ? audio.currentTime : from + (performance.now() - t0) / 1000;
    if (t >= to) return stop();
    $('pv').contentWindow.__seek?.(t);
    if (!all) $('t').value = ((t - s.start) / s.duration) * 1000;
    $('clock').textContent = `${t.toFixed(1)} s`;
    S.playing = requestAnimationFrame(step);
  };
  S.playing = requestAnimationFrame(step);
}

// ---------- drawing the page ----------
function draw(keep = 850) {
  const v = S.v, s = shot(), b = beat(), sc = scene();
  const done = v.shots.filter((x) => x.status === 'approved').length;
  const timing = v.draft ? 'Estimated timing (no voice yet).' : v.flow.ai_voice ? 'Timed to the AI voice.' : 'Timed to your recording.';
  $('info').textContent = `${done} of ${v.shots.length} shots approved. ${timing} ${v.planned ? '' : 'Rough draft: plan the shots after the voice. '}${v.ai ? `AI requests ${v.calls} of ${v.maxCalls}.` : 'No AI key.'}`;
  $('undo').disabled = !v.canUndo;
  $('finish').disabled = !v.ai;
  $('editline').disabled = v.recorded;
  drawSteps();
  drawReview();
  const locked = s.status === 'approved';
  $('ed').disabled = locked;
  for (const i of ['rm', 'cont', 'jump', 'send']) $(i).disabled = locked;
  $('ap').hidden = locked;
  $('unl').hidden = !locked;

  // the line, with the words that trigger something underlined
  $('bid').textContent = s.beat_id.slice(1);
  const cues = new Set();
  JSON.stringify(s.data || {}, (k, x) => {
    if (['at', 'out', 'cue'].includes(k) && typeof x === 'string') for (const w of x.toLowerCase().split(/\W+/)) if (w) cues.add(w);
    return x;
  });
  $('words').replaceChildren(...v.words.filter((w) => w.start >= b.start - 0.05 && w.start < b.end).map((w) => {
    const bare = w.w.replace(/[^\w'-]/g, '');
    const inside = sc && w.start >= sc.start - 0.02 && w.start < sc.start + sc.duration;
    return el('button', {
      textContent: `${w.w} `, title: 'Cut to a new shot here',
      className: `${cues.has(bare.toLowerCase()) ? 'cue ' : ''}${inside ? '' : 'off'}`,
      onclick: async () => {
        const r = await call('split', { at: bare });
        if (!r) return;
        S.uid = r.uid;
        S.layer = null;
        draw(300);
      },
    });
  }));

  const list = v.ideas?.uid === S.uid ? v.ideas.list : [];
  $('ideas').replaceChildren(...list.map((x, n) => {
    const f = el('iframe', { title: x.title, tabIndex: -1 });
    const frame = el('div', { className: 'frame' }, f);
    f.onload = async () => {
      await f.contentWindow.__ready;
      fit(f, frame.clientWidth);
      const sn = scene();
      if (sn) f.contentWindow.__seek(sn.start + sn.duration * 0.85);
    };
    f.src = `/preview/${S.id}?idea=${n}&v=${v.v}`;
    return el('button', { className: 'idea', onclick: async () => { S.layer = null; if (await act('use', { n })) play(false); } }, frame, el('b', { textContent: x.title }), el('span', { textContent: x.why }));
  }));

  // shots with open review notes on their line get a mark, so problems are visible from the strip
  const flagged = new Set(openNotes().map((n) => n.beat));
  $('strip').replaceChildren(...v.shots.map((x, i) => {
    const text = v.beats.find((q) => q.id === x.beat_id).text.split(' ').slice(0, 4).join(' ');
    const shown = v.scenes.some((q) => q.uid === x.uid);
    return el('button', {
      className: `sh ${x.status === 'approved' ? 'ok ' : ''}${x.uid === S.uid ? 'now' : ''}`,
      onclick: () => { stop(); S.uid = x.uid; S.layer = null; say(''); draw(); },
    }, `${i + 1}. ${text}`, el('span', {}, !shown ? 'No room, not shown' : x.status === 'approved' ? 'Approved' : x.at ? `From "${x.at}"` : 'Draft', flagged.has(x.beat_id) ? el('i', { textContent: ' · notes' }) : ''));
  }));
  $('strip').querySelector('.now')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  edit();
  reload(keep);
}

function edit() {
  const s = shot(), c = S.cat;
  options($('bg'), c.backgrounds, s.bg || 'plain');
  options($('cam'), c.camera, s.camera?.move || (typeof s.camera === 'string' ? s.camera : 'none'));
  // the picture type: scene kits first, then the other templates
  const kitNames = Object.keys(c.kits || {});
  const others = Object.keys(c.templates).filter((t) => !kitNames.includes(t));
  options($('tpl'), [...kitNames.map((k) => [k, `kit: ${k}`]), ...others.map((t) => [t, t])], s.template);
  $('tpluse').textContent = c.templates[s.template]?.use || '';
  const isKit = kitNames.includes(s.template);
  $('kit').replaceChildren(...(isKit ? kitForm(c.kits[s.template].params) : []));
  const free = s.template === 'composition';
  const layers = free ? s.data.layers || [] : [];
  const keys = isKit ? [] : Object.keys(s.data || {}).filter((k) => ['string', 'number'].includes(typeof s.data[k]));
  if (free && !keys.includes('headline')) keys.unshift('headline');
  $('texts').replaceChildren(...keys.map((k) => el('label', { className: 'lab', textContent: nice(k) }, el('input', {
    value: s.data[k] ?? '',
    onchange: (e) => {
      const n = copy(shot());
      n.data[k] = typeof n.data[k] === 'number' ? Number(e.target.value) : e.target.value;
      act('update', { shot: n });
    },
  }))));
  $('layers').replaceChildren(...(isKit ? [el('p', { className: 'dim', textContent: 'A scene kit draws itself from the settings above. Adding an object turns it into a free layout.' })] : layers.length ? layers.map((l, i) => el('div', { className: 'layer' },
    el('button', { className: S.layer === i ? 'on' : '', textContent: nice(l.text || l.label || l.name || l.src || l.pose || l.kind) + (l.kind === 'swarm' ? ` x${l.n || 9}` : ''), onclick: () => { S.layer = i; edit(); } }),
    el('button', {
      textContent: 'Remove',
      onclick: () => {
        if (layers.length < 2) return say('A shot needs at least one object.', true);
        const n = copy(shot());
        n.data.layers.splice(i, 1);
        S.layer = null;
        act('update', { shot: n });
      },
    }))) : [el('p', { className: 'dim', textContent: `This is a "${nice(s.template)}" shot. Adding an object turns it into a free layout.` })]));
  const l = layers[S.layer];
  $('lay').hidden = !l;
  if (!l) return;
  $('sz').value = l.size || 30;
  options($('loop'), c.loops, l.loop || 'none');
  options($('ent'), c.motions, l.enter || 'pop');
  const ws = [...new Set(beat().text.split(/\s+/).map((w) => w.replace(/[^\w'-]/g, '')).filter((w) => w.length > 2))];
  if (l.at && !ws.includes(l.at)) ws.unshift(l.at);
  options($('at'), [['', 'at the start'], ...ws.map((w) => [w, w])], l.at || '');
}

// ---------- scene kit settings: one field per setting in visual-system/kits/kits.json ----------
const SWATCH = { white: '#fff3c4', red: '#e5383b', orange: '#f28c28', yellow: '#f2c418', green: '#3aa856', blue: '#2f6fe0', violet: '#8a4fd8', ink: '#1d1d22', accent: '#ff5a36', muted: '#8b8a90' };
const lineWords = () => [...new Set(beat().text.split(/\s+/).map((w) => w.replace(/[^\w'-]/g, '')).filter((w) => w.length > 2))];

/**
 * The form for a kit's settings. It edits one copy of the settings (`data`); every change
 * saves the whole copy, and the page redraws from what the server cleaned.
 */
function kitForm(schema) {
  const data = copy(scene()?.data || shot().data || {}); // the cleaned settings, defaults filled in
  const save = () => act('update', { shot: { ...copy(shot()), data } });
  return Object.entries(schema).map(([key, spec]) => field(key, spec, data, key, save));
}

/** Defaults for a new list item: each field's own default, if it has one. */
const itemDefaults = (item) => Object.fromEntries(Object.entries(item).filter(([, sp]) => sp.default !== undefined).map(([k, sp]) => [k, copy(sp.default)]));

function field(label, spec, obj, key, save) {
  const v = obj[key];
  const wrap = (input) => el('label', { className: 'lab', textContent: nice(label) }, input);
  const change = (val) => {
    if (val === '' || val == null || Number.isNaN(val)) delete obj[key];
    else obj[key] = val;
    save();
  };
  const select = (list, cur) => {
    const sel = el('select');
    options(sel, list, cur);
    sel.onchange = (e) => change(e.target.value);
    return sel;
  };
  switch (spec.type) {
    case 'text':
      return wrap(el('input', { value: v ?? '', maxLength: spec.max, placeholder: 'empty (wrap one word in *stars* for colour)', onchange: (e) => change(e.target.value.trim()) }));
    case 'word': {
      // the moment it happens: a word of this line, or automatic timing
      const words = lineWords();
      return wrap(select([['', 'automatic'], ...(v && !words.includes(v) ? [v] : []), ...words].map((w) => (Array.isArray(w) ? w : [w, w])), v || ''));
    }
    case 'color': {
      const sel = select(S.cat.kit_colors || Object.keys(SWATCH), v);
      sel.style.borderLeft = `16px solid ${SWATCH[v] || '#888'}`;
      return wrap(sel);
    }
    case 'choice':
      return wrap(select(spec.of, v));
    case 'number':
      return wrap(el('input', { type: 'number', min: spec.min, max: spec.max, step: 'any', value: v ?? '', onchange: (e) => change(Number(e.target.value)) }));
    case 'bool':
      return wrap(el('input', { type: 'checkbox', checked: Boolean(v), style: 'width:auto;min-height:0', onchange: (e) => change(e.target.checked) }));
    case 'art':
      return wrap(select([...(spec.none ? ['none'] : []), ...(spec.figure ? ['figure'] : []), ...(spec.extra || []), ...S.cat.art, ...S.cat.props.filter((p) => p !== 'speech_bubble')], v || 'none'));
    case 'group': {
      const inner = obj[key] || (obj[key] = {});
      return el('div', { className: 'kf' }, el('p', { className: 'lab', textContent: nice(label) }), ...Object.entries(spec.item).map(([k, sp]) => field(k, sp, inner, k, save)));
    }
    case 'list': {
      const list = obj[key] || (obj[key] = []);
      const box = el('div', { className: 'kf' }, el('p', { className: 'lab', textContent: `${nice(label)}: ${list.length} of up to ${spec.max}` }));
      list.forEach((item, i) => {
        const remove = list.length > (spec.min || 0) ? el('button', { textContent: `Remove ${i + 1}`, onclick: () => { list.splice(i, 1); save(); } }) : '';
        box.append(el('div', { className: 'kf' }, el('p', { className: 'dim', textContent: `${i + 1}.` }), ...Object.entries(spec.item).map(([k, sp]) => field(k, sp, item, k, save)), remove));
      });
      if (list.length < spec.max) box.append(el('button', { textContent: 'Add one', onclick: () => { list.push(list.length ? copy(list.at(-1)) : itemDefaults(spec.item)); save(); } }));
      return box;
    }
  }
  return '';
}

// ---------- shot sheet: a still of every shot next to its line ----------
function drawSheet() {
  const v = S.v;
  $('sheetgrid').replaceChildren(...v.shots.map((x, i) => {
    const b = v.beats.find((q) => q.id === x.beat_id);
    const sc = v.scenes.find((q) => q.uid === x.uid);
    const f = el('iframe', { title: `Shot ${i + 1}`, tabIndex: -1, loading: 'lazy' });
    const frame = el('div', { className: 'frame' }, f);
    f.onload = async () => {
      await f.contentWindow.__ready;
      fit(f, frame.clientWidth);
      if (sc) f.contentWindow.__seek(sc.start + sc.duration * 0.9); // the finished picture
    };
    f.src = sc ? `/preview/${S.id}?only=${x.uid}&v=${v.v}` : 'about:blank';
    const kind = S.cat.kits?.[x.template] ? `kit: ${x.template}` : x.template;
    return el('button', {
      className: `card${x.status === 'approved' ? ' ok' : ''}`,
      onclick: () => { showSheet(false); stop(); S.uid = x.uid; S.layer = null; say(''); draw(); },
    }, frame, el('b', { textContent: `${i + 1}. ${b.id} · ${kind}${x.status === 'approved' ? ' · approved' : ''}${sc ? '' : ' · no room, not shown'}` }), el('span', { textContent: x.at ? `from "${x.at}": ${b.text}` : b.text }));
  }));
}
/** Show one full-width panel (shot sheet, script, video) in place of the shot editor, or none. */
function showPanel(name) {
  for (const p of ['sheetview', 'scriptview', 'mediaview']) $(p).hidden = p !== name;
  document.querySelector('main').hidden = Boolean(name);
  $('strip').hidden = name === 'scriptview' || name === 'mediaview';
  $('sheet').textContent = name === 'sheetview' ? 'Back to the shot' : 'Shot sheet';
  if (name) stop();
  if (name === 'sheetview') drawSheet();
  if (name === 'scriptview') drawScript();
  if (name !== 'mediaview') $('player').pause?.();
}
const showSheet = (on) => showPanel(on ? 'sheetview' : null);
$('sheet').onclick = () => showSheet($('sheetview').hidden);
for (const b of document.querySelectorAll('.back')) b.onclick = () => showPanel(null);

// ---------- the steps: script → voice → shots → pilot → build → review ----------
const STEP = {
  script: { done: 'Script approved', todo: 'Read and approve the script' },
  voice: { done: 'Voice ready', todo: 'Make the voice' },
  shots: { done: 'Shots planned', todo: 'Plan the shots on the voice' },
  pilot: { done: 'Look approved', todo: 'Make and approve a 20 s pilot' },
  build: { done: 'Video built', todo: 'Build the whole video' },
  review: { done: 'Reviewed', todo: 'Review the video' },
};
function drawSteps() {
  const f = S.v.flow;
  for (const b of document.querySelectorAll('#steps .st')) {
    const k = b.dataset.step;
    b.classList.toggle('done', Boolean(f[k]));
    b.classList.toggle('next', f.next === k);
    b.title = f[k] ? STEP[k].done : STEP[k].todo;
  }
  const j = S.v.job;
  $('job').textContent = j ? j.message : f.next === 'done' ? 'All steps done.' : `Next: ${STEP[f.next].todo.toLowerCase()}.`;
  $('job').className = j && j.ok === false ? 'err' : '';
}
/** Start a long task on the server, then follow it until it finishes. */
async function runJob(action, data = {}) {
  const r = await call(action, data);
  if (r) { drawSteps(); follow(); }
}
async function follow() {
  const r = await fetch(`/api/${S.id}`);
  if (!r.ok) return;
  const v = await r.json();
  const was = S.v.job;
  S.v.job = v.job;
  drawSteps();
  if (v.job?.running) return setTimeout(follow, 2500);
  S.v = v;
  draw();
  // when a task ends, show what it made
  if (v.job?.ok && v.job.kind === 'pilot') showMedia('pilot');
  if (v.job?.ok && v.job.kind === 'build') showMedia('final');
  if (v.job?.kind === 'review') tab('rev');
  if (was?.running) say(v.job?.message || '', v.job?.ok === false);
}
for (const b of document.querySelectorAll('#steps .st')) b.onclick = () => stepClick(b.dataset.step);
function stepClick(k) {
  const f = S.v.flow;
  if (k === 'script') return showPanel('scriptview');
  if (k === 'voice') return f.script ? runJob('voice') : (showPanel('scriptview'), say('Approve the script first.', true));
  if (k === 'shots') return f.voice ? runJob('plan') : say('Make the voice first: shots are planned on the real word times.', true);
  if (k === 'pilot') return !f.shots ? say('Plan the shots first.', true) : f.pilot_made ? showMedia('pilot') : runJob('pilot');
  if (k === 'build') return f.build ? showMedia('final') : runJob('build');
  if (k === 'review') { showPanel(null); tab('rev'); }
}

// step 1: the whole script, line by line, with the spoken-check notes
function drawScript() {
  const v = S.v, sc = v.script;
  const notesFor = (id) => v.review.notes.filter((n) => n.beat === id && n.gate === 'R2' && n.status === 'open');
  $('scriptlines').replaceChildren(
    ...(sc.facts.length ? [el('p', { className: 'dim', textContent: `Facts it relies on: ${sc.facts.map((f) => f.fact).join(' · ')}` })] : []),
    ...sc.beats.map((b) => {
      const box = el('div', { className: 'line' },
        el('span', { className: 'role', textContent: `${b.id} · ${b.role}` }),
        el('p', { textContent: b.text }),
        b.visual ? el('p', { className: 'pic', textContent: `Picture idea: ${b.visual}` }) : '',
        b.drawable ? '' : el('p', { className: 'gap', textContent: 'The storyboard could not draw this with the arsenal (a missing kit).' }),
        ...notesFor(b.id).map((n) => el('p', { className: 'gap', textContent: `Note: ${n.issue}${n.fix_hint ? ` → ${n.fix_hint}` : ''}` })));
      if (!v.recorded) {
        const area = el('textarea', { rows: 2, value: b.text, hidden: true });
        const save = el('button', { textContent: 'Save', hidden: true, onclick: async () => { if (await call('line', { beat_id: b.id, text: area.value })) drawScript(); } });
        const edit = el('button', { textContent: 'Reword', onclick: () => { area.hidden = save.hidden = false; edit.hidden = true; area.focus(); } });
        box.append(area, el('div', { className: 'row' }, edit, save));
      }
      return box;
    }));
  $('approvescript').hidden = Boolean(sc.approved_at) || v.recorded;
  $('unapprovescript').hidden = !sc.approved_at || v.flow.voice;
}
$('approvescript').onclick = async () => { if (await call('approve_script', { on: true })) { drawScript(); drawSteps(); } };
$('unapprovescript').onclick = async () => { if (await call('approve_script', { on: false })) { drawScript(); drawSteps(); } };

// the pilot and the finished video
function showMedia(kind) {
  showPanel('mediaview');
  const pilot = kind === 'pilot';
  $('mediatitle').textContent = pilot ? 'Step 4 · The pilot (first ~20 seconds)' : 'Step 5 · The finished video';
  $('mediahelp').textContent = pilot ? 'Watch it with sound. If the look, timing and sound are right, approve it and build the whole video. If not, go back and change the shots.' : 'This is what gets published. Next: run the review (step 6).';
  $('player').src = `/media/${S.id}/${pilot ? 'pilot' : 'final'}.mp4?t=${Date.now()}`;
  $('approvepilot').hidden = !pilot || S.v.flow.pilot;
  $('remake').textContent = pilot ? 'Make a new pilot' : 'Build again';
  $('remake').onclick = () => { showPanel(null); runJob(pilot ? 'pilot' : 'build'); };
}
$('approvepilot').onclick = async () => { if (await call('approve_pilot', { on: true })) { drawSteps(); showMedia('pilot'); } };

// ---------- right panel: Settings / Chat / Review ----------
function tab(name) {
  for (const b of document.querySelectorAll('.tabs button')) b.classList.toggle('on', b.dataset.tab === name);
  for (const t of ['set', 'chat', 'rev']) $(`tab-${t}`).hidden = t !== name;
}
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => tab(b.dataset.tab);
const chatLine = (who, text) => { if (text) { $('chatlog').append(el('p', { className: who, textContent: `${who === 'me' ? 'You' : 'AI'}: ${text}` })); $('chatlog').scrollTop = 1e6; } };

const openNotes = () => (S.v?.review?.notes || []).filter((n) => n.status === 'open');
const SEV = { block: 'Must fix', fix: 'Fix', polish: 'Polish' };
/** Go to the moment a note points at: the shot of its line, at its time. */
function goTo(n) {
  const sc = S.v.scenes.filter((x) => x.beat_id === n.beat);
  const at = n.at ?? sc[0]?.start;
  const hit = sc.find((x) => at >= x.start && at < x.start + x.duration) || sc[0];
  if (!hit) return;
  showPanel(null);
  S.uid = hit.uid;
  S.layer = null;
  draw(Math.round(((Math.max(hit.start, Math.min(at, hit.start + hit.duration)) - hit.start) / hit.duration) * 1000));
  tab('rev');
}
function drawReview() {
  const v = S.v, all = v.review?.notes || [];
  const list = $('revall').checked ? all : all.filter((n) => n.status === 'open');
  $('revn').textContent = openNotes().length ? `(${openNotes().length})` : '';
  $('notes').replaceChildren(...(list.length ? list.map((n) => {
    const reason = el('input', { placeholder: 'Why is it wrong? (teaches the reviewer)', hidden: true });
    const box = el('div', { className: `note ${n.severity}${n.status !== 'open' ? ' done' : ''}` },
      el('div', { className: 'meta', textContent: `${SEV[n.severity]} · ${n.gate} · ${n.beat || 'whole video'}${n.at != null ? ` · ${n.at.toFixed(1)} s` : ''} · ${n.by}${n.status !== 'open' ? ` · ${n.status}${n.dismiss_reason ? `: ${n.dismiss_reason}` : ''}` : ''}` }),
      el('div', { textContent: n.issue }),
      n.evidence ? el('div', { className: 'meta', textContent: n.evidence }) : '',
      n.fix_hint ? el('div', { className: 'meta', textContent: `Fix: ${n.fix_hint}` }) : '');
    const row = el('div', { className: 'row' });
    if (n.beat) row.append(el('button', { textContent: 'Go to', onclick: () => goTo(n) }));
    if (n.status === 'open') {
      if (n.beat && v.ai) row.append(el('button', { textContent: 'Ask AI to fix', onclick: () => askFix(n) }));
      row.append(el('button', { textContent: 'Fixed', onclick: () => noteStatus(n, 'fixed') }));
      const dismiss = el('button', { textContent: 'Dismiss', onclick: () => {
        if (reason.hidden) { reason.hidden = false; reason.focus(); dismiss.textContent = 'Dismiss with this reason'; } else noteStatus(n, 'dismissed', reason.value);
      } });
      row.append(dismiss);
    } else row.append(el('button', { textContent: 'Reopen', onclick: () => noteStatus(n, 'open') }));
    box.append(row, reason);
    return box;
  }) : [el('p', { className: 'dim', textContent: all.length ? 'No open notes.' : 'No review yet. Run it after planning the shots, and again after building.' })]));
  drawViewer();
  drawDescriber();
}
$('revall').onchange = drawReview;
$('runrev').onclick = () => runJob('review', { ai: $('revai').checked });
async function noteStatus(n, status, reason) {
  if (await call('note', { id: n.id, status, reason })) drawReview();
}
/** A note with a beat goes to the AI as feedback on that line's shot; the note is then marked fixed. */
async function askFix(n) {
  const sc = S.v.scenes.find((x) => x.beat_id === n.beat && (n.at == null || (n.at >= x.start && n.at < x.start + x.duration))) || S.v.scenes.find((x) => x.beat_id === n.beat);
  const target = sc && S.v.shots.find((x) => x.uid === sc.uid);
  if (!target) return say('That line has no shot to change.', true);
  if (target.status === 'approved') return say('That shot is approved. Unlock it first.', true);
  S.uid = target.uid;
  const text = `Fix this review note: ${n.issue}.${n.evidence ? ` Evidence: ${n.evidence}.` : ''}${n.fix_hint ? ` Suggested fix: ${n.fix_hint}.` : ''}`;
  chatLine('me', text);
  const r = await act('feedback', { text, layer: null }, 'Fixing it');
  if (r) { chatLine('ai', r.say); await call('note', { id: n.id, status: 'fixed' }); draw(); tab('rev'); }
}
function drawViewer() {
  const vw = S.v.review?.extra?.viewer;
  if (!vw) return $('viewer').replaceChildren();
  const bars = el('div', { className: 'bars' }, ...vw.beats.map((b) => el('div', { className: b.verdict, style: `height:${b.retained}%`, title: `${b.id}: ${b.verdict} (${b.retained}% left) ${b.reason}` })));
  const worst = vw.beats.find((b) => b.verdict === 'gone');
  $('viewer').replaceChildren(
    el('p', { className: 'lab', textContent: `Viewer test${vw.from_video ? '' : ' (from the plan, not the video)'}: predicted viewers left after each line` }), bars,
    el('p', { className: 'dim', textContent: `${vw.first3s.stop ? 'Would stop scrolling' : 'Would scroll past'}: ${vw.first3s.why || '-'}${worst ? ` · Leaves at ${worst.id}: ${worst.reason}` : ''} · Share: ${vw.share.would ? `yes, "${vw.share.say}"` : 'no'}` }));
}
/** The describer: what it saw per line, how well that matches the plan, and your check of it (S4). */
function drawDescriber() {
  const d = S.v.describer;
  if (!d) return $('desc').replaceChildren();
  const a = d.accuracy;
  $('desc').replaceChildren(
    el('p', { className: 'lab', textContent: `Describer (watched the video): lines confirmed ${a.beats_confirmed ?? '-'}%, labels seen ${a.label_recall ?? '-'}%, pictures seen ${a.art_recall ?? '-'}% · verdict: ${d.verdict}${d.owner_agrees != null ? ` · you agree on ${d.owner_agrees}%` : ''}` }),
    ...d.beats.map((b) => {
      const acc = a.per_beat.find((x) => x.id === b.id);
      const rated = d.ratings[b.id];
      return el('div', { className: 'note polish' },
        el('div', { className: 'meta', textContent: `${b.id}${acc?.confirmed === false ? ' · plan not seen' : ''}${rated === true ? ' · you: right' : rated === false ? ' · you: wrong' : ''}` }),
        el('div', { textContent: `${b.objects.join(', ') || '-'}${b.screen_text.length ? ` · text: ${b.screen_text.join(' | ')}` : ''}` }),
        b.motion ? el('div', { className: 'meta', textContent: b.motion }) : '',
        el('div', { className: 'row' },
          el('button', { textContent: 'Right', onclick: async () => { if (await call('rate', { beat: b.id, right: true })) drawDescriber(); } }),
          el('button', { textContent: 'Wrong', onclick: async () => { if (await call('rate', { beat: b.id, right: false })) drawDescriber(); } })));
    }));
}

// ---------- controls ----------
$('tpl').onchange = (e) => {
  // a new picture type starts from its defaults (the server fills them in)
  const n = copy(shot());
  n.template = e.target.value;
  n.data = n.template === 'composition' ? { layers: [{ kind: 'figure', pose: 'standing', expression: 'neutral', x: 50, y: 72, size: 50 }] } : {};
  S.layer = null;
  act('update', { shot: n });
};
function setLayer(key, val) {
  const n = copy(shot());
  if (val === '' || (key === 'loop' && val === 'none')) delete n.data.layers[S.layer][key];
  else n.data.layers[S.layer][key] = val;
  act('update', { shot: n });
}
$('sz').onchange = (e) => setLayer('size', Number(e.target.value));
$('loop').onchange = (e) => setLayer('loop', e.target.value);
$('at').onchange = (e) => setLayer('at', e.target.value);
$('ent').onchange = (e) => setLayer('enter', e.target.value);
$('bg').onchange = (e) => act('update', { shot: { ...copy(shot()), bg: e.target.value } });
$('cam').onchange = (e) => act('update', { shot: { ...copy(shot()), camera: { move: e.target.value } } });

function addLayer(l) {
  const n = copy(shot()), d = n.data || {};
  if (n.template !== 'composition') {
    n.template = 'composition';
    n.data = { headline: d.headline || d.title || d.text || d.label || '', layers: d.figure ? [{ ...d.figure, kind: 'figure', x: 28, y: 72, size: 48, pose: [].concat(d.figure.pose)[0] }] : [] };
  }
  n.data.layers = n.data.layers || [];
  if (n.data.layers.length >= 8) return say('Eight objects is the limit for one shot.', true);
  n.data.layers.push(l);
  S.layer = n.data.layers.length - 1;
  act('update', { shot: n });
}
$('addb').onclick = () => {
  const [kind, name] = $('add').value.split(':');
  if (kind === 'figure') addLayer({ kind, pose: name, expression: 'neutral', x: 50, y: 72, size: 50 });
  else if (kind === 'text') addLayer({ kind, text: 'new label', x: 50, y: 20, size: 50 });
  else if (kind === 'swarm') addLayer({ kind, name, n: 12, item_size: 13, x: 50, y: 60, size: 60, from: 'scatter', to: 'grid' });
  else addLayer({ kind: 'art', name, x: 60, y: 50, size: 36 });
};
$('file').onchange = (e) => {
  const f = e.target.files[0];
  if (!f) return;
  if (f.size > 8e6) return say('That image is over 8 MB.', true);
  const r = new FileReader();
  r.onload = async () => {
    const j = await call('upload', { name: f.name, data: r.result }, 'Adding your image');
    e.target.value = '';
    if (j) addLayer({ kind: 'image', src: j.src, x: 50, y: 55, size: 50 });
  };
  r.readAsDataURL(f);
};
const askIdeas = (mode) => act('ideas', { mode, note: $('note').value }, 'Thinking of three ideas');
$('cont').onclick = () => askIdeas('continue');
$('jump').onclick = () => askIdeas('jump');
async function send() {
  const text = $('fb').value;
  chatLine('me', text);
  const r = await act('feedback', { text, layer: S.layer }, 'Changing the shot');
  if (r) {
    chatLine('ai', r.say);
    $('fb').value = '';
    tab('chat');
    play(false);
  }
}
$('send').onclick = send;
$('fb').onkeydown = (e) => { if (e.key === 'Enter') send(); };
$('ap').onclick = async () => {
  stop();
  if (!(await call('approve', { on: true }))) return;
  const i = S.v.shots.findIndex((x) => x.uid === S.uid);
  const next = [...S.v.shots.slice(i + 1), ...S.v.shots.slice(0, i)].find((x) => x.status !== 'approved');
  if (next) S.uid = next.uid;
  say(next ? 'Approved.' : 'Every shot is approved. Next: make the pilot (step 4).');
  S.layer = null;
  draw();
};
$('unl').onclick = () => act('approve', { on: false });
$('undo').onclick = () => { S.layer = null; act('undo'); };
$('finish').onclick = () => act('finish', {}, 'Redrawing the unapproved lines');
$('rm').onclick = () => { S.layer = null; act('remove'); };
$('editline').onclick = () => {
  $('lineform').hidden = false;
  $('linetext').value = beat().text;
  $('linetext').focus();
};
$('lineno').onclick = () => { $('lineform').hidden = true; };
$('lineok').onclick = async () => { if (await act('line', { beat_id: shot().beat_id, text: $('linetext').value })) $('lineform').hidden = true; };
$('play').onclick = () => (S.playing ? stop() : play(false));
$('playall').onclick = () => (S.playing ? stop() : play(true));
$('t').oninput = () => { stop(); seek(); };

async function openRun(id) {
  stop();
  const r = await fetch(`/api/${id}`), v = await r.json();
  if (!r.ok) return say(v.error, true);
  Object.assign(S, { id, v, layer: null });
  S.uid = (v.shots.find((s) => s.status !== 'approved') || v.shots[0]).uid;
  say('');
  $('chatlog').replaceChildren();
  showPanel(null);
  draw();
  if (v.job?.running) follow();
  // a new video starts at the step it is on: an unapproved script opens the script
  if (!v.flow.script) showPanel('scriptview');
}
(async () => {
  fit($('pv'), 330);
  const r = await (await fetch('/api/runs')).json();
  S.cat = r.catalog;
  options($('add'), [
    ['text:', 'text label'],
    ...S.cat.poses.map((p) => [`figure:${p}`, `figure, ${p}`]),
    ...[...S.cat.art, ...S.cat.props.filter((p) => p !== 'speech_bubble')].map((a) => [`art:${a}`, a]),
    ...['figure', ...S.cat.art].map((a) => [`swarm:${a}`, `many of: ${a}`]),
  ]);
  if (!r.runs.length) {
    document.querySelector('main').textContent = 'No videos yet. In a terminal run: node src/cli.js new';
    return;
  }
  options($('runs'), r.runs.map((x) => [x.id, `${x.title} (${x.at.slice(0, 10)})`]));
  $('runs').onchange = (e) => openRun(e.target.value);
  openRun(r.runs[0].id);
})();
