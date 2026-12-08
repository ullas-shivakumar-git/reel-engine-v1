// Kit: zoom_into. An everyday thing, then on a word a magnifier circle opens and shows
// what is inside it.
//
//   before:   [ outer ]            after:   [outer]·.
//                                                  ·.  ( o  o )
//                                                   ·.( o o o )  inner label
(function () {
  const AC = window.AC, K = AC.KIT;

  AC.templates.zoom_into = function (root, s) {
    const d = s.data;
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const midY = (K.top + K.bottom) / 2;
    const [zoomAt] = AC.steps(s, [d.at || ''], { from: 0.35 });
    const at = Math.max(zoomAt, s.start + 0.8);

    // where things are before and after the zoom
    const before = { x: 540, y: midY, size: 360 };
    const after = { x: 230, y: K.top + 110, size: 170 };
    const lens = { x: 590, y: midY + 80, r: 250 }; // bottom edge stays above the captions

    // the cone from the small outer thing to the lens, then the lens itself
    const cone = AC.svg('path', { d: `M${after.x + 50} ${after.y + 50} L${lens.x - lens.r * 0.95} ${lens.y - lens.r * 0.3} M${after.x + 70} ${after.y + 20} L${lens.x - lens.r * 0.2} ${lens.y - lens.r * 0.98}`, stroke: 'var(--muted)', 'stroke-width': 6, 'stroke-dasharray': '6 18', 'stroke-linecap': 'round', fill: 'none' }, svg);
    const lensC = AC.svg('circle', { cx: lens.x, cy: lens.y, r: lens.r, fill: 'var(--paper)', stroke: 'var(--ink)', 'stroke-width': AC.tokNum('--line') }, svg);

    const outer = AC.kitThing(root, s, d.outer, before.x, before.y, before.size);
    const outerLabel = d.outer_label ? AC.kitText(root, s, d.outer_label, { left: 240, top: before.y + before.size / 2 + 10, width: 600, height: 70 }) : null;

    // the inside: copies of `inner`, spread inside the lens
    const n = Math.round(d.inner_count || 7);
    const size = Math.max(64, Math.min(130, 290 / Math.sqrt(n))); // small enough that all n fit in the lens
    const rnd = AC.rand(n * 13 + s.id.length);
    const spots = [];
    for (let tries = 0; spots.length < n && tries < 2000; tries++) {
      const a = rnd() * Math.PI * 2, q = (lens.r - size * 0.75) * Math.sqrt(rnd());
      const p = [lens.x + q * Math.cos(a), lens.y + q * Math.sin(a)];
      if (spots.every((o) => Math.hypot(o[0] - p[0], o[1] - p[1]) > size * 1.02)) spots.push(p);
    }
    const inner = spots.map(([x, y]) => ({ x, y, up: AC.kitThing(root, s, d.inner, x, y, size) }));
    const innerLabel = d.inner_label ? AC.kitText(root, s, d.inner_label, { left: 150, top: lens.y + lens.r + 4, width: 780, height: 60 }, { size: AC.tokNum('--type-small') }) : null;

    // how the inside moves: jiggle (warm, alive), drift (flowing), huddle (packing together), still
    const motion = (i, t) => {
      const it = inner[i], local = t - at;
      if (d.inner_motion === 'jiggle') return [9 * Math.sin(t * 5 + i * 1.7), 9 * Math.cos(t * 4.3 + i * 2.1)];
      if (d.inner_motion === 'drift') return [((local * 40 + i * 37) % 80) - 40, 0];
      if (d.inner_motion === 'huddle') { const k = AC.progress(t, at + 1.2, 1.2); return [(lens.x - it.x) * 0.18 * k, (lens.y - it.y) * 0.18 * k]; }
      return [0, 0];
    };

    return (t) => {
      head(t);
      // the outer thing: big at first, then it shrinks into the corner as the lens opens
      const z = AC.progress(t, at, 0.7);
      const cx = AC.lerp(before.x, after.x, z), cy = AC.lerp(before.y, after.y, z), sc = AC.lerp(1, after.size / before.size, z);
      outer(t, s.start + 0.05);
      outer.box.style.translate = `${(cx - before.x).toFixed(1)}px ${(cy - before.y).toFixed(1)}px`;
      outer.box.style.scale = sc.toFixed(4);
      if (outerLabel) outerLabel.style.opacity = (Math.min(1, AC.clamp((t - s.start - 0.3) / 0.4)) * (1 - z)).toFixed(3);
      // the lens grows out of the outer thing
      const g = AC.progress(t, at + 0.15, 0.7);
      lensC.setAttribute('r', Math.max(0.01, lens.r * g));
      lensC.setAttribute('opacity', g > 0 ? 1 : 0);
      cone.setAttribute('opacity', AC.progress(t, at + 0.5, 0.4));
      inner.forEach((it, i) => {
        it.up(t, at + 0.6 + i * 0.07);
        const [dx, dy] = motion(i, t);
        it.up.box.style.translate = `${dx.toFixed(1)}px ${dy.toFixed(1)}px`;
      });
      if (innerLabel) AC.applyMotion(innerLabel, 'fade', t, at + 1.0);
    };
  };
})();
