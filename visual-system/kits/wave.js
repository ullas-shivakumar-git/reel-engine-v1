// Kit: wave. One or two travelling waves with a label each. The first wave can change on a
// word (get shorter, longer, bigger or smaller), so "higher pitch" or "bluer light" is visible.
//
//   blue  ∿∿∿∿∿∿∿∿∿∿∿∿∿∿∿      (short wavelength)
//   red   ⌒⌒⌒⌒⌒⌒                 (long wavelength)
(function () {
  const AC = window.AC, K = AC.KIT;
  const LENGTH = { short: 95, medium: 170, long: 300 };
  const HEIGHT = { small: 35, medium: 70, big: 115 };
  const CHANGE = { shorter: ['len', 0.5], longer: ['len', 1.9], bigger: ['amp', 1.7], smaller: ['amp', 0.45] };

  AC.templates.wave = function (root, s) {
    const d = s.data;
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const waves = d.waves || [];
    const x0 = 95, x1 = 985;
    const rows = waves.length === 1 ? [(K.top + K.bottom) / 2 + 20] : [K.top + 230, K.bottom - 200];
    const [changeAt] = AC.steps(s, [d.at || ''], { from: 0.45 });

    const drawn = waves.map((w, i) => {
      const y = rows[i];
      const color = AC.kitColor(w.color);
      const style = { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
      const edge = AC.svg('path', { ...style, stroke: 'var(--ink)', 'stroke-width': 21 }, svg);
      const line = AC.svg('path', { ...style, stroke: color, 'stroke-width': 14 }, svg);
      const label = w.label ? AC.kitText(root, s, w.label, { left: x0, top: y - (HEIGHT[w.height] || 70) - 95, width: 600, height: 64 }, { size: AC.tokNum('--type-small'), color: AC.kitTextColor(w.color) }) : null;
      return { y, edge, line, label, len: LENGTH[w.length] || 170, amp: HEIGHT[w.height] || 70 };
    });

    return (t) => {
      head(t);
      drawn.forEach((w, i) => {
        // the wave draws in from the left, then keeps travelling to the right
        const shown = AC.progress(t, s.start + 0.1 + i * 0.35, 1.0);
        let len = w.len, amp = w.amp;
        const ch = i === 0 && CHANGE[d.change];
        if (ch) {
          const k = AC.progress(t, changeAt, 0.9);
          if (ch[0] === 'len') len *= AC.lerp(1, ch[1], k);
          else amp *= AC.lerp(1, ch[1], k);
        }
        const end = x0 + (x1 - x0) * shown;
        const phase = -(t - s.start) * 5;
        let path = '';
        for (let x = x0; x <= end; x += 6) {
          const fade = Math.min(1, (x - x0) / 40); // starts flat so the left end is tidy
          const y = w.y + amp * fade * Math.sin(((x - x0) / len) * 2 * Math.PI + phase);
          path += `${path ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
        }
        w.edge.setAttribute('d', path || 'M0 0');
        w.line.setAttribute('d', path || 'M0 0');
        w.edge.setAttribute('opacity', shown > 0 ? 1 : 0);
        w.line.setAttribute('opacity', shown > 0 ? 1 : 0);
        if (w.label) AC.applyMotion(w.label, 'fade', t, s.start + 0.3 + i * 0.35);
      });
    };
  };
})();
