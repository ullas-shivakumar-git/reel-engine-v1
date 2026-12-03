// The script contract, the read sheet you record from, and the fact sheet.
import fs from 'node:fs';
import { config } from '../core/config.js';
import { wordCount } from '../core/util.js';

/** The script contract: downstream stages depend on this structure. */
export function validateScript(beats) {
  const s = config().script;
  const errs = [];
  const total = beats.reduce((a, b) => a + wordCount(b.text), 0);
  if (beats.length < s.min_beats || beats.length > s.max_beats) errs.push(`beat count ${beats.length}, need ${s.min_beats}-${s.max_beats}`);
  if (total < s.min_words || total > s.max_words) errs.push(`total words ${total}, need ${s.min_words}-${s.max_words}`);
  for (const b of beats) {
    const n = wordCount(b.text);
    if (!n) errs.push(`${b.id} is empty`);
    if (n > s.max_beat_words) errs.push(`${b.id} has ${n} words, max ${s.max_beat_words}`);
    if (/[()[\]{}*_#@<>|~^\\]|https?:|www\./.test(b.text)) errs.push(`${b.id} has unspeakable characters or a stage direction`);
    if (/\b[A-Z]{2,}[a-z]*\d+|\d+[a-z]{3,}\d+/.test(b.text)) errs.push(`${b.id} has an unpronounceable string`);
    if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(b.text)) errs.push(`${b.id} has an emoji`);
  }
  return { ok: errs.length === 0, errors: errs, word_count: total, est_sec: Math.round((total / config().script.wpm) * 60) };
}

/** script.txt: one beat per line, pauses marked, stress words in CAPS. */
export function writeReadSheet(file, state, concept, script) {
  const v = validateScript(script.beats);
  const lines = [
    `ANYTHINGCLUB READ SHEET  ·  ${concept.title}`,
    `job ${state.job_id}`,
    `${v.word_count} words  ·  about ${v.est_sec}s at 150 wpm  ·  hard limit 60s`,
    '',
    'HOW TO READ: calm, dry, a little amused. Let each line land. Pause at every  ——  (about half a second).',
    'CAPS = lean on that word. Fluff a line? Pause, then reread the whole line. The engine keeps the last take.',
    `Save as  vo.wav  in  runs/${state.job_id}/`,
    'Retake one beat later: save it as  retake_b3.wav  (etc.) and run  ace resume.',
    '',
    '────────────────────────────────────────',
    '',
  ];
  for (const b of script.beats) {
    let text = b.text;
    for (const w of b.stress || []) {
      if (!w) continue;
      const re = new RegExp(`\\b(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})\\b`, 'i');
      text = text.replace(re, (m) => m.toUpperCase());
    }
    lines.push(`[${b.id} · ${b.role}]`);
    lines.push(`    ${text}`);
    lines.push('');
    lines.push('        ——');
    lines.push('');
  }
  fs.writeFileSync(file, lines.join('\n'));
}

/** Parse a hand-written script: one beat per non-empty line. Last line becomes the CTA. */
export function parseManualScript(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  return lines.map((t, i) => ({
    id: `b${i + 1}`,
    text: t,
    role: i === 0 ? 'hook' : i === lines.length - 1 ? 'cta' : i === lines.length - 2 ? 'payoff' : 'body',
    stress: [],
    visual: '',
  }));
}

/** Concept supplied by hand (`new --script`): no LLM needed. */
export function manualConcept(title, slug) {
  return {
    topic_slug: slug,
    title,
    angle: title,
    format: 'explainer',
    target_emotion: 'curiosity',
    payoff: '',
    key_facts: [],
    dataset_ref: null,
    templates_needed: ['title_card', 'figure_scene', 'end_card'],
  };
}

export function writeFactSheet(file, concept) {
  const lines = [
    `# Fact check: ${concept.title}`,
    '',
    `Angle: ${concept.angle}`,
    `Payoff: ${concept.payoff}`,
    '',
    'You are the only fact-checker in this pipeline. Verify each claim before you record.',
    '',
    ...(concept.key_facts || []).map((f, i) => `${i + 1}. [ ] ${f.fact}\n   verify: ${f.source_hint}`),
    '',
  ];
  fs.writeFileSync(file, lines.join('\n'));
}
