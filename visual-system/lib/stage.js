// Backgrounds, camera, and the free-form "composition" template. Pure functions of t.
(function () {
  const AC = window.AC;
  const W = 1080, SAFE = AC.SAFE, Z = AC.ZONES;

  // ---------- backgrounds (pale tints, so ink and captions stay readable) ----------
  let skyIds = 0; // each sky gradient needs its own id in the page
  AC.background = function (root, name) {
    if (!name || name === 'plain') return;
    const svg = AC.svg('svg', { viewBox: '-120 -120 1320 2160', width: 1320, height: 2160, class: 'ac-bg' }, root);
    const rect = (y, h, fill) => AC.svg('rect', { x: -120, y, width: 1320, height: h, fill }, svg);
    const path = (d, fill, stroke = 'none', sw = 6) => AC.svg('path', { d, fill, stroke, 'stroke-width': sw, 'stroke-linecap': 'round' }, svg);
    const G = Z.feetY; // where feet stand
    const blue = 'var(--tint-blue)', green = 'var(--tint-green)', shade = 'var(--paper-shade)', sun = 'var(--tint-sun)', dusk = 'var(--tint-dusk)', soft = 'var(--accent-soft)';
    switch (name) {
      case 'outdoors':
        path(`M-120 ${G - 60}Q150 ${G - 170} 420 ${G - 70}T1200 ${G - 110}V2040H-120Z`, green);
        AC.svg('circle', { cx: 860, cy: 640, r: 90, fill: sun }, svg);
        break;
      case 'water':
        path(`M-120 900Q-50 870 20 900T160 900T300 900T440 900T580 900T720 900T860 900T1000 900T1200 900V2040H-120Z`, blue);
        break;
      case 'underwater': rect(-120, 2160, blue); for (let i = 0; i < 9; i++) AC.svg('circle', { cx: 90 + ((i * 397) % 900), cy: 620 + ((i * 233) % 620), r: 10 + (i % 3) * 8, fill: 'none', stroke: 'var(--paper)', 'stroke-width': 5 }, svg); break;
      case 'cold': rect(-120, 2160, blue); path(`M-120 ${G}H1200V2040H-120Z`, 'var(--paper)'); break;
      case 'warm': rect(-120, 2160, soft); break;
      case 'night':
        rect(-120, 2160, dusk);
        for (let i = 0; i < 26; i++) AC.svg('circle', { cx: (i * 317) % 1080, cy: 240 + ((i * 191) % 900), r: 3 + (i % 3) * 2, fill: 'var(--paper)' }, svg);
        break;
      case 'room': path(`M-120 ${G - 40}H1200V2040H-120Z`, shade); path(`M-120 ${G - 40}H1200`, 'none', 'var(--muted)', 5); break;
      case 'city':
        for (const [x, h, w] of [[-60, 420, 170], [130, 620, 150], [300, 380, 190], [510, 540, 140], [670, 700, 170], [860, 460, 180], [1060, 560, 140]]) AC.svg('rect', { x, y: G - h, width: w, height: h, fill: shade }, svg);
        path(`M-120 ${G}H1200`, 'none', 'var(--muted)', 5);
        break;
      case 'lab':
        for (let x = -120; x <= 1200; x += 90) path(`M${x} -120V2040`, 'none', shade, 3);
        for (let y = -120; y <= 2040; y += 90) path(`M-120 ${y}H1200`, 'none', shade, 3);
        break;
      case 'sky_day':
      case 'sky_sunset': {
        // a sky that fades from deep at the top to pale at the horizon, then plain ground,
        // so captions below the horizon stay on paper and readable
        const id = 'sky' + ++skyIds;
        const grad = AC.svg('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, AC.svg('defs', {}, svg));
        const kind = name === 'sky_day' ? 'day' : 'sunset';
        AC.svg('stop', { offset: '0', 'stop-color': `var(--sky-${kind}-top)` }, grad);
        AC.svg('stop', { offset: '1', 'stop-color': `var(--sky-${kind}-low)` }, grad);
        rect(-120, G + 120, `url(#${id})`);
        path(`M-120 ${G}Q300 ${G - 50} 640 ${G - 10}T1200 ${G - 20}V2040H-120Z`, 'var(--paper)');
        path(`M-120 ${G}Q300 ${G - 50} 640 ${G - 10}T1200 ${G - 20}`, 'none', 'var(--muted)', 5);
        break;
      }
      case 'burst':
        for (let i = 0; i < 16; i += 1) {
          const a = (i / 16) * Math.PI * 2, b = a + Math.PI / 16;
          path(`M540 860L${540 + 2000 * Math.cos(a)} ${860 + 2000 * Math.sin(a)}L${540 + 2000 * Math.cos(b)} ${860 + 2000 * Math.sin(b)}Z`, sun);
        }
        break;
    }
  };

  // ---------- camera ----------
  const px = (x) => SAFE.left + (AC.clamp(x, 0, 100) / 100) * (W - SAFE.left * 2);
  const py = (y) => SAFE.top + (AC.clamp(y, 0, 100) / 100) * (Z.feetY - SAFE.top);
  AC.stageX = px;
  AC.stageY = py;
  AC.camera = function (s) {
    const c = s.camera || {};
    if (!c.move || c.move === 'none') return () => 'none';
    const fx = px(c.x ?? 50), fy = py(c.y ?? 55);
    const end = s.start + s.duration;
    const at = c.at ? AC.cueTime(c.at, s.start, end, s.start) : s.start;
    const zoom = (k) => `translate(${(fx * (1 - k)).toFixed(2)}px,${(fy * (1 - k)).toFixed(2)}px) scale(${k.toFixed(4)})`;
    return (t) => {
      const k = AC.clamp((t - s.start) / s.duration);
      switch (c.move) {
        case 'push_in': return zoom(1 + 0.13 * k);
        case 'pull_out': return zoom(1.13 - 0.13 * k);
        case 'zoom_to': return zoom(1 + 0.75 * AC.progress(t, at, 0.8));
        case 'pan_left': return `translate(${(50 - 100 * k).toFixed(2)}px,0)`;
        case 'pan_right': return `translate(${(-50 + 100 * k).toFixed(2)}px,0)`;
        case 'shake': {
          const d = t - at;
          if (d < 0 || d > 0.6) return 'none';
          const a = 22 * (1 - d / 0.6);
          return `translate(${(a * Math.sin(d * 60)).toFixed(2)}px,${(a * Math.cos(d * 47)).toFixed(2)}px)`;
        }
      }
      return 'none';
    };
  };

  // ---------- swarm: many copies that rearrange on a word ----------
  function rand(seed) {
    let n = seed * 48271 + 11;
    for (let i = 0; i < 20; i++) n = (n * 16807) % 2147483647; // warm up: small seeds start out correlated
    return () => (n = (n * 16807) % 2147483647) / 2147483647;
  }
  function pattern(kind, n, cx, cy, r) {
    const out = [];
    const rnd = rand(n + kind.length);
    if (kind === 'ring') for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI * 2; out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
    else if (kind === 'line') for (let i = 0; i < n; i++) out.push([cx - r + (n === 1 ? r : (2 * r * i) / (n - 1)), cy]);
    else if (kind === 'honeycomb') {
      // vertices of a hexagon sheet: rings of six with an empty middle
      const a = r / 2.65, all = [];
      for (const [q, w] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]) {
        const hx = cx + a * Math.sqrt(3) * (q + w / 2), hy = cy + a * 1.5 * w;
        for (let i = 0; i < 6; i++) { const g = Math.PI / 6 + (i * Math.PI) / 3, p = [hx + a * Math.cos(g), hy + a * Math.sin(g)]; if (!all.some((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < a * 0.3)) all.push(p); }
      }
      return all.slice(0, n);
    } else if (kind === 'grid') { const c = Math.ceil(Math.sqrt(n)), g = (2 * r) / Math.max(1, c - 1); for (let i = 0; i < n; i++) out.push([cx - r + (i % c) * g, cy - r + Math.floor(i / c) * g]); }
    else if (kind === 'pile') { let i = 0, row = 0; const base = Math.ceil((Math.sqrt(8 * n + 1) - 1) / 2), g = (2 * r) / Math.max(1, base); while (i < n) { const m = base - row; for (let k = 0; k < m && i < n; k++, i++) out.push([cx + (k - (m - 1) / 2) * g, cy + r - row * g * 0.85]); row++; } }
    else { // scatter: relaxed random so copies do not sit on each other
      const gap = (r * 1.35) / Math.sqrt(n);
      for (let i = 0; i < n; i++) { let p, tries = 0; do { const a = rnd() * 6.283, q = r * Math.sqrt(rnd()); p = [cx + q * Math.cos(a), cy + q * Math.sin(a)]; } while (tries++ < 400 && out.some((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) < gap)); out.push(p); }
    }
    return out;
  }

  const LOOP = {
    float: (t) => `translateY(${(12 * Math.sin(t * 2.2)).toFixed(2)}px)`,
    sway: (t) => `rotate(${(6 * Math.sin(t * 2)).toFixed(2)}deg)`,
    spin: (t) => `rotate(${((t * 90) % 360).toFixed(2)}deg)`,
    pulse: (t) => `scale(${(1 + 0.06 * Math.sin(t * 4)).toFixed(4)})`,
    shake: (t) => `translateX(${(6 * Math.sin(t * 34)).toFixed(2)}px)`,
  };

  function buildLayer(root, s, L, i) {
    const end = s.start + s.duration;
    const late = s.start + s.duration * 0.65;
    const enterAt = L.at ? AC.cueTime(L.at, s.start, end, Math.min(late, s.start + 0.1 + i * 0.3)) : Math.min(late, s.start + i * 0.22);
    const outAt = L.out ? AC.cueTime(L.out, s.start, end, null) : null;
    const mv = L.move;
    const mvAt = mv ? AC.cueTime(mv.at || '', s.start, end, s.start + s.duration * 0.4) : 0;
    const size = ((L.size || 30) / 100) * W;
    const X = px(L.x ?? 50), Y = py(L.y ?? 55);
    const out = (t, v) => (outAt != null && t > outAt ? v * (1 - AC.progress(t, outAt, AC.DUR.exit)) : v);

    if (L.kind === 'swarm') {
      const box = AC.el('div', 'ac-swarm', root);
      box.dataset.layer = i;
      const n = L.n || 9, r = size / 2;
      const A = pattern(L.from || 'scatter', n, X, Y, r), B = pattern(L.to || L.from || 'scatter', n, X, Y, r);
      const m = Math.min(A.length, B.length);
      const itemPx = ((L.item_size || 11) / 100) * W;
      const svg = L.links ? AC.svg('svg', { width: W, height: 1920 }, box) : null;
      const pairs = [];
      if (svg) {
        let min = Infinity;
        for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) min = Math.min(min, Math.hypot(B[a][0] - B[b][0], B[a][1] - B[b][1]));
        for (let a = 0; a < m; a++) for (let b = a + 1; b < m; b++) if (Math.hypot(B[a][0] - B[b][0], B[a][1] - B[b][1]) < min * 1.15) pairs.push([a, b, AC.svg('line', { stroke: 'var(--accent)', 'stroke-width': AC.tokNum('--line-thin'), 'stroke-linecap': 'round', 'stroke-dasharray': '4 16' }, svg)]);
      }
      const items = A.slice(0, m).map(() => {
        const el = AC.el('div', 'ac-swarm-item', box);
        let up;
        if (L.name === 'figure') { const f = AC.figure({ pose: L.pose || 'standing', expression: L.expression || 'pleased', noIntro: true }, { scale: itemPx / 300 }); el.appendChild(f.el); el.style.width = (460 * itemPx) / 300 + 'px'; el.style.height = 1.5 * itemPx + 'px'; up = (t) => f.update(t, s.start, s.duration); }
        else { const p = AC.prop({ name: L.name, shapes: L.shapes, src: L.src }, { size: itemPx, sceneId: s.id, parent: el }); el.style.width = el.style.height = itemPx + 'px'; up = (t, at) => p.update(t, at, L.enter || 'pop'); }
        return { el, up, w: L.name === 'figure' ? (460 * itemPx) / 300 : itemPx, h: L.name === 'figure' ? 1.5 * itemPx : itemPx };
      });
      const turn = L.cue ? AC.cueTime(L.cue, s.start, end, s.start + s.duration * 0.45) : s.start + s.duration * 0.45;
      return (t) => {
        const k = L.to && L.to !== L.from ? AC.progress(t, turn, 1.1) : 1;
        const j = L.drift === false ? 0 : 16 * (L.to && L.to !== L.from ? 1 - k * 0.85 : 0.5);
        const P = items.map((_, q) => [AC.lerp(A[q][0], B[q][0], k) + j * Math.sin(t * 2.1 + q * 1.7), AC.lerp(A[q][1], B[q][1], k) + j * Math.cos(t * 1.8 + q * 2.3)]);
        items.forEach((it, q) => {
          it.el.style.transform = `translate(${(P[q][0] - it.w / 2).toFixed(2)}px,${(P[q][1] - it.h / 2).toFixed(2)}px)`;
          it.up(t, enterAt + q * 0.04);
        });
        for (const [a, b, ln] of pairs) {
          ln.setAttribute('x1', P[a][0]); ln.setAttribute('y1', P[a][1]); ln.setAttribute('x2', P[b][0]); ln.setAttribute('y2', P[b][1]);
          ln.setAttribute('opacity', AC.progress(t, turn + 0.7, 0.5));
        }
        box.style.opacity = out(t, t >= enterAt ? 1 : 0);
      };
    }

    let host, inner, up, w = size, h = size;
    if (L.kind === 'text') {
      // text stays on the steady layer and inside the safe area
      w = Math.min(size, W - SAFE.left - SAFE.right);
      h = L.big ? 240 : 150;
      const cx = Math.min(Math.max(X, SAFE.left + w / 2), W - SAFE.right - w / 2);
      const cy = Math.min(Math.max(Y, SAFE.top + h / 2), Z.feetY - h / 2);
      host = AC.el('div', 'ac-layer', root.hud || root);
      Object.assign(host.style, { left: cx - w / 2 + 'px', top: cy - h / 2 + 'px', width: w + 'px', height: h + 'px' });
      inner = AC.text(host, { text: L.text || '', left: 0, top: 0, width: w, height: h, size: AC.tokNum(L.big ? '--type-title' : '--type-body'), sceneId: s.id, cls: 'ac-label' });
      up = (t) => AC.applyMotion(inner, L.enter || 'pop', t, enterAt);
    } else {
      if (L.kind === 'figure') h = (450 / 460) * size;
      host = AC.el('div', 'ac-layer', root);
      Object.assign(host.style, { left: X - w / 2 + 'px', top: Y - h / 2 + 'px', width: w + 'px', height: h + 'px' });
      if (L.kind === 'figure') {
        const f = AC.figure({ pose: L.pose, expression: L.expression, flip: L.flip, talk: L.talk }, { scale: size / 460 });
        inner = AC.el('div', '', host);
        inner.appendChild(f.el);
        up = (t) => { AC.applyMotion(inner, L.enter || 'slide_up', t, enterAt); f.update(t, s.start, s.duration); };
      } else {
        const p = AC.prop({ name: L.name, shapes: L.shapes, src: L.src, label: L.label, text: L.text }, { size, sceneId: s.id, parent: host });
        up = (t) => p.update(t, enterAt, L.enter || 'pop');
      }
    }
    host.dataset.layer = i;
    const loop = LOOP[L.loop];
    return (t) => {
      up(t);
      const k = mv ? AC.progress(t, mvAt, AC.clamp(mv.dur || 0.8, 0.2, 4)) : 0;
      const tr = [];
      if (mv) {
        const dx = ((mv.x ?? L.x ?? 50) - (L.x ?? 50)) / 100 * (W - SAFE.left * 2), dy = ((mv.y ?? L.y ?? 55) - (L.y ?? 55)) / 100 * (Z.feetY - SAFE.top);
        tr.push(`translate(${(dx * k).toFixed(2)}px,${(dy * k).toFixed(2)}px)`, `rotate(${((mv.rotate || 0) * k).toFixed(2)}deg)`, `scale(${AC.lerp(1, mv.scale ?? 1, k).toFixed(4)})`);
      }
      if (L.flip && L.kind !== 'figure') tr.push('scaleX(-1)');
      if (L.rotate) tr.push(`rotate(${L.rotate}deg)`);
      if (loop) tr.push(loop(t - s.start));
      host.style.transform = tr.join(' ') || 'none';
      host.style.opacity = out(t, 1);
    };
  }

  AC.templates.composition = function (root, s) {
    const d = s.data || {};
    const head = AC.headline(root, s, d.headline);
    const ups = (d.layers || []).map((L, i) => buildLayer(root, s, L, i));
    return (t) => {
      head(t);
      for (const u of ups) u(t);
    };
  };
})();
