// Ten props, same line, same caps, same ink as the figure. Each is drawn in a 200x200 box.
(function () {
  const AC = window.AC;
  const SIZE = 200;

  function base(scale) {
    // the line keeps the channel's weight on screen, but small pictures get a thinner line
    // (at most 9% of the box): otherwise a 60 px molecule is all outline, a black blob
    const sw = Math.min((AC.tokNum('--line') / scale) * 1.15, 18);
    const line = { fill: 'none', stroke: 'var(--ink)', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    return { sw, line, accent: { ...line, stroke: 'var(--accent)' }, fillPaper: { ...line, fill: 'var(--paper)' } };
  }

  // Each draw(g, s, spec) returns an optional update(local) for its own idle motion.
  const DRAW = {
    box(g, s) {
      AC.svg('path', { ...s.fillPaper, d: 'M30 75 L100 45 L170 75 L170 160 L100 190 L30 160 Z' }, g);
      AC.svg('path', { ...s.line, d: 'M30 75 L100 105 L170 75 M100 105 L100 190' }, g);
      AC.svg('path', { ...s.accent, d: 'M65 60 L135 90' }, g);
    },
    arrow(g, s) {
      const p = AC.svg('path', { ...s.accent, d: 'M20 100 Q 90 60 170 100 M140 72 L172 100 L138 124' }, g);
      const len = 330;
      p.setAttribute('stroke-dasharray', len);
      return (local) => p.setAttribute('stroke-dashoffset', len * (1 - AC.progress(local, 0.1, 0.5)));
    },
    speech_bubble(g, s, spec) {
      AC.svg('path', { ...s.fillPaper, d: 'M20 30 Q20 15 35 15 L165 15 Q180 15 180 30 L180 120 Q180 135 165 135 L80 135 L45 175 L55 135 L35 135 Q20 135 20 120 Z' }, g);
      if (!spec.text) AC.svg('path', { ...s.line, d: 'M60 75 L60 75 M100 75 L100 75 M140 75 L140 75', 'stroke-width': s.sw * 2 }, g);
    },
    chart(g, s) {
      AC.svg('path', { ...s.line, d: 'M25 20 L25 180 L185 180' }, g);
      const bars = [55, 95, 140].map((h, i) => {
        const r = AC.svg('rect', { ...s.fillPaper, x: 45 + i * 48, width: 32, rx: 4 }, g);
        if (i === 2) r.setAttribute('stroke', 'var(--accent)');
        return [r, h];
      });
      return (local) =>
        bars.forEach(([r, h], i) => {
          const hh = h * AC.progress(local, 0.15 + i * 0.15, 0.5);
          r.setAttribute('y', 180 - hh);
          r.setAttribute('height', Math.max(0.01, hh));
        });
    },
    coin(g, s, spec) {
      const grp = AC.svg('g', {}, g);
      AC.svg('circle', { ...s.fillPaper, cx: 100, cy: 100, r: 72 }, grp);
      AC.svg('circle', { ...s.accent, cx: 100, cy: 100, r: 52 }, grp);
      const t = AC.svg('text', { x: 100, y: 122, 'text-anchor': 'middle', 'font-size': 68, 'font-family': 'var(--font)', 'font-weight': 700, fill: 'var(--ink)' }, grp);
      t.textContent = spec.symbol || '$';
      return (local) => grp.setAttribute('transform', `translate(100 0) scale(${Math.cos(local * 2.2).toFixed(3)} 1) translate(-100 0)`);
    },
    building(g, s) {
      AC.svg('path', { ...s.fillPaper, d: 'M50 185 L50 40 L150 40 L150 185' }, g);
      AC.svg('path', { ...s.line, d: 'M20 185 L180 185 M85 185 L85 150 L115 150 L115 185' }, g);
      for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++)
        AC.svg('rect', { ...(r === 0 && c === 1 ? s.accent : s.line), x: 68 + c * 40, y: 60 + r * 28, width: 20, height: 14, rx: 2 }, g);
    },
    door(g, s) {
      AC.svg('path', { ...s.line, d: 'M45 190 L45 20 L155 20 L155 190' }, g);
      const leaf = AC.svg('path', { ...s.fillPaper, d: 'M45 20 L155 20 L155 190 L45 190 Z' }, g);
      const knob = AC.svg('circle', { ...s.accent, cx: 135, cy: 108, r: 6 }, g);
      return (local) => {
        const k = 1 - 0.55 * AC.progress(local, 0.4, 0.7);
        const tr = `translate(45 0) scale(${k.toFixed(3)} 1) translate(-45 0)`;
        leaf.setAttribute('transform', tr);
        knob.setAttribute('transform', tr);
      };
    },
    question_mark(g, s) {
      const grp = AC.svg('g', {}, g);
      AC.svg('path', { ...s.accent, 'stroke-width': s.sw * 1.6, d: 'M60 65 Q60 20 100 20 Q145 20 145 62 Q145 92 100 105 L100 132' }, grp);
      AC.svg('circle', { fill: 'var(--accent)', cx: 100, cy: 170, r: s.sw * 1.3 }, grp);
      return (local) => grp.setAttribute('transform', `translate(0 ${(6 * Math.sin(local * 3)).toFixed(2)}) rotate(${(5 * Math.sin(local * 2)).toFixed(2)} 100 100)`);
    },
    clock(g, s) {
      AC.svg('circle', { ...s.fillPaper, cx: 100, cy: 100, r: 82 }, g);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        AC.svg('line', { ...s.line, 'stroke-width': s.sw * 0.6, x1: 100 + Math.sin(a) * 66, y1: 100 - Math.cos(a) * 66, x2: 100 + Math.sin(a) * 72, y2: 100 - Math.cos(a) * 72 }, g);
      }
      const hr = AC.svg('line', { ...s.line, x1: 100, y1: 100, x2: 100, y2: 62 }, g);
      const mn = AC.svg('line', { ...s.accent, x1: 100, y1: 100, x2: 100, y2: 40 }, g);
      return (local) => {
        mn.setAttribute('transform', `rotate(${(local * 120).toFixed(2)} 100 100)`);
        hr.setAttribute('transform', `rotate(${(local * 10).toFixed(2)} 100 100)`);
      };
    },
    magnifier(g, s) {
      const grp = AC.svg('g', {}, g);
      AC.svg('circle', { ...s.fillPaper, cx: 85, cy: 85, r: 55 }, grp);
      AC.svg('path', { ...s.accent, d: 'M60 70 Q70 52 90 50' }, grp);
      AC.svg('line', { ...s.line, 'stroke-width': s.sw * 1.6, x1: 125, y1: 125, x2: 178, y2: 178 }, grp);
      return (local) => grp.setAttribute('transform', `translate(${(10 * Math.sin(local * 2.4)).toFixed(2)} ${(6 * Math.cos(local * 2.4)).toFixed(2)})`);
    },
  };

  // Data-drawn art (art.json, or shapes the AI wrote and the engine sanitised).
  const FILL = { none: 'none', paper: 'var(--paper)', ink: 'var(--ink)', accent: 'var(--accent)', soft: 'var(--accent-soft)', shade: 'var(--paper-shade)', blue: 'var(--tint-blue)', green: 'var(--tint-green)', sun: 'var(--tint-sun)' };
  function drawShapes(g, s, shapes) {
    for (const h of shapes) {
      const a = { ...s.line, stroke: FILL[h.s] || 'var(--ink)', fill: FILL[h.f] || 'none' };
      if (h.d) AC.svg('path', { ...a, d: h.d }, g);
      else if (h.c) AC.svg('circle', { ...a, cx: h.c[0], cy: h.c[1], r: h.c[2] }, g);
      else if (h.e) AC.svg('ellipse', { ...a, cx: h.e[0], cy: h.e[1], rx: h.e[2], ry: h.e[3] }, g);
      else if (h.r) AC.svg('rect', { ...a, x: h.r[0], y: h.r[1], width: h.r[2], height: h.r[3], rx: h.r[4] || 0 }, g);
    }
  }

  /** spec: { name, label?, text?, symbol? }. Returns { el, update(t, enterAt) }. */
  AC.prop = function (spec, { size = 260, sceneId, parent, textSize } = {}) {
    // attach before any text is fitted: detached elements measure as zero
    const wrap = AC.el('div', 'ac-prop', parent);
    wrap.style.width = size + 'px';
    if (spec.src) {
      // manual-image route: a file dropped into the run's assets/ folder
      const img = AC.el('img', 'ac-asset', wrap);
      img.src = (window.__ASSETS__ || '') + spec.src;
      Object.assign(img.style, { width: size + 'px', height: size + 'px', objectFit: 'contain', display: 'block' });
      if (spec.label) {
        const lb = AC.el('div', 'ac-prop-label ac-text', wrap);
        lb.innerHTML = AC.markup(spec.label);
        lb.style.fontSize = AC.tokNum('--type-small') + 'px';
      }
      return { el: wrap, update: (t, enterAt, motion) => AC.applyMotion(wrap, motion || 'pop', t, enterAt) };
    }
    const scale = size / SIZE;
    const svgEl = AC.svg('svg', { viewBox: `0 0 ${SIZE} ${SIZE}`, width: size, height: size }, wrap);
    const s = base(scale);
    const shapes = spec.shapes || (window.__ART__ || {})[spec.name];
    const g = AC.svg('g', {}, svgEl);
    const up = shapes ? drawShapes(g, s, shapes) : (DRAW[spec.name] || DRAW.box)(g, s, spec);
    if (spec.name === 'speech_bubble' && spec.text) {
      const t = AC.text(wrap, { text: spec.text, left: size * 0.13, top: size * 0.1, width: size * 0.74, height: size * 0.54, size: textSize || AC.tokNum('--type-small'), sceneId });
      t.classList.add('ac-bubble-text');
    }
    if (spec.label) {
      const lb = AC.el('div', 'ac-prop-label ac-text', wrap);
      lb.innerHTML = AC.markup(spec.label);
      lb.style.fontSize = AC.tokNum('--type-small') + 'px';
    }
    return {
      el: wrap,
      update(t, enterAt, motion) {
        AC.applyMotion(wrap, motion || 'pop', t, enterAt);
        if (up) up(t - enterAt);
      },
    };
  };
})();
