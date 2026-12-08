// Static guardrails for the narration script: plain rules given to the writer in the prompt.
// They are not enforced by code. The writer sees the whole storyboard (each beat's picture and
// point) and writes the voice that goes with each picture, in sync with it.
import { config } from '../core/config.js';

export const SCRIPT_GUARDRAILS = () => `What a script is: the words the host SAYS out loud to one viewer. It is not a description of the video, the storyboard or the animation. The viewer already sees the picture; the voice explains what it means.

1. Talk to the viewer ("you"), like a calm friend explaining something over coffee.
2. Stay in sync: each line belongs to its beat and is said while that beat's picture is on screen.
3. Never describe what is on screen: no "we see", "a close-up shows", "the figure walks", "the scene", "the camera", "shot", "in this frame", no colours, poses or positions.
4. Never mention the video itself: no "in this video", "this animation", "as shown", "watch as".
5. Each line explains: the reason, the surprise, the consequence. If a line only says what is happening, rewrite it as why it happens.
6. The first line is the hook: state the surprise as a flat claim, then at most a short question, max 16 words in total. Prefer a broken expectation ("By the rules, this should happen. It doesn't.") over a textbook question ("Why does X happen?"). Never open with "Have you ever", "Did you know", "Imagine", "Today" or "Why does".
7. Short sentences, one idea each, never more than 18 words; at most two sentences per beat.
8. Every beat adds one new step; never repeat a line or restate the previous beat.
9. Use only the given key facts; do not invent numbers.
10. Calm and dry. No hype or filler: "mind-blowing", "insane", "you won't believe", "let's dive in", "fun fact", "crazy", "literally", "basically".
10b. Spoken, not an essay: no "Therefore", "As a result", "Thus", "Hence", "Furthermore", "In conclusion", "It is important to note". Link steps the way people talk ("So", "That's why", "Here's the catch") or not at all. Cut padding such as "in the atmosphere" or "before it reaches" when the line already says where.
11. The payoff line states the one insight in plain words, max 16 words, ideally echoing the hook.
12. Speakable exactly as written: no brackets, emojis, symbols or URLs; small numbers as words.
13. ${config().script.min_words}-150 words in total, about 135, so the read lands near 55 seconds.
14. Leave the cta beat as it is; it is fixed.

Format example only (a different topic: never use its words or facts):
Bad (describes the storyboard): "A close-up shows the dough rising as bubbles form inside."
Good (a script): "That rise is breath. Yeast is eating sugar and exhaling gas into the dough."

Write ONLY about this video's topic and its storyboard.`;
