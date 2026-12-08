// Kit: split. One thing goes in (left), hits a splitter, and fans out into its parts.
//
//                        ╱── red      (label)
//   input ───────▶  ◁▷  ─── green    (label)
//                        ╲── violet   (label)
(function () {
  const AC = window.AC, K = AC.KIT;

  AC.templates.split = function (root, s) {
    const d = s.data;
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const cy = (K.top + K.bottom) / 2 + 10;
    const sx = 440; // the splitter's centre
    const parts = d.parts || [];
    const labelled = parts.some((p) => p.label);
    const endX = labelled ? 690 : 980;
    const spread = Math.min(560, 110 * parts.length);
    const t = AC.steps(s, ['', d.at || ''], { from: 0.08, to: 0.45 });
    const [inAt, splitAt] = [t[0], Math.max(t[1], t[0] + 0.9)];

    // the input beam
    const input = AC.ray(svg, [[110, cy], [sx - 70, cy]], AC.kitColor(d.input_color), { width: 26, head: false });
    const inLabel = d.input_label ? AC.kitText(root, s, d.input_label, { left: 90, top: cy - 130, width: 330, height: 70 }, { size: AC.tokNum('--type-small') }) : null;

    // the parts fan out from the splitter
    const bandWidth = d.style === 'band' ? Math.max(14, Math.min(30, spread / parts.length - 34)) : 15;
    const rays = parts.map((p, i) => {
      const y = parts.length === 1 ? cy : cy - spread / 2 + (spread * i) / (parts.length - 1);
      return AC.ray(svg, [[sx + 60, cy + (i - (parts.length - 1) / 2) * 6], [endX, y]], AC.kitColor(p.color), { width: bandWidth, head: d.style === 'arrow' });
    });
    const labels = parts.map((p, i) => {
      if (!p.label) return null;
      const y = parts.length === 1 ? cy : cy - spread / 2 + (spread * i) / (parts.length - 1);
      return AC.kitText(root, s, p.label, { left: endX + 20, top: y - 32, width: 930 - endX - 20, height: 64 }, { size: AC.tokNum('--type-small'), color: AC.kitTextColor(p.color) });
    });

    // the splitter: a drawn prism, a picture from the catalog, or nothing
    let splitter = null;
    if (d.splitter === 'prism') {
      const g = AC.svg('g', {}, svg);
      AC.svg('path', { d: `M${sx} ${cy - 130} L${sx + 115} ${cy + 80} L${sx - 115} ${cy + 80} Z`, fill: 'var(--tint-blue)', stroke: 'var(--ink)', 'stroke-width': AC.tokNum('--line'), 'stroke-linejoin': 'round' }, g);
      AC.svg('path', { d: `M${sx - 45} ${cy - 40} L${sx - 10} ${cy - 95}`, stroke: 'var(--paper)', 'stroke-width': 10, 'stroke-linecap': 'round' }, g);
      splitter = (t) => {
        const p = AC.progress(t, s.start + 0.05, AC.DUR.enter);
        const pulse = t > splitAt - 0.3 && t < splitAt + 0.3 ? 1 + 0.06 * Math.sin(((t - splitAt + 0.3) / 0.6) * Math.PI) : 1;
        g.setAttribute('opacity', p);
        g.setAttribute('transform', `translate(${sx} ${cy}) scale(${(0.7 + 0.3 * p) * pulse}) translate(${-sx} ${-cy})`);
      };
    } else if (AC.hasArt(d.splitter)) {
      const thing = AC.kitThing(root, s, d.splitter, sx, cy, 200);
      splitter = (t) => thing(t, s.start + 0.05);
    }

    return (time) => {
      head(time);
      if (splitter) splitter(time);
      input((time - inAt) / 0.8);
      if (inLabel) AC.applyMotion(inLabel, 'fade', time, inAt);
      rays.forEach((r, i) => r((time - splitAt - i * 0.1) / 0.9));
      labels.forEach((l, i) => l && AC.applyMotion(l, 'fade', time, splitAt + 0.5 + i * 0.1));
    };
  };
})();
