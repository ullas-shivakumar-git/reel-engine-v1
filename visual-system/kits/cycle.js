// Kit: cycle. Stages placed around a loop, joined by curved arrows. Each stage appears on
// its word; once the loop is complete, a dot keeps running round it to show it repeats.
//
//            [ rises ]
//         ↗             ↘
//   [ falls ]  ←──────  [ cools ]
(function () {
  const AC = window.AC, K = AC.KIT;

  AC.templates.cycle = function (root, s) {
    const d = s.data;
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const steps = d.steps || [];
    const n = steps.length;
    const c = { x: 540, y: (K.top + K.bottom) / 2 + 10 }, R = 260;
    const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI) / n; // first stage at the top
    const at = (i) => [c.x + R * Math.cos(angle(i)), c.y + R * Math.sin(angle(i))];
    const times = AC.steps(s, steps.map((x) => x.at || ''), { from: 0.08, to: 0.65 });

    // a stage: optional picture with its words under it
    const nodes = steps.map((st, i) => {
      const [x, y] = at(i);
      const art = AC.hasArt(st.art);
      const thing = art ? AC.kitThing(root, s, st.art, x, y - 30, 140) : null;
      const label = AC.kitText(root, s, st.text || '', { left: Math.max(75, Math.min(x - 150, 925 - 300)), top: art ? y + 45 : y - 40, width: 300, height: 80 }, { size: AC.tokNum('--type-small') });
      return { thing, label };
    });

    // arcs between neighbours, leaving room around each stage
    const gapA = Math.min(0.55, Math.PI / n - 0.12);
    const arcs = steps.map((_, i) => {
      const a0 = angle(i) + gapA, a1 = angle(i + 1) - gapA;
      const pts = [];
      for (let k = 0; k <= 24; k++) { const a = a0 + ((a1 - a0) * k) / 24; pts.push([c.x + R * Math.cos(a), c.y + R * Math.sin(a)]); }
      return AC.ray(svg, pts, 'var(--accent)', { width: 12 });
    });
    const dot = AC.svg('circle', { r: 16, fill: 'var(--accent)', opacity: 0 }, svg);
    const loopAt = times[n - 1] + 1.0;

    return (t) => {
      head(t);
      nodes.forEach((nd, i) => {
        if (nd.thing) nd.thing(t, times[i]);
        AC.applyMotion(nd.label, 'pop', t, times[i] + 0.1);
      });
      // arc i leads from stage i to stage i+1, drawn as the next stage appears (the last closes the loop)
      arcs.forEach((a, i) => a((t - (i + 1 < n ? times[i + 1] - 0.45 : times[n - 1] + 0.4)) / 0.45));
      if (t > loopAt) {
        const a = angle(0) + ((t - loopAt) * 1.4) % (2 * Math.PI);
        dot.setAttribute('cx', c.x + R * Math.cos(a));
        dot.setAttribute('cy', c.y + R * Math.sin(a));
        dot.setAttribute('opacity', 1);
      } else dot.setAttribute('opacity', 0);
    };
  };
})();
