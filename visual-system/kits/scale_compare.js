// Kit: scale_compare. "How much bigger" or "how many".
//   size:  a small thing, then on the word a big one grows beside it, with "x40" above.
//   count: one thing, then on the word a grid of copies fills in (up to 100 shown).
// When the true ratio is too big to draw, the picture is capped and says "not to scale".
(function () {
  const AC = window.AC, K = AC.KIT;

  const nice = (r) => (r >= 1e6 ? `${+(r / 1e6).toFixed(1)} million` : r >= 1e4 ? Math.round(r).toLocaleString('en-US') : `${+r.toFixed(r < 10 ? 1 : 0)}`);

  AC.templates.scale_compare = function (root, s) {
    const d = s.data;
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const ratio = d.ratio || 10;
    const [growAt] = AC.steps(s, [d.at || ''], { from: 0.35 });
    const at = Math.max(growAt, s.start + 0.7);
    const ground = K.bottom - 60;
    AC.svg('path', { d: `M90 ${ground} L990 ${ground}`, stroke: 'var(--muted)', 'stroke-width': 5, 'stroke-linecap': 'round' }, svg);

    const smallSize = d.mode === 'count' ? 150 : 120;
    const small = AC.kitThing(root, s, d.small, 190, ground - smallSize / 2, smallSize);
    const smallLabel = d.small_label ? AC.kitText(root, s, d.small_label, { left: 80, top: ground + 8, width: 230, height: 52 }, { size: AC.tokNum('--type-small') }) : null;
    const big = [];
    let capped = false;
    if (d.mode === 'count') {
      // a grid of copies to the right of the single one
      const shown = Math.min(100, Math.round(ratio));
      capped = shown < Math.round(ratio);
      const cols = Math.ceil(Math.sqrt(shown)), rows = Math.ceil(shown / cols);
      const cell = Math.min(600 / cols, (ground - K.top - 120) / rows);
      for (let i = 0; i < shown; i++) {
        const x = 360 + cell * (i % cols) + cell / 2, y = ground - cell * (rows - Math.floor(i / cols)) + cell / 2;
        big.push(cell >= 46 ? AC.kitThing(root, s, d.small, x, y, cell * 0.86) : AC.svg('circle', { cx: x, cy: y, r: cell * 0.36, fill: 'var(--ink)', opacity: 0 }, svg));
      }
    } else {
      // the big one stands on the same ground; capped at what fits on screen
      const want = smallSize * ratio, max = ground - K.top - 150; // leaves room for the "x40" above
      capped = want > max;
      const size = Math.min(max, want);
      big.push(AC.kitThing(root, s, d.big, Math.min(640, 960 - size / 2), ground - size / 2, size));
    }
    const bigLabel = d.big_label ? AC.kitText(root, s, d.big_label, { left: 420, top: ground + 8, width: 500, height: 52 }, { size: AC.tokNum('--type-small') }) : null;
    const times = AC.kitText(root, s, `*${d.ratio_text || `x${nice(ratio)}`}*`, { left: 300, top: K.top + 8, width: 630, height: 125 }, { size: AC.tokNum('--type-title') });
    const note = capped ? AC.kitText(root, s, 'not to scale', { left: 600, top: K.top + 110, width: 320, height: 60 }, { size: AC.tokNum('--type-min'), color: 'var(--muted)' }) : null;

    return (t) => {
      head(t);
      small(t, s.start + 0.05);
      if (smallLabel) AC.applyMotion(smallLabel, 'fade', t, s.start + 0.3);
      big.forEach((b, i) => {
        const when = at + (d.mode === 'count' ? (1.4 * i) / big.length : 0);
        if (typeof b === 'function') b(t, when, d.mode === 'count' ? 'pop' : 'slide_up');
        else b.setAttribute('opacity', AC.clamp((t - when) / 0.2));
      });
      if (bigLabel) AC.applyMotion(bigLabel, 'fade', t, at + 0.5);
      AC.applyMotion(times, 'pop', t, at + (d.mode === 'count' ? 1.4 : 0.6));
      if (note) AC.applyMotion(note, 'fade', t, at + 1.0);
    };
  };
})();
