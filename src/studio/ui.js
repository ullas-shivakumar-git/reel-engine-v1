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
  $('info').textContent = `${done} of ${v.shots.length} shots approved. ${v.draft ? 'Estimated timing until you record.' : 'Timed to your recording.'} ${v.ai ? `AI requests ${v.calls} of ${v.maxCalls}.` : 'No AI key.'}`;
  $('undo').disabled = !v.canUndo;
  $('build').disabled = Boolean(v.build?.running);
  $('finish').disabled = !v.ai;
  $('editline').disabled = v.recorded;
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

  $('strip').replaceChildren(...v.shots.map((x, i) => {
    const text = v.beats.find((q) => q.id === x.beat_id).text.split(' ').slice(0, 4).join(' ');
    const shown = v.scenes.some((q) => q.uid === x.uid);
    return el('button', {
      className: `sh ${x.status === 'approved' ? 'ok ' : ''}${x.uid === S.uid ? 'now' : ''}`,
      onclick: () => { stop(); S.uid = x.uid; S.layer = null; say(''); draw(); },
    }, `${i + 1}. ${text}`, el('span', { textContent: !shown ? 'No room, not shown' : x.status === 'approved' ? 'Approved' : x.at ? `From "${x.at}"` : 'Draft' }));
  }));
  $('strip').querySelector('.now')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  edit();
  reload(keep);
}

function edit() {
  const s = shot(), c = S.cat;
  options($('bg'), c.backgrounds, s.bg || 'plain');
  options($('cam'), c.camera, s.camera?.move || (typeof s.camera === 'string' ? s.camera : 'none'));
  const free = s.template === 'composition';
  const layers = free ? s.data.layers || [] : [];
  const keys = Object.keys(s.data || {}).filter((k) => ['string', 'number'].includes(typeof s.data[k]));
  if (free && !keys.includes('headline')) keys.unshift('headline');
  $('texts').replaceChildren(...keys.map((k) => el('label', { className: 'lab', textContent: nice(k) }, el('input', {
    value: s.data[k] ?? '',
    onchange: (e) => {
      const n = copy(shot());
      n.data[k] = typeof n.data[k] === 'number' ? Number(e.target.value) : e.target.value;
      act('update', { shot: n });
    },
  }))));
  $('layers').replaceChildren(...(layers.length ? layers.map((l, i) => el('div', { className: 'layer' },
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

// ---------- controls ----------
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
  if (await act('feedback', { text: $('fb').value, layer: S.layer }, 'Changing the shot')) {
    $('fb').value = '';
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
  say(next ? 'Approved.' : 'Every shot is approved. Record your voice if you have not, then build.');
  S.layer = null;
  draw();
};
$('unl').onclick = () => act('approve', { on: false });
$('undo').onclick = () => { S.layer = null; act('undo'); };
$('finish').onclick = () => act('finish', {}, 'Redrawing the unapproved lines');
$('rm').onclick = () => { S.layer = null; act('remove'); };
$('build').onclick = async () => { if (await act('build')) poll(); };
async function poll() {
  const v = await (await fetch(`/api/${S.id}`)).json();
  if (!v.build) return;
  say(v.build.message, /^(Failed|Stopped)/.test(v.build.message));
  if (v.build.running) return setTimeout(poll, 3000);
  S.v = v;
  draw();
}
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
  draw();
  if (v.build) poll();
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
