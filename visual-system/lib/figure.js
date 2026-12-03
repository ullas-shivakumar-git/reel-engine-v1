// The rig. A figure is six SVG elements plus a two-dot-and-an-arc face.
// A pose is a list of joint angles; animation is interpolation between poses.
(function () {
  const AC = window.AC;
  const POSES = window.__POSES__;
  const L = { spine: 150, upper_arm: 72, fore_arm: 66, thigh: 86, shin: 80, head: 40, neck: 6, shoulder_drop: 14 };
  const JOINTS = ['spine', 'head', 'shoulder_l', 'elbow_l', 'shoulder_r', 'elbow_r', 'hip_l', 'knee_l', 'hip_r', 'knee_r', 'y'];
  const rad = (d) => (d * Math.PI) / 180;
  const dirR = (a) => [Math.sin(rad(a)), Math.cos(rad(a))];
  const dirL = (a) => [-Math.sin(rad(a)), Math.cos(rad(a))];

  function pose(name) {
    const p = POSES[name] || POSES.standing;
    const out = {};
    for (const j of JOINTS) out[j] = p[j] || 0;
    out.cycle = p.cycle || null;
    out.chair = !!p.chair;
    return out;
  }
  function mix(a, b, k) {
    const o = {};
    for (const j of JOINTS) o[j] = AC.lerp(a[j], b[j], k);
    o.cycle = k < 0.5 ? a.cycle : b.cycle;
    o.chair = k < 0.5 ? a.chair : b.chair;
    return o;
  }

  /** Procedural cycles and idle life, all deterministic in t. */
  function animate(p, t) {
    const q = { ...p };
    q.spine += 1.2 * Math.sin((2 * Math.PI * t) / 3.2);
    q.head += 1.6 * Math.sin((2 * Math.PI * t) / 4.1 + 1);
    q.bob = 0;
    if (p.cycle === 'walk') {
      const s = Math.sin((2 * Math.PI * t) / 0.9);
      q.hip_r = 24 * s; q.hip_l = 24 * s;
      q.knee_r = 18 * Math.max(0, -s); q.knee_l = -18 * Math.max(0, s);
      q.shoulder_r = -20 * s; q.shoulder_l = -20 * s;
      q.bob = -5 * Math.abs(Math.cos((2 * Math.PI * t) / 0.9));
    }
    if (p.cycle === 'bounce') {
      q.bob = -18 * Math.abs(Math.sin((Math.PI * t) / 0.45));
      q.shoulder_l += 8 * Math.sin((2 * Math.PI * t) / 0.45);
      q.shoulder_r += 8 * Math.sin((2 * Math.PI * t) / 0.45 + Math.PI);
    }
    return q;
  }

  function geometry(p) {
    const hip = [0, p.y + (p.bob || 0)];
    const s = rad(p.spine);
    const neck = [hip[0] + Math.sin(s) * L.spine, hip[1] - Math.cos(s) * L.spine];
    const sh = [neck[0] - Math.sin(s) * L.shoulder_drop, neck[1] + Math.cos(s) * L.shoulder_drop];
    const ha = rad(p.spine + p.head);
    const head = [neck[0] + Math.sin(ha) * (L.head + L.neck), neck[1] - Math.cos(ha) * (L.head + L.neck)];
    const limb = (root, a1, a2, l1, l2, dir) => {
      const d1 = dir(a1), d2 = dir(a1 + a2);
      const mid = [root[0] + d1[0] * l1, root[1] + d1[1] * l1];
      return [root, mid, [mid[0] + d2[0] * l2, mid[1] + d2[1] * l2]];
    };
    return {
      hip, neck, head, headAngle: p.spine + p.head,
      armL: limb(sh, p.shoulder_l - p.spine, p.elbow_l, L.upper_arm, L.fore_arm, dirL),
      armR: limb(sh, p.shoulder_r + p.spine, p.elbow_r, L.upper_arm, L.fore_arm, dirR),
      legL: limb(hip, p.hip_l, p.knee_l, L.thigh, L.shin, dirL),
      legR: limb(hip, p.hip_r, p.knee_r, L.thigh, L.shin, dirR),
    };
  }
  const pts = (arr) => arr.map((q) => q[0].toFixed(1) + ',' + q[1].toFixed(1)).join(' ');

  function face(g, expr, mouth, headAngle) {
    g.setAttribute('transform', `rotate(${headAngle.toFixed(2)})`);
    const [eyeL, eyeR, mouthEl, brow] = g.children;
    const big = expr === 'surprised' ? 6.5 : 4.8;
    eyeL.setAttribute('r', big); eyeR.setAttribute('r', big);
    eyeL.setAttribute('cx', -12); eyeR.setAttribute('cx', 12);
    eyeL.setAttribute('cy', -5); eyeR.setAttribute('cy', -5);
    let d;
    if (mouth > 0.05) {
      const h = 3 + 9 * mouth;
      d = `M -9 13 Q 0 ${13 - h} 9 13 Q 0 ${13 + h} -9 13 Z`;
    } else if (expr === 'surprised') d = 'M -6 15 a 6 7 0 1 0 12 0 a 6 7 0 1 0 -12 0';
    else if (expr === 'pleased') d = 'M -14 10 Q 0 26 14 10';
    else if (expr === 'confused') d = 'M -11 16 Q -3 11 2 15 T 12 12';
    else d = 'M -10 14 Q 0 18 10 14';
    mouthEl.setAttribute('d', d);
    mouthEl.setAttribute('fill', mouth > 0.05 || expr === 'surprised' ? 'var(--ink)' : 'none');
    brow.setAttribute('d', expr === 'confused' ? 'M 5 -19 L 19 -23' : expr === 'surprised' ? 'M -18 -20 Q -12 -25 -6 -20 M 6 -20 Q 12 -25 18 -20' : '');
  }

  /**
   * Create a figure. spec: { pose: name | [name, name], expression, flip, talk }
   * Returns { el, update(t, sceneStart, sceneDur) }.
   */
  AC.figure = function (spec, { scale = 1.6 } = {}) {
    const poses = (Array.isArray(spec.pose) ? spec.pose : [spec.pose || 'standing']).slice(0, 2);
    const expr = spec.expression || 'neutral';
    const vb = { x: -230, y: -260, w: 460, h: 450 };
    const svgEl = AC.svg('svg', { viewBox: `${vb.x} ${vb.y} ${vb.w} ${vb.h}`, width: vb.w * scale, height: vb.h * scale, class: 'ac-figure' });
    const sw = AC.tokNum('--line') / scale * 1.25;
    const g = AC.svg('g', { transform: spec.flip ? 'scale(-1,1)' : '' }, svgEl);
    const chair = AC.svg('path', { fill: 'none', stroke: 'var(--muted)', 'stroke-width': sw * 0.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, g);
    const line = { fill: 'none', stroke: 'var(--ink)', 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
    const legL = AC.svg('polyline', line, g), legR = AC.svg('polyline', line, g);
    const spine = AC.svg('line', line, g);
    const armL = AC.svg('polyline', line, g), armR = AC.svg('polyline', line, g);
    const head = AC.svg('circle', { ...line, fill: 'var(--paper)', r: L.head }, g);
    const faceG = AC.svg('g', {}, AC.svg('g', {}, g));
    AC.svg('circle', { fill: 'var(--ink)' }, faceG);
    AC.svg('circle', { fill: 'var(--ink)' }, faceG);
    AC.svg('path', { ...line, 'stroke-width': sw * 0.6 }, faceG);
    AC.svg('path', { ...line, 'stroke-width': sw * 0.5 }, faceG);

    function poseAt(t, start, dur) {
      const local = t - start;
      const a = pose(poses[0]);
      let p = poses[0] === 'standing' || spec.noIntro ? a : mix(pose('standing'), a, AC.progress(local, 0, AC.DUR.pose));
      if (poses[1]) {
        const at = spec.switchAt ?? dur * 0.5;
        p = mix(p, pose(poses[1]), AC.progress(local, at, AC.DUR.pose));
      }
      return animate(p, t);
    }

    return {
      el: svgEl,
      update(t, start, dur) {
        const p = poseAt(t, start, dur);
        const gm = geometry(p);
        legL.setAttribute('points', pts(gm.legL));
        legR.setAttribute('points', pts(gm.legR));
        armL.setAttribute('points', pts(gm.armL));
        armR.setAttribute('points', pts(gm.armR));
        spine.setAttribute('x1', gm.hip[0]); spine.setAttribute('y1', gm.hip[1]);
        spine.setAttribute('x2', gm.neck[0]); spine.setAttribute('y2', gm.neck[1]);
        head.setAttribute('cx', gm.head[0]); head.setAttribute('cy', gm.head[1]);
        faceG.parentNode.setAttribute('transform', `translate(${gm.head[0].toFixed(1)},${gm.head[1].toFixed(1)})`);
        face(faceG, expr, spec.talk ? AC.mouthAt(t) : 0, gm.headAngle);
        chair.setAttribute('d', p.chair ? `M -40 ${p.y + 22} L 110 ${p.y + 22} M -30 ${p.y + 22} L -30 165 M 100 ${p.y + 22} L 100 165 M -40 ${p.y + 22} L -48 ${p.y - 70}` : '');
      },
    };
  };

  AC.figureGround = 165; // local y of the feet
})();
