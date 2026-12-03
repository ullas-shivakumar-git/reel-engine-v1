// End-to-end self-test. Uses Windows' built-in speech synthesizer as a stand-in for your
// voice so every Generation stage (chain, whisper, director, animation, render, assembly) runs.
// The real pipeline never uses TTS; this exists only to prove the machinery works.
import fs from 'node:fs';
import path from 'node:path';
import { run } from './core/tools.js';
import { createRun, saveState, artifact } from './core/state.js';
import { ROOT, readJson, writeJson, runDir } from './core/paths.js';
import { parseManualScript, validateScript, writeReadSheet } from './ideation/script.js';
import { manualConcept, writeFactSheet } from './ideation/script.js';
import { runGeneration } from './orchestrator.js';
import { log } from './core/log.js';

export const DEMO_SCRIPT = `Almost every solid sinks in its own liquid. Ice floats. Why?
Solid iron sinks in molten iron. Solid wax sinks in melted wax. That is the normal rule.
Water breaks it, and the reason is tiny.
A water molecule is one oxygen holding two hydrogens, shaped like a little boomerang.
In liquid water, the molecules tumble past each other and pack in fairly close.
But as water freezes, each molecule locks onto four neighbours in a roomy six-sided pattern.
So ice takes up about nine percent more space than the water it came from.
Same stuff, more space, lower density. So it floats.
And that is why lakes freeze from the top down, and fish survive the winter underneath.
Follow AnythingClub for one thing explained a day.`;

async function synth(text, outFile) {
  const txt = path.join(path.dirname(outFile), 'demo_tts.txt');
  fs.writeFileSync(txt, text.split(/\r?\n/).join('\n\n'));
  const ps = `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate = 1; $s.SetOutputToWaveFile('${outFile.replace(/'/g, "''")}'); $s.Speak([IO.File]::ReadAllText('${txt.replace(/'/g, "''")}')); $s.Dispose()`;
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  fs.rmSync(txt, { force: true });
}

export async function demo(flags = {}) {
  if (process.platform !== 'win32') throw new Error('demo uses Windows speech synthesis; on other systems record vo.wav yourself and run `ace resume`.');
  const beats = parseManualScript(DEMO_SCRIPT);
  const v = validateScript(beats);
  log.info(`demo script: ${beats.length} beats, ${v.word_count} words, contract ${v.ok ? 'OK' : v.errors.join('; ')}`);
  const s = createRun({ manual: true, demo: true });
  const title = 'Why does ice float?';
  const concept = { ...manualConcept(title, 'why-ice-floats-demo'), payoff: 'Ice is water with more space in it.', key_facts: [
    { fact: 'Water expands by about 9% on freezing', source_hint: 'any physical chemistry text; USGS Water Science School' },
    { fact: 'Ice Ih forms a hexagonal hydrogen-bonded lattice; each molecule bonds to four neighbours', source_hint: 'chemistry textbook, hydrogen bonding chapter' },
  ] };
  writeJson(artifact(s, 'concept.json'), concept);
  writeFactSheet(artifact(s, 'facts.md'), concept);
  writeJson(artifact(s, 'script.json'), {
    beats, word_count: v.word_count, hook_variants: [], hook_selected: 0, read_sheet: 'script.txt',
    metadata: { title: 'Why does ice float when almost nothing else does? #shorts', description: 'Ice breaks the normal rule of solids. Here is why.\n#science #explained #shorts', tags: ['ice', 'water', 'science', 'explained', 'shorts'] },
  });
  // a hand-directed board, the same file Studio writes
  writeJson(artifact(s, 'board.json'), readJson(path.join(ROOT, 'src', 'demo-board.json')));
  // the demo skips Ideation: its script and board are written by hand
  writeReadSheet(artifact(s, 'script.txt'), s, concept, readJson(artifact(s, 'script.json')));
  s.completed = ['ideation'];
  s.exit = 'awaiting_audio';
  saveState(s);
  log.info('synthesising stand-in narration with Windows TTS');
  await synth(DEMO_SCRIPT, path.join(runDir(s.job_id), 'vo.wav'));
  let st = await runGeneration(s.job_id);
  saveState(st);
  console.log(`\nDemo ${st.exit}. Run folder: ${runDir(s.job_id)}`);
  if (st.outputs.publish) console.log(`Video: ${st.outputs.publish.outbox}`);
  if (st.blocked) console.log(`Blocked: ${st.blocked.reason}`);
  return st;
}
