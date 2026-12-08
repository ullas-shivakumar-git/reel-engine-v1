# AnythingClub Engine v1

A studio for making short explainer videos (45–60 s, vertical) in a hand-drawn stick-figure style, at
zero running cost. Every frame is drawn by code, so the pictures are always clean and editable.

## The idea

Free AI models cannot make good videos on their own: every weak step shows in the result. So this is not
a fully automatic video machine. It is a **studio**: a web interface where a person (helped by an AI
director) makes the video, with a large **arsenal** of ready-made, code-drawn building blocks, and a
**reviewer** that checks the work. The automatic pipeline is still there, as the "first draft".

```
STUDIO (web)  ── where every decision and edit happens
  ├─ ARSENAL    scene kits (animated diagrams), stick figures, line art, backgrounds, motions, sounds
  ├─ DRAFT      ideation writes the script; the shot planner proposes the pictures
  ├─ REVIEWER   code checks + an AI that watches the video + a judge; notes you fix or dismiss
  └─ YOU        approve the script, the look and every shot; accuracy is the human's call
```

## The order: words → voice → pictures → sound

```
IDEATION   trends → ideas → idea check → story spine (logic + picture ideas in words)
           → stories → round table (director, viewer, judge) → script → spoken check
           ✋ approve the script (the words are frozen)
VOICE      an AI voice reads each line (or your own recording) → exact word times
SHOTS      the shot planner designs every line on the real word times
SOUND      action, emotion and ambience sounds on spoken words
           ✋ approve a 20-second pilot with sound
BUILD      every frame rendered in a browser, voice + sound mixed → MP4
REVIEW     code checks → describer → judge → viewer test → notes → fix
```

Pictures are planned after the voice exists, so every picture lands on the word that explains it.

## The engines

| Engine | What it does | AI |
|---|---|---|
| Trend | collects daily signals from public sources and ranks topics | 1 call a day |
| Idea | turns trends and evergreen questions into ideas; kills weak ones early | 2 |
| Story | the logic first (each step follows from the last), then narration, a round table, the script | 7–8 |
| Voice | Kokoro (an open voice model) speaks each line on this PC; whisper.cpp finds word times | none (local) |
| Shot | fills in a scene kit's settings for each line, cued on real spoken words | 1–2 |
| Sound | chooses sounds from the library, each with a cause on screen; code mixes them under the voice | 1 |
| Render | a headless browser draws every frame from code; FFmpeg assembles and sets loudness | none |
| Review | exact code checks, then an AI that watches the video and a separate judge | ~3–5 |

AI calls go through one orchestrator that rotates between free providers (Gemini, Groq, OpenRouter,
Cerebras, Mistral, local Ollama), so no single free quota stops the work.

## The arsenal

- **Scene kits**: animated diagrams that always draw cleanly. The AI (or you) only fills in their
  settings: `flow`, `split`, `zoom_into`, `cause_chain`, `compare_two`, `cycle`, `scale_compare`, `wave`,
  `transform`. Each kit is one drawing file plus one settings form in `visual-system/kits/kits.json`;
  the AI prompts, the checker and the Studio form are all made from that form.
- **Figures, art, backgrounds, motions**: stick figures with poses and expressions, line-art props,
  pale backgrounds, enter and loop motions.
- **Sounds**: a library made by code (pops, whooshes, dings, hums…), so there is nothing to license.
  Imported sounds carry their licence, and credits are added to the video description automatically.
- Every picture is a pure function of time, so any frame can be rendered exactly and repeatably.

## The reviewer

All checkers write notes in one format (which line, which second, evidence, a suggested fix). Each note
is fixed or dismissed with a reason, and those decisions are kept when the checks run again.

| Gate | What is checked | By |
|---|---|---|
| R2 spoken | sentences too long to say, hard numbers, lines that only describe the picture, a weak hook | code + AI |
| R3 shots | cue words really said and said early, list items cued one by one, monotony, missing kits | code + judge |
| R4 layout | text outside the safe area | code |
| R5 video | the picture standing still, silence, loudness; plan vs what is actually seen | code + describer + judge |
| R6 viewer | an impatient viewer, line by line: a predicted drop-off point | AI |

The **describer** watches the finished MP4 with sound and reports only facts. Because the plan says what
should be on screen, its accuracy is measured automatically, and you can confirm it line by line.
Small models see well but judge badly, so judging is a separate step, and no model gives scores.

## Principles

- **Zero cost**: free AI tiers, local models, local rendering.
- **Privacy**: only public trend data and video ideas are sent to AI providers; never personal details.
- **Rights**: learn from other videos, never reuse their art, voices or footage.
- **Code before AI**: whatever code can check or draw, code does; AI is used only for meaning and taste.
- **Readable code** with plain comments.

## Where things live

| Path | What |
|---|---|
| `src/trends/`, `src/signal/` | the Trend Engine |
| `src/ideation/` | ideas, idea check, story, round table, script, spoken check |
| `src/voice/` | AI voice (Kokoro), recording clean-up, alignment |
| `src/generation/` | shot planner, scene checking, rendering, assembly |
| `src/sound/` | sound library, sound planner, mixer |
| `src/review/` | review notes, code checks, describer, judge, viewer test |
| `src/studio/` | the Studio web interface and its API |
| `src/ai/`, `src/llm/` | the AI orchestrator over free providers |
| `visual-system/` | the look: design tokens, figures, props, backgrounds, scene kits, the page runtime |
| `engine.config.json` | every setting: AI pool, voice, render, review |
| `test/` | tests (no AI or network needed) |
