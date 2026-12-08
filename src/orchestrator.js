// Orchestrator. Every stage is a pure function of state.json + the visual system, with
// outputs serialised into runs/<job_id>/. On restart it resumes at the first incomplete stage.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './core/config.js';
import { runDir, readJson, writeJson } from './core/paths.js';
import { loadState, saveState, artifact } from './core/state.js';
import { log, setLogFile } from './core/log.js';
import { withTimeout, round } from './core/util.js';
import { probeDuration } from './core/tools.js';
import { llmAvailable } from './llm/index.js';


import { findRecording, findRetakes, spliceRetakes, cleanVoice, levelVoice } from './voice/process.js';
import { aiVoiceOn, speakScript, beatsFromSpans, estimateWords } from './voice/tts.js';
import { transcribeWords, mapBeats } from './voice/align.js';
import { measure, coach, writeCoachReport, pauseSurgery, paceFactors, applyPace } from './voice/director.js';
import { decode, writeWav } from './voice/pcm.js';
import { designScenes, finaliseScenes, assertInvariants } from './generation/scenes.js';
import { composeHtml, renderVideo, stillFrame, videoQc } from './generation/render.js';
import { assemble, validateOutput } from './generation/assemble.js';
import { publish } from './publish/publish.js';
import { makeSoundPlan, mixSound } from './sound/index.js';

/** A short fingerprint of the shots, so a sound plan is only reused for the same shots. */
export const scenesKey = (scenes) => scenes.map((x) => `${x.beat_id}:${x.template}:${x.start.toFixed(2)}`).join('|');

export class Blocked extends Error {
  constructor(msg, extra = {}) {
    super(msg);
    Object.assign(this, extra);
  }
}

const A = (s, f) => artifact(s, f);
const J = (s, f) => readJson(A(s, f));

// ---------------- Phase B: GENERATION ----------------
// Starts when your recording (vo.wav) arrives, or straight away with the AI voice. One AI call: the animation.

/**
 * Who speaks this run: your recording if vo.wav is in the run folder, otherwise the AI voice
 * (when "voice.source" is "ai" in engine.config.json, the default).
 */
const usesAiVoice = (s) => !findRecording(runDir(s.job_id)) && aiVoiceOn();

const GENERATION = [
  {
    name: 'voice',
    cap: 600, // the AI voice takes about a minute for a 60 s script (first run: + model download)
    async run(s) {
      const dir = runDir(s.job_id);
      if (usesAiVoice(s)) {
        // the words are frozen once you approve them in Studio; the voice is made from those words
        if (!s.script_approved_at) throw new Blocked('approve the script in Studio first (step 1), then make the voice');
        // AI voice: speak each line, then only level the loudness. The microphone clean-up chain
        // (denoise, gate, de-ess…) is for real recordings and would only hurt a clean AI voice.
        const info = await speakScript(J(s, 'script.json').beats, A(s, 'vo_ai.wav'), A(s, 'vo_ai.json'));
        await levelVoice(A(s, 'vo_ai.wav'), A(s, 'vo_clean.wav'));
        return { voice: 'ai', speaker: info.voice, processed_audio: 'vo_clean.wav', raw_sec: info.total_sec };
      }
      const rec = findRecording(dir);
      if (!rec) throw new Blocked('no recording yet (vo.wav)');
      let src = rec;
      const retakes = findRetakes(dir);
      const applied = [];
      if (retakes.length && fs.existsSync(A(s, 'timings_raw.json'))) {
        src = await spliceRetakes(rec, retakes, J(s, 'timings_raw.json').beats, A(s, 'vo_spliced.wav'));
        applied.push(...retakes.map((r) => r.beat));
        // a spliced take becomes the new base for future retakes
        fs.copyFileSync(src, A(s, 'vo_base.wav'));
        for (const r of retakes) fs.renameSync(r.file, r.file.replace(/retake_/, 'applied_retake_'));
      } else if (fs.existsSync(A(s, 'vo_base.wav')) && fs.statSync(A(s, 'vo_base.wav')).mtimeMs > fs.statSync(rec).mtimeMs) {
        src = A(s, 'vo_base.wav');
      }
      await cleanVoice(src, A(s, 'vo_clean.wav'));
      const raw = await probeDuration(src);
      return { raw_audio: path.basename(src), processed_audio: 'vo_clean.wav', raw_sec: round(raw, 2), retakes_applied: applied };
    },
  },
  {
    name: 'align',
    cap: 420,
    async run(s) {
      const dir = runDir(s.job_id);
      const script = J(s, 'script.json');
      const total = await probeDuration(A(s, 'vo_clean.wav'));
      if (usesAiVoice(s)) {
        // AI voice: the line boundaries are exact (each line was spoken on its own). Whisper only
        // adds the time of each word, for cue words and captions.
        const info = J(s, 'vo_ai.json');
        let words, source = 'whisper';
        try {
          words = await transcribeWords(A(s, 'vo_clean.wav'), dir);
        } catch (e) {
          log.warn(`align: whisper failed (${e.message.split('\n')[0]}); word times are estimated from line lengths`);
          words = estimateWords(script.beats, info.beats);
          source = 'estimated';
        }
        const beats = beatsFromSpans(info.beats, total);
        // how well whisper heard the AI: for information only, never a reason to stop
        const diff = source === 'whisper' ? mapBeats(script.beats, words, total).transcript_diff : null;
        writeJson(A(s, 'timings_raw.json'), { audio: 'vo_clean.wav', total_sec: round(total), beats, words, word_source: source, transcript_diff: diff });
        return { words: words.length, word_source: source, transcript_diff: diff };
      }
      const words = await transcribeWords(A(s, 'vo_clean.wav'), dir);
      const mapped = mapBeats(script.beats, words, total);
      writeJson(A(s, 'timings_raw.json'), { audio: 'vo_clean.wav', total_sec: round(total), beats: mapped.beats, words, transcript_diff: mapped.transcript_diff });
      const cfgV = config().voice;
      if (mapped.transcript_diff > cfgV.max_transcript_diff) {
        const bad = mapped.beats.filter((b) => b.match < 0.6).map((b) => b.id);
        throw new Blocked(`transcript differs from the script by ${Math.round(mapped.transcript_diff * 100)}% (limit ${cfgV.max_transcript_diff * 100}%). Check beats: ${bad.join(', ') || 'all'}. Re-record those as retake_<beat>.wav, or the whole read as vo.wav.`, { beats: bad });
      }
      return { words: words.length, transcript_diff: mapped.transcript_diff };
    },
  },
  {
    name: 'director',
    cap: 240,
    async run(s) {
      const script = J(s, 'script.json');
      const tr = J(s, 'timings_raw.json');
      if (usesAiVoice(s)) {
        // AI voice: nothing to coach or correct. The timings from alignment are final.
        fs.copyFileSync(A(s, 'vo_clean.wav'), A(s, 'vo_final.wav'));
        writeJson(A(s, 'timings.json'), {
          raw_audio: 'vo_ai.wav',
          processed_audio: 'vo_final.wav',
          total_sec: tr.total_sec,
          beats: tr.beats.map((b) => ({ id: b.id, start: b.start, end: b.end, speech_start: b.speech_start, speech_end: b.speech_end })),
          words: tr.words,
          transcript_diff: tr.transcript_diff,
        });
        const max = config().voice.max_sec;
        if (tr.total_sec > max) {
          throw new Blocked(`the AI read is ${tr.total_sec.toFixed(1)}s, over the ${max}s limit. Shorten the script (Reword line in Studio), or raise "voice.tts.speed" a little.`);
        }
        return { voice: 'ai', total_sec: tr.total_sec, retake_suggested: [] };
      }
      const d = config().voice.director;
      const samples = await decode(A(s, 'vo_clean.wav'));
      const metrics = measure(samples, tr.beats, script.beats);
      const notes = coach(metrics, d);
      // pause surgery
      let words = tr.words, outSamples = samples, edits = [];
      if (d.pause_surgery) {
        const ps = pauseSurgery(samples, tr.beats, tr.words, d);
        outSamples = ps.samples;
        edits = ps.edits;
        words = tr.words.map((w) => ({ ...w, start: round(ps.map(w.start)), end: round(ps.map(w.end)) }));
      }
      writeWav(A(s, 'vo_paused.wav'), outSamples);
      let total = outSamples.length / 48000;
      let mapped = mapBeats(script.beats, words, total);
      // gentle pace correction per beat
      const factors = paceFactors(metrics, d);
      const tmap = await applyPace(A(s, 'vo_paused.wav'), A(s, 'vo_final.wav'), mapped.beats, factors);
      if (factors.some((f) => f !== 1)) {
        words = words.map((w) => ({ ...w, start: round(tmap(w.start)), end: round(tmap(w.end)) }));
        total = await probeDuration(A(s, 'vo_final.wav'));
        mapped = mapBeats(script.beats, words, total);
      }
      fs.rmSync(A(s, 'vo_paused.wav'), { force: true });
      const totalWords = script.beats.reduce((a, b) => a + b.text.split(/\s+/).length, 0);
      const retakes = writeCoachReport(A(s, 'coach.md'), metrics, notes, { final_sec: total, raw_sec: tr.total_sec, wpm: Math.round((totalWords / total) * 60) });
      const timings = {
        raw_audio: 'vo.wav',
        processed_audio: 'vo_final.wav',
        total_sec: round(total),
        beats: mapped.beats.map((b) => ({ id: b.id, start: b.start, end: b.end, speech_start: b.speech_start, speech_end: b.speech_end })),
        words,
        transcript_diff: tr.transcript_diff,
      };
      writeJson(A(s, 'timings.json'), timings);
      writeJson(A(s, 'director.json'), { metrics, notes, edits, pace_factors: factors });
      const max = config().voice.max_sec;
      if (total > max) {
        const over = total - max;
        const longest = [...metrics].sort((a, b) => b.words - a.words).slice(0, 2).map((m) => m.id);
        throw new Blocked(`processed audio is ${total.toFixed(1)}s, ${over.toFixed(1)}s (~${Math.ceil((over / 60) * 150)} words) over ${max}s. Tighten and re-record ${longest.join(', ')} as retakes, or re-read faster.`, { beats: longest });
      }
      return { total_sec: round(total, 2), retake_suggested: retakes, pauses_edited: edits.length, pace_changed: factors.filter((f) => f !== 1).length };
    },
  },
  {
    // Shots come from, in order: Studio (board.json, what you directed), the shot sheet Ideation
    // planned (dossier.json "shots"), and an AI call only for beats that still have no shot.
    name: 'animation',
    cap: 300,
    async run(s) {
      const script = J(s, 'script.json');
      const timings = J(s, 'timings.json');
      const concept = J(s, 'concept.json');
      const dossier = readJson(A(s, 'dossier.json'), null);
      let raw;
      const cached = A(s, 'scenes_raw.json');
      // directed in Studio: use it as is. A board marked planned:false is only the rough draft
      // Studio shows before the voice exists; the shot planner replaces it.
      const board = readJson(A(s, 'board.json'), null);
      if (board?.shots?.length && board.planned !== false) raw = { scenes: board.shots, source: 'studio' };
      else if (fs.existsSync(cached) && J(s, 'scenes_raw.json').beats === script.beats.length && !(J(s, 'scenes_raw.json').source === 'heuristic' && llmAvailable())) raw = J(s, 'scenes_raw.json');
      else {
        raw = await designScenes(s, { concept, script, timings, dossier, planned: Array.isArray(dossier?.shots) ? dossier.shots : [] });
        raw.beats = script.beats.length;
        writeJson(cached, raw);
      }
      const { scenes, fixes } = finaliseScenes(raw.scenes, script, timings, s.fps);
      const errs = assertInvariants(scenes, timings, s.fps);
      if (errs.length) throw new Error(`scene invariants failed: ${errs.join('; ')}`);
      writeJson(A(s, 'scenes.json'), { scenes, source: raw.source, fixes });
      return { count: scenes.length, source: raw.source, fixes: fixes.length };
    },
  },
  {
    name: 'render',
    cap: () => config().render.max_render_sec + 120,
    async run(s) {
      const dir = runDir(s.job_id);
      const { scenes } = J(s, 'scenes.json');
      const timings = J(s, 'timings.json');
      const html = composeHtml(A(s, 'render.html'), { scenes, words: timings.words, fps: s.fps });
      const max = config().render.max_attempts;
      let last;
      for (let attempt = 1; attempt <= max; attempt++) {
        try {
          const r = await renderVideo({ htmlFile: html, totalSec: timings.total_sec, fps: s.fps, outFile: A(s, 'video.mp4'), workDir: dir, maxRenderSec: s.max_render_sec });
          const qc = [...r.qcIssues, ...(await videoQc(A(s, 'video.mp4'), { expectFrames: r.frames, fps: r.fps }))];
          writeJson(A(s, 'qc.json'), qc);
          const hard = qc.filter((q) => ['frame_count', 'blank_frame', 'template_missing', 'template_error', 'resolution'].includes(q.check));
          if (hard.length) throw new Error(`render QC failed: ${hard.map((q) => `${q.check} ${q.scene || ''} ${q.detail}`).join('; ')}`);
          const hook = scenes[0];
          await stillFrame(html, hook.start + Math.min(1.5, hook.duration * 0.85), A(s, 'thumbnail.png'));
          if (qc.length) log.warn(`render QC warnings: ${qc.map((q) => `${q.scene} ${q.check}: ${q.detail}`).join(' | ')}`);
          return { fps: r.fps, frames: r.frames, render_sec: r.render_sec, qc_warnings: qc.length, attempt };
        } catch (e) {
          last = e;
          log.warn(`render attempt ${attempt}/${max} failed: ${e.message.split('\n')[0]}`);
        }
      }
      throw last;
    },
  },
  {
    // the Sound Engine: action, emotion and ambience sounds on spoken words (sound.json).
    // Kept if you already planned them in Studio (the pilot) and the shots have not changed since.
    name: 'sound',
    cap: 300,
    async run(s) {
      const script = J(s, 'script.json');
      const timings = J(s, 'timings.json');
      const { scenes } = J(s, 'scenes.json');
      const have = readJson(A(s, 'sound.json'), null);
      const fresh = have?.for_scenes === scenesKey(scenes);
      const plan = fresh ? have : await makeSoundPlan(s, { script, scenes, timings });
      if (!fresh) writeJson(A(s, 'sound.json'), { ...plan, for_scenes: scenesKey(scenes) });
      return { cues: plan.cues.length, beds: plan.beds.length, source: plan.source, kept: Boolean(fresh) };
    },
  },
  {
    // empty for now: the explainer and story formats are voice-only
    name: 'music',
    cap: 10,
    async run() {
      return { skipped: 'empty slot' };
    },
  },
  {
    name: 'assemble',
    cap: 240,
    async run(s) {
      const timings = J(s, 'timings.json');
      // voice + planned sounds first, so loudness is set on the whole mix
      const plan = readJson(A(s, 'sound.json'), null);
      let voiceFile = A(s, 'vo_final.wav'), sounds = 0;
      if (plan && (plan.cues.length || plan.beds.length)) {
        sounds = (await mixSound({ voiceFile, plan, totalSec: timings.total_sec, outFile: A(s, 'vo_sound.wav') })).sounds;
        voiceFile = A(s, 'vo_sound.wav');
      }
      const r = await assemble({ videoFile: A(s, 'video.mp4'), voiceFile, totalSec: timings.total_sec, outFile: A(s, 'final.mp4'), workDir: runDir(s.job_id), seed: s.job_id, music: false });
      const v = await validateOutput(A(s, 'final.mp4'));
      writeJson(A(s, 'validation.json'), v);
      if (!v.ok) throw new Blocked(`output validation failed: ${v.issues.join('; ')}`, { exit: 'built_not_published' });
      return { music: r.music, sounds, loudness: r.loudness, duration: round(v.duration, 2), size_mb: v.size_mb };
    },
  },
  {
    // empty slot for now: nothing is checked
    name: 'censor',
    cap: 10,
    async run() {
      return { skipped: 'empty slot' };
    },
  },
  {
    name: 'publish',
    cap: 900,
    async run(s) {
      const script = J(s, 'script.json');
      const concept = J(s, 'concept.json');
      // sounds that need a credit (for example CC BY) are credited in the description automatically
      const credits = readJson(A(s, 'sound.json'), null)?.credits || [];
      const metadata = credits.length ? { ...script.metadata, description: `${script.metadata.description || ''}\n\nSounds: ${credits.join('; ')}`.trim() } : script.metadata;
      try {
        const r = await publish({ state: s, finalFile: A(s, 'final.mp4'), thumbFile: A(s, 'thumbnail.png'), metadata, slug: concept.topic_slug });
        return { ...r, at: new Date().toISOString() };
      } catch (e) {
        throw new Blocked(`publish failed: ${e.message}`, { exit: 'built_not_published' });
      }
    },
  },
];

export const STAGES = { generation: GENERATION };

async function runStages(s, stages) {
  setLogFile(A(s, 'run.log'));
  const runCap = config().run.max_run_sec * 1000;
  const t0 = Date.now();
  for (const st of stages) {
    if (s.completed.includes(st.name)) continue;
    const remaining = runCap - (Date.now() - t0);
    const cap = Math.min((typeof st.cap === 'function' ? st.cap() : st.cap) * 1000, remaining);
    log.debug(`generation: ${st.name} starting`);
    const ts = Date.now();
    try {
      const out = await withTimeout(st.run(s), cap, `stage ${st.name}`);
      s.outputs[st.name] = out;
      s.completed = [...new Set([...s.completed, st.name])];
      s.stage = st.name;
      s.timings_sec[st.name] = round((Date.now() - ts) / 1000, 1);
      saveState(s);
      log.info(`generation: ${st.name} done (${s.timings_sec[st.name]}s)`);
      log.debug(`${st.name}: ${JSON.stringify(out).slice(0, 400)}`);
    } catch (e) {
      s.timings_sec[st.name] = round((Date.now() - ts) / 1000, 1);
      s.errors.push({ stage: st.name, at: new Date().toISOString(), message: e.message });
      if (e instanceof Blocked) {
        s.exit = e.exit || 'awaiting_audio';
        s.phase = e.exit === 'built_not_published' ? 'generation' : 'awaiting_audio';
        s.blocked = { stage: st.name, reason: e.message, beats: e.beats || [] };
        saveState(s);
        log.warn(`${st.name}: ${e.message}`);
        return s;
      }
      s.exit = 'failed';
      s.stage_failed = st.name;
      saveState(s);
      log.error(`${st.name} failed: ${e.message}`);
      throw e;
    }
  }
  return s;
}

/** Phase B: Generation. `from` re-runs from that stage (e.g. after retakes: 'voice'); `until` stops after that stage. */
export async function runGeneration(jobId, { from, until } = {}) {
  let s = loadState(jobId);
  if (from) {
    const names = GENERATION.map((x) => x.name);
    const idx = names.indexOf(from);
    s.completed = s.completed.filter((n) => !names.slice(idx).includes(n));
  }
  s.phase = 'generation';
  s.exit = null;
  delete s.blocked;
  saveState(s);
  const stop = until ? GENERATION.findIndex((x) => x.name === until) : -1;
  s = await runStages(s, stop >= 0 ? GENERATION.slice(0, stop + 1) : GENERATION);
  if (stop >= 0) return s;
  if (!s.exit) {
    s.exit = 'shipped';
    s.shipped_at = new Date().toISOString();
    saveState(s);
  }
  return s;
}

/** Publish-only retry for built_not_published. */
export async function retryPublish(jobId) {
  return runGeneration(jobId, { from: 'publish' });
}

export function isStale(s) {
  if (s.exit !== 'awaiting_audio' || !s.awaiting_since) return false;
  return Date.now() - Date.parse(s.awaiting_since) > config().run.stale_after_hours * 3600e3;
}
