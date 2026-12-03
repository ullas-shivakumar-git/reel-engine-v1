# AnythingClub Engine v1

Stick-figure shorts (explainers and micro-stories) at zero marginal cost.

```
Phase A: IDEATION (automatic, ~8 AI calls)                YOU                 Phase B: GENERATION (automatic, 1 AI call)
trends -> 8 ideas -> 4 storyboards -> 2 stories ->   read script.txt,    narration -> animation -> render ->
round table (director, viewer, judge) -> 1 script    save vo.wav         music (empty) -> censor (empty) -> outbox/
```

## Setup (once)

```
npm install
npm run setup        # fonts, whisper.cpp + base.en model, Chromium
node src/cli.js doctor
```

Needs Node 22.13+ (for the built-in `node:sqlite`). Put at least one free AI key in `.env` (see `.env.example`): Gemini, Groq, OpenRouter, Cerebras, Mistral, or Ollama on your PC. The **AI orchestrator** tries them in order and moves on when one is busy. Check them with `node src/cli.js ai test`. Optional: `YT_API_KEY` adds YouTube Shorts and popular videos to the trends.

On free tiers, providers may use what you send to improve their models. The engine only sends public trend data and video ideas.

## Daily loop

```
node src/cli.js ideate          # Ideation: about 5-15 minutes, ends with runs/<job>/script.txt
#   read script.txt (and facts.md for explainers), record it, save runs/<job>/vo.wav
node src/cli.js watch           # Generation starts by itself when vo.wav appears -> outbox/<date>_<slug>.mp4
```

Upload the video from `outbox/` yourself. `node src/cli.js ideate status` shows every idea, how far it got and why it dropped out. If an AI provider fails partway, running `ideate` again resumes from the last finished stage.

**Retakes.** After Generation, `coach.md` lists lines that read flat, rushed or misread. Record just that line as `retake_b3.wav` in the run folder and run `node src/cli.js generate`.

## Commands

| Command | What |
|---|---|
| `ideate` / `ideate status` | Phase A, or how far today's got |
| `trends [--list] [--no-ai]` | collect trends and let AI pick 20 (Ideation does this itself, once a day) |
| `watch` / `generate [job]` | Phase B, automatic or by hand |
| `rerender [job] --from animation\|render` | build the video again |
| `ai` / `ai test` / `ai models` | recent AI calls / try the pool / models each key can use |
| `status [job]`, `studio`, `publish [job]`, `measure`, `record`, `preview`, `demo`, `doctor` | tools |

Logs are short by default; set `ACE_DEBUG=1` for details. Every run also writes `runs/<job>/run.log`.

## Where things live

| Path | What |
| --- | --- |
| `engine.config.json` | AI pool, trends, ideation sizes, word budget, voice chain, render, publish |
| `src/formats/*.json` | the formats: `explainer`, `story_teller` (structure, voice, length, look) |
| `data/topics.txt` | evergreen topics (placeholder list; up to 10 are used) |
| `data/trends.db` | trends, evidence, daily scores, the AI's 20 picks (`data/trends/today.json` for reading) |
| `data/ideation.db` | each day's ideation: every idea's dossier (idea, storyboard, story, round-table notes, script) |
| `data/ai.db` | every AI call: provider, model, time, success |
| `runs/<job>/` | one video: `dossier.json`, `script.txt`, `facts.md`, `vo*.wav`, `timings.json`, `scenes.json`, `final.mp4`, `coach.md`, `run.log` |
| `outbox/` | finished MP4 + thumbnail + title/description/tags |
| `visual-system/` | the look: tokens, poses, catalog, line art, page runtime |
