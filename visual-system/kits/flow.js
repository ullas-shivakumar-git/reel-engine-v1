// Kit: flow. Streams travel from a source (left) through a middle to a target (right).
// Each stream either goes through, scatters, bounces back or is absorbed.
//
//   [source]  ──red──────────────────▶  [target]
//             ──blue──▶ o ✶ (scatters)
//                      middle
(function () {
  const AC = window.AC, K = AC.KIT;

  AC.templates.flow = function (root, s) {
    const d = s.data;
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const midY = (K.top + K.bottom) / 2 + 20;
    // source and target centres: a picture's label is 30 px wider than the picture on each side,
    // so these keep labels inside the safe area (x 70 to 930; the right side has the platform buttons)
    const SX = 215, TX = 800;
    const startX = AC.hasArt(d.source) ? SX + 120 : 110;
    const endX = AC.hasArt(d.target) ? TX - 110 : 920;
    const hitX = 545; // where streams meet the middle

    // the middle: particles or a wall
    const rnd = AC.rand(s.id.length * 7 + (d.streams || []).length);
    const parts = [];
    const streams = d.streams || [];
    const lanes = streams.map((_, i) => (streams.length === 1 ? midY : midY - 150 + (300 * i) / (streams.length - 1)));
    if (d.medium === 'particles') {
      // one particle on every lane that is hit, then a few more around them
      streams.forEach((st, i) => { if (st.does !== 'through') parts.push(AC.particle(svg, [hitX, lanes[i]], 24)); });
      // the extra particles keep clear of every lane, every burst and every label, so nothing overlaps
      const clear = (p) => lanes.every((y, i) => Math.abs(p[1] - y) > 60 && !(streams[i].does !== 'through' && Math.hypot(p[0] - hitX, p[1] - y) < 210));
      for (let tries = 0; parts.length < 10 && tries < 600; tries++) {
        const p = [400 + rnd() * 300, midY - 260 + rnd() * 520];
        if (clear(p) && parts.every((q) => Math.hypot(q.x - p[0], q.y - p[1]) > 90)) parts.push(AC.particle(svg, p, 18 + rnd() * 8));
      }
    } else if (d.medium === 'wall') {
      AC.svg('rect', { x: hitX - 30, y: midY - 270, width: 60, height: 540, rx: 10, fill: 'var(--paper-shade)', stroke: 'var(--ink)', 'stroke-width': AC.tokNum('--line-thin') }, svg);
      for (let y = midY - 250; y < midY + 260; y += 60) AC.svg('path', { d: `M${hitX - 30} ${y + 40} L${hitX + 30} ${y}`, stroke: 'var(--muted)', 'stroke-width': 5 }, svg);
    }
    const mediumLabel = d.medium_label && d.medium !== 'none' ? AC.kitText(root, s, d.medium_label, { left: hitX - 200, top: midY + 280, width: 400, height: 64 }, { size: AC.tokNum('--type-small') }) : null;

    // source and target
    const source = AC.hasArt(d.source) ? AC.kitThing(root, s, d.source, SX, midY, 210, { label: d.source_label }) : null;
    let target = null;
    if (d.target === 'figure') {
      const fig = AC.kitFigure(root, s, { pose: 'standing', expression: 'neutral', flip: true }, TX + 30, K.bottom - 10, 330);
      const lab = d.target_label ? AC.kitText(root, s, d.target_label, { left: TX + 30 - 140, top: K.bottom - 380, width: 280, height: 64 }, { size: AC.tokNum('--type-small') }) : null;
      target = (t) => { fig(t, s.start + 0.2); if (lab) AC.applyMotion(lab, 'fade', t, s.start + 0.3); };
    } else if (AC.hasArt(d.target)) {
      const thing = AC.kitThing(root, s, d.target, TX, midY, 190, { label: d.target_label });
      target = (t) => thing(t, s.start + 0.2);
    }

    // the streams, each starting on its own word
    const starts = AC.steps(s, streams.map((x) => x.at || ''), { from: 0.12, to: 0.55 });
    const travel = 1.0;
    const draw = streams.map((st, i) => {
      const y = lanes[i], color = AC.kitColor(st.color);
      const line = (a, b) => (d.style === 'wave' ? AC.wavyPoints(a, b, { amp: 16, length: 64 }) : [a, b]);
      let first, after = null;
      if (st.does === 'through') first = AC.ray(svg, line([startX, y], [endX, y]), color);
      else if (st.does === 'scatter') {
        first = AC.ray(svg, line([startX, y], [hitX - 26, y]), color);
        after = AC.burst(svg, [hitX, y], color, { n: 5, length: 170, seed: i + 3, skip: Math.PI });
      } else if (st.does === 'bounce') {
        // it comes back down and to the left, below its own lane (labels sit above lanes)
        first = AC.ray(svg, line([startX, y], [hitX - 34, y]), color);
        after = AC.ray(svg, line([hitX - 34, y + 8], [startX + 90, y + 62]), color);
      } else {
        // absorbed: the stream stops and the spot it hit glows, then fades
        first = AC.ray(svg, line([startX, y], [hitX - 26, y]), color);
        const glow = AC.svg('circle', { cx: hitX, cy: y, r: 40, fill: color, opacity: 0 }, svg);
        // flares up, then stays as a warm spot: the energy is now in the middle
        after = (k) => {
          k = AC.clamp(k);
          glow.setAttribute('opacity', (k < 0.5 ? 1.4 * k : 0.7 - 0.5 * (k - 0.5)).toFixed(3));
          glow.setAttribute('r', (30 + 30 * k).toFixed(1));
        };
      }
      const label = st.label ? AC.kitText(root, s, st.label, { left: startX - 10, top: y - 92, width: 240, height: 60 }, { size: AC.tokNum('--type-small'), color: AC.kitTextColor(st.color) }) : null;
      const t0 = starts[i];
      return (t) => {
        const k = (t - t0) / (st.does === 'through' ? travel * 1.3 : travel * 0.7);
        first(k);
        if (after) after((t - t0 - travel * 0.7) / 0.8);
        if (label) AC.applyMotion(label, 'fade', t, t0);
      };
    });

    return (t) => {
      head(t);
      if (source) source(t, s.start);
      if (target) target(t);
      // particles enter, then jiggle a little so the air looks alive
      parts.forEach((p, i) => {
        const on = AC.clamp((t - s.start - 0.1 - i * 0.03) / 0.3);
        p.el.setAttribute('opacity', on);
        p.el.setAttribute('transform', `translate(${(4 * Math.sin(t * 3 + i)).toFixed(1)} ${(4 * Math.cos(t * 2.6 + i * 2)).toFixed(1)})`);
      });
      if (mediumLabel) AC.applyMotion(mediumLabel, 'fade', t, s.start + 0.4);
      for (const f of draw) f(t);
    };
  };
})();
