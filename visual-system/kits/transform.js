// Kit: transform. One thing passes through a step and comes out changed.
//
//   [before] ──▶ [stage] ──▶ [after]
//    label        label        label
//
//   temperature
//   [██████████████░░░░░]   the gauge slides from one level to the other on the cue word
//
// Works for any "A becomes B": water to ice in a freezer, hot gas to cold liquid through a
// valve, dough to bread in an oven. The stage is optional; so is the gauge.
(function () {
  const AC = window.AC, K = AC.KIT;

  AC.templates.transform = function (root, s) {
    const d = s.data;
    const before = d.before || {}, after = d.after || {};
    const head = AC.headline(root, s, d.headline);
    const svg = AC.kitSvg(root);
    const gauge = Boolean(d.gauge);
    // the row of pictures sits higher when a gauge needs room below it
    const cy = gauge ? K.top + 230 : (K.top + K.bottom) / 2 - 20;
    const hasStage = AC.hasArt(d.stage);

    // positions: right edge stays left of x 940, clear of the platform buttons
    const ax = hasStage ? 230 : 270, bx = hasStage ? 830 : 790, sx = 530;
    const size = hasStage ? 200 : 240;

    // when things happen: the "before" first, then the change on its word
    const [startAt, changeAt0] = AC.steps(s, ['', d.at || ''], { from: 0.06, to: 0.45 });
    const changeAt = Math.max(changeAt0, startAt + 1.0);

    const A = AC.hasArt(before.art) ? AC.kitThing(root, s, before.art, ax, cy, size) : null;
    const B = AC.hasArt(after.art) ? AC.kitThing(root, s, after.art, bx, cy, size) : null;
    const S = hasStage ? AC.kitThing(root, s, d.stage, sx, cy, 170) : null;

    // arrows: into the stage in the "before" colour, out of it in the "after" colour
    const gap = size / 2 + 20;
    const arrows = hasStage
      ? [AC.ray(svg, [[ax + gap, cy], [sx - 100, cy]], AC.kitColor(before.color), { width: 14 }),
        AC.ray(svg, [[sx + 100, cy], [bx - gap, cy]], AC.kitColor(after.color), { width: 14 })]
      : [AC.ray(svg, [[ax + gap, cy], [bx - gap, cy]], AC.kitColor(after.color), { width: 16 })];

    // a label box is 260 wide under its picture, kept inside the safe area (right edge 925)
    const label = (text, x, color) => (text ? AC.kitText(root, s, text, { left: Math.max(80, Math.min(x - 130, 925 - 260)), top: cy + size / 2 + 10, width: 260, height: 70 }, { size: AC.tokNum('--type-small'), color: AC.kitTextColor(color) }) : null);
    const aLabel = label(before.label, ax, before.color);
    const bLabel = label(after.label, bx, after.color);
    const sLabel = hasStage && d.stage_label ? AC.kitText(root, s, d.stage_label, { left: sx - 130, top: cy - 85 - 80, width: 260, height: 64 }, { size: AC.tokNum('--type-small') }) : null;

    // the gauge: a rounded track with a fill that slides from one level to the other
    let drawGauge = null;
    if (gauge) {
      const gx = 160, gw = 760, gy = cy + size / 2 + 200, gh = 56;
      const name = AC.kitText(root, s, d.gauge, { left: gx, top: gy - 84, width: gw, height: 70 }, { size: AC.tokNum('--type-small') });
      const g = AC.svg('g', {}, svg);
      AC.svg('rect', { x: gx, y: gy, width: gw, height: gh, rx: gh / 2, fill: 'var(--paper)', stroke: 'var(--ink)', 'stroke-width': AC.tokNum('--line-thin') }, g);
      const fill = AC.svg('rect', { x: gx + 6, y: gy + 6, height: gh - 12, rx: (gh - 12) / 2 }, g);
      const from = AC.clamp((d.gauge_from ?? 90) / 100), to = AC.clamp((d.gauge_to ?? 15) / 100);
      drawGauge = (t) => {
        const show = AC.progress(t, startAt + 0.3, 0.4);
        g.setAttribute('opacity', show);
        AC.applyMotion(name, 'fade', t, startAt + 0.3);
        const k = AC.progress(t, changeAt, 1.1);
        const level = from + (to - from) * k;
        fill.setAttribute('width', Math.max(gh - 12, (gw - 12) * level).toFixed(1));
        fill.setAttribute('fill', AC.kitColor(k < 0.5 ? before.color : after.color));
      };
    }

    return (t) => {
      head(t);
      if (A) A(t, startAt);
      if (aLabel) AC.applyMotion(aLabel, 'fade', t, startAt + 0.3);
      if (hasStage) {
        arrows[0]((t - startAt - 0.4) / 0.7);
        S(t, startAt + 0.5);
        if (sLabel) AC.applyMotion(sLabel, 'fade', t, startAt + 0.7);
        arrows[1]((t - changeAt) / 0.7);
      } else {
        arrows[0]((t - changeAt) / 0.8);
      }
      if (B) B(t, changeAt + 0.5);
      if (bLabel) AC.applyMotion(bLabel, 'fade', t, changeAt + 0.8);
      if (drawGauge) drawGauge(t);
    };
  };
})();
