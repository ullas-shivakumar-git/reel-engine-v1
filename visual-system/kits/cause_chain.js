// Kit: cause_chain. Cards top to bottom, joined by arrows; each card appears on its word.
// The last card is the conclusion and gets the accent colour.
//
//   ┌──────────────────┐
//   │ [art] first cause │
//   └────────┬─────────┘
//            ▼
//   ┌──────────────────┐
//   │  so this happens  │
//   └──────────────────┘
(function () {
  const AC = window.AC, K = AC.KIT;

  AC.templates.cause_chain = function (root, s) {
    const d = s.data;
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const steps = d.steps || [];
    const n = steps.length;
    const h = n > 3 ? 132 : 150, gap = n > 3 ? 56 : 70;
    const total = n * h + (n - 1) * gap;
    const top0 = K.top + Math.max(0, (K.bottom - K.top - total) / 2);
    const left = 95, width = 820; // right edge 915: clear of the platform buttons
    const times = AC.steps(s, steps.map((x) => x.at || ''), { from: 0.08, to: 0.72 });

    const cards = steps.map((st, i) => {
      const top = top0 + i * (h + gap);
      const card = AC.box(root, { left, top, width, height: h, cls: 'ac-kit-card' });
      if (i === n - 1 && n > 1) card.style.borderColor = 'var(--accent)';
      const art = AC.hasArt(st.art);
      if (art) {
        card.thing = AC.kitThing(card, s, st.art, 20 + (h - 30) / 2, h / 2 - 4, h - 34);
      }
      AC.text(card, { text: st.text || '', left: art ? h + 10 : 30, top: 8, width: width - (art ? h + 40 : 60), height: h - 24, size: AC.tokNum('--type-body'), sceneId: s.id, cls: 'ac-label', align: art ? 'left' : 'center' });
      return card;
    });
    const arrows = steps.slice(1).map((_, i) => {
      const y0 = top0 + i * (h + gap) + h + 6, y1 = y0 + gap - 12;
      return AC.ray(svg, [[540, y0], [540, y1]], 'var(--accent)', { width: 12 });
    });

    return (t) => {
      head(t);
      cards.forEach((c, i) => {
        AC.applyMotion(c, 'slide_up', t, times[i]);
        if (c.thing) c.thing(t, times[i] + 0.1);
      });
      arrows.forEach((a, i) => a((t - (times[i + 1] - 0.35)) / 0.3));
    };
  };
})();
