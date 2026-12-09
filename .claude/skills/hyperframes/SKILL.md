---
disable-model-invocation: true
name: hyperframes
description: Read first to make, edit, animate or render any video with HyperFrames (HTML rendered to video), including launch films, explainers, music videos, charts, maps, vertical clips, title cards, captions and overlays. Holds the render contract, the work loop and what each kind of video needs.
---

**Plugin installs:** Before setup or freshness commands, follow [plugin execution rules](references/plugin-installation.md) when this skill is inside a HyperFrames plugin.

# HyperFrames

> **orchestrator-kit:** In a dispatched task (run non-interactively by the orchestrator-kit) the task file decides, not this skill's stops: don't wait for a pick or a preview, and leave no process running. Never run `preview`, `render`, `init`, `add`, `skills`, `upgrade`, `auth`, `cloud`, `lambda`, `cloudrun` or `publish`, nor `usage` (it reads the Claude Code and Codex sign-ins), `feedback`, `capture`, `docs`, `browser`, `catalog`, `tts`, `transcribe`, `remove-background`, `media-treatment`, `open`, `catch-up`, `scripts/bake-basemap.mjs` or `locate.mjs auto`: they use the network, an account or big downloads. Work with `lint`, `check --json` and `snapshot`; the human renders. Fonts: only the bundled ones or `@font-face` to a file in `assets/fonts/` (Google Fonts and CDNs are downloaded at compile time and fail offline).
>
> Interactive only, with the human's OK: creating the video project (`npx hyperframes init <dir> --skip-skills` with `HYPERFRAMES_SKIP_SKILLS=1`, `HYPERFRAMES_NO_TELEMETRY=1` and `HYPERFRAMES_NO_UPDATE_CHECK=1` set, and `hyperframes` pinned in its `package.json` so `npx` never downloads it), the first `npx hyperframes browser ensure` (it downloads Chrome), the preview and the render (one at a time, `--quality draft` while iterating). Never `auth login`. Needs Node 22+ and FFmpeg: check with `npx hyperframes doctor --json`; on Windows set `HYPERFRAMES_FFMPEG_PATH` and `HYPERFRAMES_FFPROBE_PATH` if they are not on PATH.
>
> Not installed in this kit: `/hyperframes-registry`, `/media-use`, `/figma`, `/slideshow`, `/remotion-to-hyperframes`, `/reverse-any-video`. Where a reference sends you to one, write it by hand or ask the human.

HyperFrames renders HTML to video by seeking a paused timeline frame by frame, so every render is identical; the person edits the same files in the Studio preview. Use it unless another framework or a plain browser recording is asked for. Run the CLI as `npx hyperframes <command>` (`/hyperframes-cli`).

`index.html` is the root composition: it declares the video's variables and mounts one scene per sub-composition from `compositions/`. Media and fonts live in `assets/`. A new project (interactive, with the human's OK): `npx hyperframes init <dir> --skip-skills`. A website as the subject (interactive): `npx hyperframes capture <url> --skip-vision --json`.

Build what was asked: no voiceover or captions and no new aspect ratio unless the request or the source calls for them; a film over ~15 s that tells something gets music and sound on its visible actions unless the person asked for silence (`references/sound.md`). A new video is 1920×1080 at 30 fps. A question, a hold or a loose idea gets an answer or a proposal, not an edit. The registry (`/hyperframes-registry`) and `/media-use` are not installed in this kit: write effects, transitions, caption styles, charts and cards by hand, and use only the media the human put in `assets/`. Show real things from their source (the product's screens, the brand's logo, a real place's imagery); draw only what has none.

## Contract

`npx hyperframes check --json` reports most violations with a `Fix:` line.

1. Every timed element has `class="clip"`, `data-start` and `data-duration` in seconds, and shows over `[start, start + duration)`: land an end state just before its end. `data-track-index` is only a Studio lane; paint order is `z-index`.
2. The video's length is the root's `data-duration`: overrun is cut, an early end holds the last frame.
3. Each composition builds one paused timeline and registers it after its tweens: `window.__timelines["<data-composition-id>"] = tl`.
4. No `Date.now()`, unseeded `Math.random()`, network fetches, timers or `repeat: -1`. Everything visible is a function of timeline time.
5. Never tween `display`, `visibility` or `autoAlpha` on a `.clip`; animate a child.
6. No CSS `transform` on an element GSAP transforms; animate transforms, not `left`/`top`/`width`/`height`.
7. Never `play()`, `pause()` or seek media. A `<video>` keeps its sound with `data-has-audio="true"`, else it is `muted`; music, voice, replacement sound and J/L cuts are a separate `<audio>`.
8. Every `<audio>` has an `id` or it is left out of the mix. No `crossorigin` on media. Time a `<video>` or its wrapper, never both.
9. Only the bundled fonts (`references/format.md`) resolve by name; any other family needs `@font-face` to a file in `assets/fonts/`.
10. Asset paths: `assets/...` (no leading `/`), in sub-compositions too.
11. Grades, grain, blur and vignettes on footage: `media-treatment` (`/media-use`) is not available in this kit, so the human treats the footage before it goes into `assets/`; never CSS filters.
12. A scene file puts its styles, markup and scripts inside `<template>` and styles its root as `#root`. Intended overflow or overlap: `data-layout-allow-overflow`, `data-layout-allow-overlap`.

## Keep it editable

Studio edits the tags you write.

- One scene per sub-composition, short readable ids; the root holds only scene hosts, media and audio.
- Timed elements are written in the HTML, not made by script, each with a stable `id`.
- Copy, brand colours and swappable media are variables (`data-var-text`, `data-var-src`, `var(--id)`).
- One kind per track: `data-track-kind="graphics"` on scene and overlay hosts, `captions` on the one host that holds every caption group.
- Content stays inside the 90% action-safe box, captions and key text inside 80% title-safe; Studio draws the guides, never add them.

## Work loop

- An existing project: `npx hyperframes timeline --json` shows what plays when; before any change, `npx hyperframes history --since mine --who <you>` shows what the person changed since your last turn: build on it (`/hyperframes-cli`).
- A new film over ~15 s that tells something: its type's file (below), then `references/story.md`: three storylines that are three different films, in words only; the person picks unless they asked for the file or no stops; in a dispatched task the storyline comes from the task file, and if it has none, write the three in `STORYLINES.md` and block the task so the human picks. Then `SPEC.md` (`references/spec.md`): every adjective as a number, the defaults banned by name, the shots by frame.
- After your last edit: `npx hyperframes check --json`; fix every error, weigh every warning. A film: `npx hyperframes snapshot --review` and `references/review.md`, ending in `REVIEW.md`. A small edit: snapshot what you changed (`--at`, `--range`, `--composition`) and look before you reply.
- Render only in an interactive session, when the person approves the Studio preview or asks for the file, after your check and review pass. A dispatched task stops after check, snapshot and review: the human previews and renders.

## What to read

| The request | Read |
| --- | --- |
| Launch, promo, feature | `references/types/launch.md` |
| Explainer, tutorial | `references/types/explainer.md` |
| Music video | `references/types/music.md` |
| Chart, numbers | `references/types/data.md` |
| Vertical or social clip | `references/types/vertical.md` |
| 3D, simulation, generative | `references/types/3d.md` |
| Character, mascot, story short | `references/types/character.md` |
| A real place or map; a website, PR or script; kinetic type | `references/film.md` |
| Captions; cards over a talking head | `references/captions.md`; `references/overlays.md` |
| Motion: eases, titles, cuts, punch-ins, speed, holds | `references/motion.md` |
| Scenes, attributes, media, lint; GSAP, Lottie, 3D, canvas | `references/format.md`; `references/runtimes.md` |

Not installed in this kit: `/slideshow`, `/remotion-to-hyperframes`, `/reverse-any-video`, `/figma`. Skills are installed and updated by the orchestrator-kit, never with `npx hyperframes skills`.
