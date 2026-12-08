// Scene templates. Each composes from three slots: figure(s), props, text.
// Scene design fills the slots; it never draws.
(function () {
  const AC = window.AC;
  const W = 1080, H = 1920;
  const safe = { top: AC.tokNum('--safe-top'), bottom: AC.tokNum('--safe-bottom'), left: AC.tokNum('--safe-left'), right: AC.tokNum('--safe-right') };
  const Z = {
    head: { left: safe.left, top: safe.top, width: W - 2 * safe.left, height: 330 },
    stageTop: safe.top + 350,
    feetY: H - safe.bottom - 190,
    caption: { left: safe.left, top: H - safe.bottom - 165, width: W - safe.left - safe.right, height: 165 },
  };
  AC.ZONES = Z;
  AC.SAFE = safe;
  const TYPE = (n) => AC.tokNum('--type-' + n);

  function placeFigure(root, spec, { cx, feetY = Z.feetY, scale = 1.5 }) {
    const f = AC.figure(spec || {}, { scale });
    const wrap = AC.el('div', 'ac-figure-wrap', root);
    const w = 460 * scale, top = feetY - 425 * scale;
    Object.assign(wrap.style, { left: cx - 230 * scale + 'px', top: top + 'px', width: w + 'px', height: 450 * scale + 'px' });
    const shadow = AC.el('div', 'ac-shadow', root);
    Object.assign(shadow.style, { left: cx - 120 * scale + 'px', top: feetY - 6 + 'px', width: 240 * scale + 'px' });
    wrap.appendChild(f.el);
    if (spec && spec.label) {
      AC.text(root, { text: spec.label, left: Math.max(safe.left, cx - 210), top: top - 100, width: 420, height: 110, size: TYPE('body'), cls: 'ac-label' });
    }
    return {
      update(t, s, enter) {
        AC.applyMotion(wrap, enter || 'slide_up', t, s.start);
        shadow.style.opacity = AC.clamp((t - s.start) / AC.DUR.enter) * 0.9;
        f.update(t, s.start, s.duration);
      },
    };
  }

  function headline(root, s, text, opts = {}) {
    if (!text) return () => {};
    const el = AC.text(root.hud || root, { ...Z.head, text, size: opts.size || TYPE('head'), sceneId: s.id, cls: 'ac-headline' });
    return (t) => AC.applyMotion(el, 'slide_up', t, s.start + (opts.delay ?? 0.08));
  }

  function propAt(root, s, spec, i, cx) {
    const pos = spec.position || 'right';
    const size = pos === 'above' ? 190 : 270;
    const centers = {
      right: [765, Z.feetY - 330],
      left: [280, Z.feetY - 330],
      top_right: [765, Z.stageTop + 140],
      top_left: [280, Z.stageTop + 140],
      above: [cx + 170, Z.stageTop + 80],
    };
    const [x, y] = centers[pos] || centers.right;
    const p = AC.prop(spec, { size, sceneId: s.id, parent: root });
    Object.assign(p.el.style, { left: x - size / 2 + 'px', top: y - size / 2 + 'px' });
    const fallback = s.start + 0.35 + i * AC.DUR.stagger;
    const at = Math.min(AC.cueTime(spec.label || spec.text || spec.name, s.start, s.start + s.duration, fallback), s.start + s.duration * 0.6);
    return (t) => p.update(t, at);
  }

  AC.headline = headline;
  const T = (AC.templates = {});

  T.title_card = (root, s) => {
    const d = s.data;
    const title = AC.text(root.hud || root, { left: Z.head.left, top: Z.head.top + 10, width: Z.head.width, height: d.subtitle ? 330 : 420, text: d.title, size: TYPE('title'), sceneId: s.id, cls: 'ac-title' });
    const sub = d.subtitle
      ? AC.text(root.hud || root, { left: Z.head.left, top: Z.head.top + 350, width: Z.head.width, height: 120, text: d.subtitle, size: TYPE('body'), sceneId: s.id, cls: 'ac-sub' })
      : null;
    const fig = d.figure ? placeFigure(root, d.figure, { cx: 540, scale: 1.3 }) : null;
    return (t) => {
      AC.applyMotion(title, s.enter || 'pop', t, s.start);
      if (sub) AC.applyMotion(sub, 'slide_up', t, s.start + 0.3);
      if (fig) fig.update(t, s, 'slide_up');
    };
  };

  T.figure_scene = (root, s) => {
    const d = s.data;
    const props = (d.props || []).slice(0, 2);
    const sides = props.map((p) => p.position || 'right');
    const hasR = sides.some((p) => p === 'right' || p === 'top_right');
    const hasL = sides.some((p) => p === 'left' || p === 'top_left');
    const cx = hasR && !hasL ? 380 : hasL && !hasR ? 700 : 540;
    const head = headline(root, s, d.headline);
    const fig = placeFigure(root, d.figure, { cx, scale: hasR && hasL ? 1.3 : 1.5 });
    const ups = props.map((p, i) => propAt(root, s, p, i, cx));
    return (t) => {
      head(t);
      fig.update(t, s, s.enter);
      ups.forEach((u) => u(t));
    };
  };

  T.two_figures = (root, s) => {
    const d = s.data;
    const head = headline(root, s, d.headline);
    const lf = placeFigure(root, d.left, { cx: 290, scale: 1.2 });
    const rf = placeFigure(root, { flip: true, ...d.right }, { cx: 790, scale: 1.2 });
    let vs = null;
    if (d.vs) {
      vs = AC.el('div', 'ac-vs ac-text', root);
      vs.textContent = 'vs';
      Object.assign(vs.style, { left: '440px', top: Z.feetY - 420 + 'px', width: '200px', height: '160px', fontSize: TYPE('title') + 'px' });
    }
    const rAt = AC.cueTime(d.right && d.right.label, s.start, s.start + s.duration, s.start + 0.45);
    return (t) => {
      head(t);
      lf.update(t, s, 'slide_right');
      rf.update(t, { ...s, start: Math.min(rAt, s.start + s.duration * 0.5) }, 'slide_left');
      if (vs) AC.applyMotion(vs, 'pop', t, s.start + 0.3);
    };
  };

  T.stat_reveal = (root, s) => {
    const d = s.data;
    const box = AC.box(root.hud || root, { left: Z.head.left, top: Z.head.top, width: Z.head.width, height: 260, cls: 'ac-text ac-stat' });
    box.style.fontSize = TYPE('hero') * 1.25 + 'px';
    const decimals = d.decimals ?? (String(d.value).includes('.') ? String(d.value).split('.')[1].length : 0);
    const fmt = (v) => `${d.prefix || ''}${Number(v).toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}${d.suffix || ''}`;
    box.textContent = fmt(d.value);
    AC.fitText(box, TYPE('hero') * 1.25, s.id);
    box.dataset.final = fmt(d.value);
    const label = AC.text(root.hud || root, { left: Z.head.left, top: Z.head.top + 260, width: Z.head.width, height: 150, text: d.label, size: TYPE('body'), sceneId: s.id, cls: 'ac-sub' });
    const fig = placeFigure(root, d.figure || { pose: 'surprised', expression: 'surprised' }, { cx: 540, scale: 1.25 });
    const countDur = Math.min(1.4, s.duration * 0.6);
    return (t) => {
      const p = AC.progress(t, s.start + 0.15, countDur);
      box.textContent = fmt(d.value * p);
      AC.applyMotion(box, 'pop', t, s.start);
      AC.applyMotion(label, 'slide_up', t, s.start + 0.35);
      fig.update(t, s, 'slide_up');
    };
  };

  T.list_reveal = (root, s) => {
    const d = s.data;
    const items = (d.items || []).slice(0, 4);
    const head = headline(root, s, d.headline);
    const top0 = Z.stageTop, gap = 24, h = Math.min(170, (Z.feetY - top0 - 40 - gap * (items.length - 1)) / items.length);
    const hasFig = d.figure !== null;
    const fig = hasFig ? placeFigure(root, { pose: 'pointing', expression: 'neutral', flip: true, ...(d.figure || {}) }, { cx: 860, scale: 1.0 }) : null;
    let after = s.start;
    const rows = items.map((it, i) => {
      const row = AC.box(root.hud || root, { left: Z.head.left, top: top0 + i * (h + gap), width: hasFig ? 640 : Z.head.width, height: h, cls: 'ac-row' });
      const num = AC.el('div', 'ac-row-num', row);
      num.textContent = i + 1;
      const txt = AC.el('div', 'ac-row-text ac-text', row);
      txt.innerHTML = AC.markup(it);
      AC.fitText(txt, TYPE('body'), s.id);
      const fallback = s.start + 0.4 + i * ((s.duration * 0.75) / Math.max(1, items.length));
      const at = Math.min(AC.cueTime(it, s.start, s.start + s.duration, fallback, after), s.start + s.duration - 0.3);
      after = at;
      return [row, at];
    });
    return (t) => {
      head(t);
      if (fig) fig.update(t, s, 'slide_left');
      rows.forEach(([row, at]) => AC.applyMotion(row, 'slide_right', t, at));
    };
  };

  T.speech_bubble = (root, s) => {
    const d = s.data;
    const fig = placeFigure(root, { talk: true, ...(d.figure || { pose: 'pointing', expression: 'pleased' }) }, { cx: 360, scale: 1.45 });
    const bubble = AC.prop({ name: 'speech_bubble', text: d.text }, { size: 570, sceneId: s.id, parent: root, textSize: TYPE('head') });
    Object.assign(bubble.el.style, { left: W - safe.left - 570 + 'px', top: Z.head.top + 'px' });
    return (t) => {
      fig.update(t, s, s.enter);
      bubble.update(t, s.start + 0.25);
    };
  };

  T.big_text = (root, s) => {
    const d = s.data;
    const box = AC.box(root.hud || root, { left: Z.head.left, top: Z.head.top + 80, width: W - safe.left - safe.right, height: Z.feetY - Z.head.top - 80, cls: 'ac-text ac-big' });
    const ws = AC.plain(d.text).split(/\s+/);
    const emph = d.emphasis ? AC.plain(d.emphasis).toLowerCase().replace(/[^a-z0-9]/g, '') : null;
    const spans = ws.map((w) => {
      const sp = AC.el('span', 'ac-word', box);
      sp.textContent = w + ' ';
      if (emph && w.toLowerCase().replace(/[^a-z0-9]/g, '') === emph) sp.classList.add('ac-accent', 'ac-underline');
      return sp;
    });
    AC.fitText(box, TYPE('hero'), s.id);
    let after = s.start - 1;
    const times = ws.map((w, i) => {
      const fb = s.start + 0.1 + i * Math.min(0.28, (s.duration * 0.7) / ws.length);
      const at = AC.cueTime(w, s.start, s.start + s.duration, fb, after);
      after = at;
      return Math.min(at, s.start + s.duration - 0.2);
    });
    // the first word is there from the card's first frame: never a blank screen while the voice catches up
    times[0] = s.start;
    return (t) => spans.forEach((sp, i) => AC.applyMotion(sp, 'pop', t, times[i], 0.3));
  };

  T.end_card = (root, s) => {
    const d = s.data || {};
    const ch = window.__CHANNEL__ || {};
    const name = AC.text(root.hud || root, { left: Z.head.left, top: Z.head.top + 20, width: Z.head.width, height: 200, text: ch.name || 'AnythingClub', size: TYPE('title') * 1.15, sceneId: s.id, cls: 'ac-title' });
    const line = AC.text(root.hud || root, { left: Z.head.left, top: Z.head.top + 230, width: Z.head.width, height: 160, text: d.line || ch.cta || 'Follow for more.', size: TYPE('body'), sceneId: s.id, cls: 'ac-sub' });
    const fig = placeFigure(root, { pose: 'celebrating', expression: 'pleased' }, { cx: 540, scale: 1.3 });
    return (t) => {
      AC.applyMotion(name, 'pop', t, s.start);
      AC.applyMotion(line, 'slide_up', t, s.start + 0.3);
      fig.update(t, s, 'slide_up');
    };
  };
})();
