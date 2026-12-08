// The judge (prompt20) and the viewer test (prompt21), roadmap S5. Text models only.
//
// The judge compares the PLAN (each line and the shot meant to show it) with what the describer
// SAW, plus the code notes, and writes notes in the one format. Without a description (no Gemini
// key, or the describer failed) it judges from the plan alone, and says so.
// The viewer test plays an impatient phone viewer, beat by beat, giving a predicted drop-off point.
// Neither gives scores: small models praise everything (R2 test v1).
import { note } from './notes.js';
import { planFacts } from './describer.js';

const str = (x, n) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const arr = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);

/** The video beat by beat, as both reviewers read it. */
function beatTable(script, scenes, described) {
  return script.beats.map((b) => {
    const shots = scenes.filter((s) => s.beat_id === b.id);
    const plan = planFacts(scenes, b.id);
    const d = described?.find((x) => x.id === b.id);
    const seen = d ? `objects: ${d.objects.join(', ') || '-'}; text: ${d.screen_text.join(' | ') || '-'}; motion: ${d.motion || '-'}` : '(not described)';
    return `[${b.id} ${b.role}] LINE: ${b.text}
   PLANNED: ${shots.map((s) => s.template).join(' then ')}; labels: ${plan.labels.join(' | ') || '-'}; pictures: ${plan.art.join(', ') || '-'}
   SEEN: ${seen}`;
  }).join('\n');
}

export const JUDGE_SYSTEM = 'You review a finished stick-figure explainer short against its plan. You report specific problems only, each tied to one beat, with evidence. No scores, no praise, no general advice. Return JSON only.';

export function judgePrompt({ script, scenes, described, codeNotes }) {
  return `${beatTable(script, scenes, described)}

Already found by code (do not repeat these): ${codeNotes.map((n) => `${n.beat || '-'}: ${n.issue}`).join('; ') || '-'}

${described ? 'Compare PLANNED with SEEN, and both with the LINE.' : 'There is no description of the video: judge the PLANNED pictures against the LINE only.'} Report up to 8 real problems:
- "mismatch": the picture does not show what the line says, or what was planned is not what was seen
- "fit": the kind of picture does not fit the line (e.g. a split for something that only changes)
- "gap": no kind of picture we have could show this line well (a missing kit)
- "clutter": too many things fighting for attention
- "motion": motion that confuses, or happens where the eye is not looking
Return {"notes": [{"beat": "b3", "kind": "mismatch|fit|gap|clutter|motion", "severity": "fix|polish", "issue": "max 15 words", "evidence": "what you saw or read, max 20 words", "fix": "max 15 words"}]} (an empty list is a fine answer).`;
}

export function shapeJudge(res, script, fromVideo) {
  const ids = new Set(script.beats.map((b) => b.id));
  return arr(res?.notes, 8).filter((n) => ids.has(String(n?.beat)) && str(n?.issue, 5) && str(n?.evidence, 3)).map((n) => note({
    gate: n.kind === 'gap' || n.kind === 'fit' ? 'R3' : 'R5', by: 'ai:judge', beat: String(n.beat),
    severity: n.kind === 'gap' ? 'polish' : n.severity === 'polish' ? 'polish' : 'fix',
    issue: str(n.issue, 160), evidence: `${fromVideo ? '' : '(from the plan) '}${str(n.evidence, 160)}`, fix_hint: str(n.fix, 160),
    fix_route: n.kind === 'gap' ? 'you' : 'director', key: `ai:judge|${n.beat}|${n.kind}`,
  }));
}

export const VIEWER_SYSTEM = 'You are a typical viewer scrolling YouTube Shorts on a phone: honest and impatient, you decide in two seconds whether to keep watching. Return JSON only.';

export function viewerPrompt({ script, scenes, described }) {
  return `The video, beat by beat:
${beatTable(script, scenes, described)}

For each beat: are you still watching? "stay", "maybe" or "gone", with one honest reason (max 12 words).
Also: in the first 3 seconds, would you stop scrolling, and why? At the end, would you share it, and what would you say?
Return {"beats": [{"id": "b1", "verdict": "stay|maybe|gone", "reason": "..."}], "first3s": {"stop": true, "why": "..."}, "share": {"would": false, "say": "..."}}`;
}

/** The viewer's answers, a predicted retention curve (100% at the start), and notes where they leave. */
export function shapeViewer(res, script) {
  const got = new Map(arr(res?.beats, 20).map((b) => [String(b?.id), b]));
  const KEEP = { stay: 0.97, maybe: 0.88, gone: 0.65 };
  let left = res?.first3s?.stop === false ? 60 : 100;
  const beats = script.beats.map((b) => {
    const g = got.get(b.id);
    const verdict = ['stay', 'maybe', 'gone'].includes(g?.verdict) ? g.verdict : 'stay';
    left = Math.round(left * KEEP[verdict]);
    return { id: b.id, verdict, reason: str(g?.reason, 100), retained: left };
  });
  // leaving at the closing call to action is normal, not a problem with the video
  const cta = new Set(script.beats.filter((b) => b.role === 'cta').map((b) => b.id));
  const notes = beats.filter((b) => b.verdict === 'gone' && !cta.has(b.id)).map((b) => note({ gate: 'R6', by: 'ai:viewer', beat: b.id, severity: 'fix', issue: `A viewer would leave here: ${b.reason || 'no reason given'}`, fix_hint: 'make the picture change sooner, or cut the line shorter', fix_route: 'director', key: `ai:viewer|${b.id}` }));
  if (res?.first3s?.stop === false) notes.unshift(note({ gate: 'R6', by: 'ai:viewer', beat: script.beats[0].id, severity: 'fix', issue: `The first 3 seconds would not stop the scroll: ${str(res.first3s.why, 100)}`, fix_hint: 'show the surprise in the first second', fix_route: 'you', key: 'ai:viewer|hook' }));
  return { beats, first3s: { stop: res?.first3s?.stop !== false, why: str(res?.first3s?.why, 120) }, share: { would: Boolean(res?.share?.would), say: str(res?.share?.say, 140) }, notes };
}
