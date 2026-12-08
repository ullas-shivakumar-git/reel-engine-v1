// Shared helpers for scene kits (visual-system/kits/*.js).
//
// A scene kit is a hand-built animated diagram ("light splits in a prism", "rays scatter
// off particles"). The AI or you only fill in its settings (labels, colours, cue words);
// the kit decides every position, so the picture is always readable.
//
// Like everything in the visual system, a kit is a pure function of time t: the renderer
// seeks to any frame and the kit draws exactly that moment.
(function () {
  const AC = window.AC;
  const W = 1080, H = 1920;

  /** The drawing area kits use: below the headline, above the captions. */
  AC.KIT = {
    left: AC.SAFE.left,
    right: W - AC.SAFE.left,
    top: AC.ZONES.stageTop - 20,
    bottom: AC.ZONES.feetY,
    cx: W / 2,
  };

  /** Colour names a kit setting may use, mapped to tokens (tokens.css). */
  const COLORS = {
    white: '--ray-white', red: '--ray-red', orange: '--ray-orange', yellow: '--ray-yellow', green: '--ray-green',
    blue: '--ray-blue', violet: '--ray-violet', ink: '--ink', accent: '--accent', muted: '--muted',
  };
  AC.KIT_COLORS = Object.keys(COLORS);
  AC.kitColor = (name) => `var(${COLORS[name] || '--ink'})`;

  /** A full-frame SVG to draw the kit into. It sits under the camera, so camera moves apply. */
  AC.kitSvg = (root) => AC.svg('svg', { class: 'ac-kit', width: W, height: H, viewBox: `0 0 ${W} ${H}` }, root);

  /** Repeatable random numbers: the same seed always gives the same picture. */
  AC.rand = function (seed) {
    let n = Math.abs(Math.floor(seed)) * 48271 + 11;
    for (let i = 0; i < 20; i++) n = (n * 16807) % 2147483647;
    return () => (n = (n * 16807) % 2147483647) / 2147483647;
  };

  /** A picture should land just BEFORE its word, so the eye is ready when the ear hears it. */
  AC.LEAD = 0.2;

  /**
   * When each step of a kit happens. `words` is a list of cue words (or empty strings);
   * each step starts just before its word is spoken, otherwise at an even share of the shot.
   * The times never go backwards, so step 2 can never come before step 1.
   *
   * Pictures must not trail the explanation, so every step also has a deadline:
   *   first step  → at the latest 30% into the shot
   *   last step   → at the latest 70% into the shot (steps in between are spread evenly)
   *   any step    → at the latest 2.2 s before the cut, so it finishes drawing on screen
   * A cue word spoken after its deadline (the AI often picks the line's last word) is pulled earlier.
   *
   *   AC.steps(s, ['white', 'split'])  ->  [3.1, 5.6]   (seconds)
   */
  AC.steps = function (s, words, { from = 0.12, to = 0.7 } = {}) {
    const end = s.start + s.duration;
    const n = words.length;
    const beforeCut = end - Math.min(2.2, s.duration * 0.4);
    let last = s.start;
    return words.map((w, i) => {
      const share = n === 1 ? from : from + ((to - from) * i) / (n - 1);
      const fallback = Math.max(last, s.start + s.duration * share);
      const deadline = Math.min(beforeCut, s.start + s.duration * (n === 1 ? 0.3 : 0.3 + (0.4 * i) / (n - 1)));
      const cue = w ? AC.cueTime(w, s.start, end, null, last - 0.01) : null;
      const t = cue != null ? cue - AC.LEAD : fallback;
      last = Math.max(last, Math.min(t, deadline));
      return last;
    });
  };

  /**
   * A ray: a thick coloured line that draws itself along `points` with an arrowhead at its tip.
   * Returns update(k) where k goes 0 (nothing drawn) to 1 (fully drawn).
   */
  AC.ray = function (parent, points, color, { width = 16, head = true } = {}) {
    const g = AC.svg('g', {}, parent);
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
    const style = { fill: 'none', stroke: color, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    // a thin ink outline under the colour keeps pale rays (white, yellow) visible on paper
    const edge = AC.svg('path', { ...style, d, stroke: 'var(--ink)', 'stroke-width': width + 7 }, g);
    const line = AC.svg('path', { ...style, d }, g);
    const tip = head ? AC.svg('path', { ...style, d: 'M-26 -19 L2 0 L-26 19', stroke: 'var(--ink)', 'stroke-width': width + 7 }, g) : null;
    const tipC = head ? AC.svg('path', { ...style, d: 'M-26 -19 L2 0 L-26 19' }, g) : null;
    const len = line.getTotalLength();
    for (const p of [edge, line]) p.setAttribute('stroke-dasharray', `${len} ${len + 10}`);
    return function update(k) {
      k = AC.clamp(k);
      g.style.opacity = k > 0 ? 1 : 0;
      for (const p of [edge, line]) p.setAttribute('stroke-dashoffset', (len * (1 - k)).toFixed(1));
      if (!tip) return;
      const a = line.getPointAtLength(len * k), b = line.getPointAtLength(Math.max(0, len * k - 4));
      const deg = (Math.atan2(a.y - b.y, a.x - b.x) * 180) / Math.PI;
      const tr = `translate(${a.x.toFixed(1)} ${a.y.toFixed(1)}) rotate(${deg.toFixed(1)})`;
      tip.setAttribute('transform', tr);
      tipC.setAttribute('transform', tr);
    };
  };

  /**
   * A burst of short rays flying away from one point: what "scattering" looks like.
   * Returns update(k), 0..1.
   */
  AC.burst = function (parent, [x, y], color, { n = 5, length = 150, seed = 1, width = 12, skip = 0 } = {}) {
    const rnd = AC.rand(seed);
    const rays = [];
    for (let i = 0; i < n; i++) {
      // spread the directions around the circle, leaving out the direction the ray came from
      const a = skip + 0.7 + ((2 * Math.PI - 1.4) * (i + 0.5)) / n + (rnd() - 0.5) * 0.35;
      const L = length * (0.75 + rnd() * 0.4);
      rays.push(AC.ray(parent, [[x + 28 * Math.cos(a), y + 28 * Math.sin(a)], [x + L * Math.cos(a), y + L * Math.sin(a)]], color, { width }));
    }
    return (k) => rays.forEach((r, i) => r(AC.clamp(k * 1.25 - i * 0.05)));
  };

  /** Points along a wavy line from a to b (light and sound drawn as waves). */
  AC.wavyPoints = function ([x1, y1], [x2, y2], { amp = 18, length = 70, phase = 0 } = {}) {
    const dx = x2 - x1, dy = y2 - y1, L = Math.hypot(dx, dy) || 1;
    const nx = -dy / L, ny = dx / L; // the direction across the line
    const n = Math.max(2, Math.ceil(L / 8));
    const out = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n, o = amp * Math.sin(((u * L) / length) * 2 * Math.PI + phase) * Math.min(1, u * 6, (1 - u) * 6);
      out.push([x1 + dx * u + nx * o, y1 + dy * u + ny * o]);
    }
    return out;
  };

  /** Text colour for a kit colour: pale colours (white, yellow) are unreadable as text, so use ink. */
  AC.kitTextColor = (name) => (name === 'white' || name === 'yellow' || !name ? 'var(--ink)' : AC.kitColor(name));

  /** A particle: a small paper circle with an ink ring, the simplest molecule. */
  AC.particle = function (parent, [x, y], r = 22) {
    const c = AC.svg('circle', { cx: x, cy: y, r, fill: 'var(--paper)', stroke: 'var(--ink)', 'stroke-width': AC.tokNum('--line-thin') }, parent);
    return { el: c, x, y };
  };

  /**
   * One piece of art or a prop from the catalog, centred on (cx, cy). Returns update(t, at).
   * update.box is the outer element, for kits that move or scale the whole thing.
   */
  AC.kitThing = function (root, s, name, cx, cy, size, { label } = {}) {
    const box = AC.el('div', 'ac-kit-thing', root);
    Object.assign(box.style, { left: cx - size / 2 + 'px', top: cy - size / 2 + 'px', width: size + 'px', height: size + 'px' });
    const p = AC.prop({ name, label }, { size, sceneId: s.id, parent: box });
    const update = (t, at, motion = 'pop') => p.update(t, at, motion);
    update.box = box;
    return update;
  };

  /** True when a kit setting names a real picture (not empty and not "none"). */
  AC.hasArt = (name) => Boolean(name) && name !== 'none';

  /** A stick figure standing with its feet at (cx, feetY), `height` px tall. Returns update(t). */
  AC.kitFigure = function (root, s, spec, cx, feetY, height) {
    const scale = height / 450;
    const f = AC.figure(spec, { scale });
    const wrap = AC.el('div', 'ac-figure-wrap', root);
    Object.assign(wrap.style, { left: cx - 230 * scale + 'px', top: feetY - 425 * scale + 'px', width: 460 * scale + 'px', height: 450 * scale + 'px' });
    wrap.appendChild(f.el);
    return (t, at = s.start) => {
      AC.applyMotion(wrap, 'slide_up', t, at);
      f.update(t, s.start, s.duration);
    };
  };

  /** A text label that shrinks to fit its box and stays still when the camera moves. */
  AC.kitText = function (root, s, text, box, { size = AC.tokNum('--type-body'), color } = {}) {
    const el = AC.text(root.hud || root, { ...box, text, size, sceneId: s.id, cls: 'ac-label' });
    if (color) el.style.color = color;
    return el;
  };
})();
