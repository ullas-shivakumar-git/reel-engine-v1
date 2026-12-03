// AnythingClub page runtime — shared helpers. Everything is a pure function of time t,
// so seeking to any frame always produces the same pixels.
(function () {
  const AC = (window.AC = window.AC || {});
  const SVGNS = 'http://www.w3.org/2000/svg';

  const css = getComputedStyle(document.documentElement);
  const tok = (name) => css.getPropertyValue(name).trim();
  const tokNum = (name) => parseFloat(tok(name));
  AC.tok = tok;
  AC.tokNum = tokNum;

  // --- the single shared easing curve, read from tokens ---
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const sx = (t) => ((ax * t + bx) * t + cx) * t;
    const sy = (t) => ((ay * t + by) * t + cy) * t;
    const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
    return (x) => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const e = sx(t) - x, d = dx(t);
        if (Math.abs(e) < 1e-5 || Math.abs(d) < 1e-6) break;
        t -= e / d;
      }
      return sy(Math.min(1, Math.max(0, t)));
    };
  }
  const [e1, e2, e3, e4] = tok('--ease').split(',').map(Number);
  AC.ease = bezier(e1, e2, e3, e4);
  AC.clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
  AC.lerp = (a, b, p) => a + (b - a) * p;
  AC.progress = (t, start, dur) => AC.ease(AC.clamp((t - start) / dur));
  AC.backOut = (p) => {
    const c = 1.5;
    return 1 + (c + 1) * Math.pow(p - 1, 3) + c * Math.pow(p - 1, 2);
  };

  AC.DUR = {
    enter: tokNum('--dur-enter'),
    exit: tokNum('--dur-exit'),
    pose: tokNum('--dur-pose'),
    stagger: tokNum('--stagger'),
  };

  // --- motion vocabulary: every entrance on the channel behaves identically ---
  AC.motion = function (name, p) {
    switch (name) {
      case 'slide_up':
        return { opacity: p, transform: `translateY(${(1 - p) * 70}px)` };
      case 'slide_left':
        return { opacity: p, transform: `translateX(${(1 - p) * 120}px)` };
      case 'slide_right':
        return { opacity: p, transform: `translateX(${(p - 1) * 120}px)` };
      case 'pop': {
        const raw = AC.clamp(p);
        return { opacity: Math.min(1, raw * 2), transform: `scale(${0.55 + 0.45 * AC.backOut(raw)})` };
      }
      case 'fade':
        return { opacity: p, transform: 'none' };
      default:
        return { opacity: 1, transform: 'none' };
    }
  };
  AC.applyMotion = function (el, name, t, start, dur = AC.DUR.enter) {
    const raw = AC.clamp((t - start) / dur);
    const p = name === 'pop' ? raw : AC.ease(raw);
    const m = AC.motion(name, p);
    el.style.opacity = m.opacity;
    el.style.transform = m.transform;
  };

  // --- DOM helpers ---
  AC.el = function (tag, cls, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  };
  AC.svg = function (tag, attrs, parent) {
    const e = document.createElementNS(SVGNS, tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };
  AC.box = function (parent, { left, top, width, height, cls = '' }) {
    const b = AC.el('div', 'ac-box ' + cls, parent);
    Object.assign(b.style, { left: left + 'px', top: top + 'px', width: width + 'px', height: height + 'px' });
    return b;
  };

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  /** *word* marks the accent. One accent colour, used sparingly. */
  AC.markup = (s) => esc(s || '').replace(/\*([^*]+)\*/g, '<span class="ac-accent">$1</span>');
  AC.plain = (s) => String(s || '').replace(/\*/g, '');

  /**
   * Text that fits its box, decided once at build time (not discovered in a published video):
   * shrink until it fits or hits --type-min; if it still overflows, record a QC issue.
   */
  AC.qcIssues = [];
  AC.fitText = function (el, startPx, sceneId) {
    const min = tokNum('--type-min');
    let size = startPx;
    el.style.fontSize = size + 'px';
    while ((el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && size > min) {
      size -= 3;
      el.style.fontSize = size + 'px';
    }
    if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) {
      AC.qcIssues.push({ scene: sceneId, check: 'text_overflow', detail: AC.plain(el.textContent).slice(0, 60) });
    }
    return size;
  };
  AC.text = function (parent, { text, left, top, width, height, size, align = 'center', valign = 'center', cls = '', sceneId }) {
    const b = AC.box(parent, { left, top, width, height, cls: 'ac-text ' + cls });
    b.style.textAlign = align;
    b.style.justifyContent = { top: 'flex-start', center: 'center', bottom: 'flex-end' }[valign];
    b.innerHTML = `<span class="ac-text-inner">${AC.markup(text)}</span>`;
    AC.fitText(b, size, sceneId);
    return b;
  };

  // --- voice timing helpers: expressiveness comes from timing against the voice ---
  AC.wordsIn = (start, end) => (window.__WORDS__ || []).filter((w) => w.start >= start - 0.05 && w.start < end);
  const norm = (w) => String(w).toLowerCase().replace(/[^a-z0-9%]/g, '');
  /** Find when the narrator says `phrase` inside [start, end); falls back to `fallback`. */
  AC.cueTime = function (phrase, start, end, fallback, after = -1) {
    const target = AC.plain(phrase).split(/\s+/).map(norm).filter((w) => w.length > 2);
    if (!target.length) return fallback;
    const ws = AC.wordsIn(start, end).filter((w) => w.start > after);
    const hit = ws.find((w) => target.includes(norm(w.w)));
    return hit ? hit.start : fallback;
  };
  /** 0..1 mouth openness: one open-close per spoken word. */
  AC.mouthAt = function (t) {
    const w = (window.__WORDS__ || []).find((w) => t >= w.start && t < w.end);
    if (!w) return 0;
    const span = Math.max(0.08, w.end - w.start);
    return Math.abs(Math.sin((Math.PI * (t - w.start)) / Math.min(span, 0.28)));
  };
})();
