// Kit: compare_two. Two panels side by side; the right one appears on its word.
//
//   ┌────────────┐ ┊ ┌────────────┐
//   │   title     │ ┊ │   title  ✓ │
//   │   [art]     │ ┊ │   [art]     │
//   │   note      │ ┊ │   note      │
//   └────────────┘ ┊ └────────────┘
(function () {
  const AC = window.AC, K = AC.KIT;

  AC.templates.compare_two = function (root, s) {
    const d = s.data;
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const top = K.top + 20, height = K.bottom - K.top - 40, width = 395;
    const [leftAt, rightAt] = AC.steps(s, [d.left?.at || '', d.right?.at || ''], { from: 0.06, to: 0.45 });

    const divider = AC.svg('path', { d: `M515 ${top + 40} L515 ${top + height - 40}`, stroke: 'var(--muted)', 'stroke-width': 6, 'stroke-dasharray': '4 20', 'stroke-linecap': 'round' }, svg);

    function panel(p, left) {
      const card = AC.box(root, { left, top, width, height, cls: 'ac-kit-card' });
      if (p.color && p.color !== 'ink') card.style.borderColor = AC.kitColor(p.color);
      const marked = p.mark && p.mark !== 'none';
      if (p.title) AC.text(card, { text: p.title, left: 16, top: 18, width: width - (marked ? 136 : 32), height: 110, size: AC.tokNum('--type-body'), sceneId: s.id, cls: 'ac-label' });
      const thing = AC.hasArt(p.art) ? AC.kitThing(card, s, p.art, width / 2, height / 2 + 5, 230) : null;
      if (p.note) AC.text(card, { text: p.note, left: 16, top: height - 150, width: width - 32, height: 130, size: AC.tokNum('--type-small'), sceneId: s.id, cls: 'ac-label' });
      const mark = marked ? AC.kitThing(card, s, p.mark, width - 64, 72, 96) : null;
      return (t, at) => {
        AC.applyMotion(card, 'slide_up', t, at);
        if (thing) thing(t, at + 0.15);
        if (mark) mark(t, at + 0.6);
      };
    }
    const L = panel(d.left || {}, 90);
    const R = panel(d.right || {}, 545); // right edge 940: text inside stays clear of the platform buttons

    return (t) => {
      head(t);
      divider.setAttribute('opacity', AC.progress(t, leftAt + 0.2, 0.4));
      L(t, leftAt);
      R(t, Math.max(rightAt, leftAt + 0.6));
    };
  };
})();
