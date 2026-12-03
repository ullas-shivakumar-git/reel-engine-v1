// Timeline + seek. The renderer calls window.__seek(t) for every frame; nothing runs on
// a real clock, so a slow machine produces the same video as a fast one.
(function () {
  const AC = window.AC;
  const scenes = window.__SCENES__ || [];
  const words = window.__WORDS__ || [];
  const stage = document.getElementById('stage');
  const mounted = [];
  let groups = [], hideCaptions = new Set(), capBox, shownGroup = null;

  // Text is fitted at build time, so the self-hosted font must be loaded first.
  window.__ready = Promise.all([
    document.fonts.load('700 60px "AC Hand"'),
    document.fonts.load('400 60px "AC Hand"'),
  ]).then(() => {
    build();
    return true;
  });

  function build() {
  for (const s of scenes) {
    const root = AC.el('div', 'ac-scene', stage);
    root.dataset.scene = s.id;
    const tpl = AC.templates[s.template];
    if (!tpl) {
      AC.qcIssues.push({ scene: s.id, check: 'template_missing', detail: s.template });
      continue;
    }
    root.classList.add('on'); // must be laid out for text fitting
    const cam = AC.el('div', 'ac-cam', root);
    const hud = AC.el('div', 'ac-hud', root);
    cam.hud = hud;
    AC.background(cam, s.bg);
    let update;
    try {
      update = tpl(cam, s);
    } catch (e) {
      AC.qcIssues.push({ scene: s.id, check: 'template_error', detail: String(e && e.message) });
      update = () => {};
    }
    root.classList.remove('on');
    mounted.push({ s, root, cam, update, camera: AC.camera(s) });
  }

  // --- captions: phrase groups from word timings, current word highlighted ---
  capBox = AC.el('div', '', stage);
  capBox.id = 'captions';
  const Z = AC.ZONES.caption;
  Object.assign(capBox.style, { left: Z.left + 'px', top: Z.top + 'px', width: Z.width + 'px', height: Z.height + 'px' });
  const maxWords = AC.tokNum('--caption-max-words') || 4;
  let cur = [];
  words.forEach((w, i) => {
    cur.push(w);
    const next = words[i + 1];
    const brk = !next || cur.length >= maxWords || /[.,!?;:]$/.test(w.w) || next.start - w.end > 0.35;
    if (brk) {
      groups.push(cur);
      cur = [];
    }
  });
  groups.forEach((g, i) => {
    g.from = g[0].start;
    g.to = groups[i + 1] ? Math.min(groups[i + 1][0].start, g[g.length - 1].end + 0.6) : g[g.length - 1].end + 0.6;
  });
  // kinetic text IS the caption on those scenes; the end card has its own words
  hideCaptions = new Set(scenes.filter((s) => s.template === 'end_card' || s.template === 'big_text' || s.captions === false).map((s) => s.id));
  }

  function sceneAt(t) {
    for (const m of mounted) if (t >= m.s.start && t < m.s.start + m.s.duration) return m;
    return mounted[mounted.length - 1];
  }

  window.__seek = function (t) {
    const active = sceneAt(t);
    for (const m of mounted) m.root.classList.toggle('on', m === active);
    if (active) {
      active.update(t);
      active.cam.style.transform = window.__FLAT__ ? 'none' : active.camera(t);
      if (active.s.exit === 'fade') {
        const endIn = active.s.start + active.s.duration - t;
        active.root.style.opacity = AC.clamp(endIn / AC.DUR.exit);
      }
    }
    const g = active && hideCaptions.has(active.s.id) ? null : groups.find((g) => t >= g.from && t < g.to);
    if (g !== shownGroup) {
      capBox.innerHTML = g ? g.map((w, i) => `<span class="cw" data-i="${i}">${AC.plain(w.w).replace(/[<>&]/g, '')}</span>`).join('') : '';
      shownGroup = g;
      if (g) AC.fitText(capBox, AC.tokNum('--type-caption'), 'captions');
    }
    if (g) capBox.querySelectorAll('.cw').forEach((el, i) => el.classList.toggle('now', t >= g[i].start && t < (g[i + 1] ? g[i + 1].start : g.to)));
  };

  /** QC run in-page after layout: overflow, safe areas, data sanity. */
  window.__qc = function () {
    window.__FLAT__ = true; // measure layout without the camera
    const issues = AC.qcIssues.filter((i) => i.scene !== 'captions');
    const W = 1080, H = 1920, S = AC.SAFE;
    for (const m of mounted) {
      const tEnd = m.s.start + m.s.duration - 1 / 60;
      window.__seek(tEnd);
      m.root.querySelectorAll('.ac-text').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (!r.width || !el.textContent.trim()) return;
        const rightInset = r.bottom > H * 0.55 ? S.right : S.left;
        if (r.top < S.top - 1 || r.bottom > H - S.bottom + 1 || r.left < S.left - 1 || r.right > W - rightInset + 1)
          issues.push({ scene: m.s.id, check: 'safe_area', detail: `${el.textContent.trim().slice(0, 40)} @ ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}` });
      });
      if (m.s.template === 'stat_reveal') {
        const box = m.root.querySelector('.ac-stat');
        if (box && box.textContent !== box.dataset.final) issues.push({ scene: m.s.id, check: 'data_sanity', detail: `shows ${box.textContent}, source ${box.dataset.final}` });
      }
    }
    window.__FLAT__ = false;
    return issues;
  };
})();
