# Assemble — film manifest (references/assemble-manifest.md)

`assemble` turns one declarative film manifest into a finished video:
shots on a voice-led timeline, mixed audio, burned captions, QA and a
receipt. Adapted from stickman-video-director's Autopilot mode, rebuilt
on MediaKit tools (`zoom_pan`, `image_to_video`, `mix`, `mux`,
`burn_captions`, `qa_report`) instead of a Canvas renderer.

This is NOT the `manifest` tool. `manifest` runs a linear edit pipeline
(input → steps → output). `assemble` builds a film from many shots on
one timeline, with the voice as the master clock.

## The six modes

1. **`validate`** — reads the manifest, probes the voice and every
   asset, checks the timeline math. Writes nothing. Run this before
   anything renders; a typo fails here in seconds.
2. **`plan`** — the director's storyboard disclosure (kinocut's
   `video_direct` idea): the resolved timeline as the director would
   read it — every shot with its film-time start/end in seconds AND
   frames, every transition with its blend offset, the audio timeline
   (voice window, music loops, SFX with ends), chapters with ends.
   It also reports `exportable` (true when the film can render) and
   `blockers` (the render-breaking findings, e.g. an SFX tail that
   runs past the film end — the same +0.05s threshold `diagnose`
   warns on as `sfx_tail`), plus `assumptions` — only the implicit
   choices that actually fired on this film (music top-1 among
   several matching beds, the energy rule that placed the bed's hook
   slice, a shot SFX beat defaulted to opening/reveal, an SFX
   round-robin pick among several matches) — and exactly one
   `question` (or `null`): the single decision a human must make
   before render — the first blocker first, else the first shot
   boundary the beat snap could not place; a clean plan asks
   nothing. Writes nothing and records nothing by
   default: a plan is a disclosure, not an approval — preview +
   approve are still required before render. Run it after `validate`
   when you want to read the film before you see it.
   `--plan-file <path>` writes the plan to a file (the same object,
   plus `fingerprint_parts` and `planned_at`, written atomically):
   `--from-plan <path>` on preview/approve/render then refuses a
   stale plan — a plan written for another manifest, or any input
   changed since the plan was written (the changed parts are named:
   `manifest`, `voice`, `music`, `sfx[0]`, `asset:s1`, …) — and
   approve/render also refuse a non-exportable plan, naming its
   blockers. A blocked plan still previews, and the preview echoes
   `plan_blockers`, so the director can see the problem first.
3. **`preview`** — renders the first N seconds (default 20) at half
   resolution, with voice, music, SFX and captions, and writes
   `preview.mp4` + `preview.json` (with the fingerprint). Show the
   preview to the user.
4. **`approve`** — records the fingerprint of the exact manifest +
   voice + assets + captions that the preview shows, in
   `.mediakit-assemble-approval.json` next to the manifest. Requires
   a preview whose fingerprint matches the current files. Never
   approve your own technical checks — approval means a human saw the
   preview and said yes.
5. **`render`** — full-resolution render. Requires a matching
   approval, unless `force` is set (recorded as `approval: "forced"`
   in the receipt — use it only when the user explicitly says so).
   Writes the final video + `assemble-receipt.json` into the output
   directory.
6. **`status`** — the resume check: reads a checkpoint ledger (see
   below) and reports every shot as `done` / `stale` / `missing` /
   `pending`, plus `resumable` (every current shot verified AND the
   film fingerprint unchanged). Writes nothing, needs no approval and
   no output directory — run it after a killed or interrupted render
   to see exactly which shots still need work before re-rendering.

## Voice-led timing (the one rule that matters)

The voice is the master clock. Nothing stretches the voice to fit
pictures — pictures fit the voice:

- `total = lead + voice_duration + tail`, with `voice_duration`
  measured by probe, never assumed.
- Every shot has a `duration`; shot durations are converted to
  frames (`round(duration * fps)`) and their sum must equal
  `total_frames = round(total * fps)` **exactly**. A gap or an
  overlap fails validation with the difference in frames and
  seconds. There is no silent trim, no silent pad, no speed change.
- Captions must lie inside `[0, total]`.

## Manifest schema (version 1)

```json
{
  "version": 1,
  "title": "Why the Moon Is Leaving Us",
  "preset": "vertical",
  "width": 1080,
  "height": 1920,
  "fps": 30,
  "style": "clean-bold",
  "voice": {"path": "voice.mp3", "lead": 0.5, "tail": 0.8},
  "music": {"path": "bed.mp3", "volume": 0.3, "duck_db": 12},
  "sfx": [{"file": "ding.mp3", "at": 3.2, "volume": 1}],
  "captions": "subs.srt",
  "chapters": [
    {"title": "Intro", "at": 0},
    {"title": "The turn", "at": 3.5},
    {"title": "The payoff", "at": 7}
  ],
  "cuts": [
    {"id": "teaser", "name": "Teaser", "shots": [0, 2]}
  ],
  "shots": [
    {"id": "s1", "kind": "image", "source": "frame.png", "duration": 4.2,
     "zoom": {"from": 1.0, "to": 1.15, "focus": [0.5, 0.5], "focus_end": [0.5, 0.4]}},
    {"id": "s2", "kind": "video", "source": "clip.mp4", "start": 2, "duration": 5},
    {"id": "s3", "kind": "image", "source": "still.png", "duration": 1.0},
    {"id": "s4", "kind": "color", "color": "111111", "duration": 1.5,
     "text": {"text": "THE MOON IS LEAVING", "position": "top", "start": 0.5, "end": 1.5}}
  ]
}
```

- Paths resolve relative to the manifest file (same as the `manifest`
  tool). `width`/`height` must be even. `fps` 1–120.
- `preset` is optional: one of `vertical` (1080×1920, 30fps,
  `clean-bold`), `horizontal` (1920×1080, 30fps, no style),
  `square` (1080×1080, 30fps, `minimal-line`), `cinematic`
  (1920×1080, 24fps, `warm-story`), `vertical-60` (1080×1920,
  60fps, `clean-bold`) — the full table lives in
  `skills/shorts-video/assemble-presets.json`. A preset fills any
  of `width`/`height`/`fps`/`style` the manifest leaves out
  (reported in `preset_applied`); an explicit field always wins
  and is reported in `preset_overrides`. Unknown preset ids fail
  validation. Without a preset, `width`/`height` are required —
  the aspect ratio is never silently defaulted.
- `style` is optional; when given it must be one of the locked ids
  in `styles.json` and it sets the caption burn values.
- `platform` is optional: one of `tiktok`, `reels`, `shorts`,
  `youtube`, `instagram-feed`, `instagram-story`, `linkedin` — the
  delivery platform the film is laid out for. With a platform, text
  layers clamp into that platform's safe zone at render (a `top`
  title moves down to the zone top, a `bottom` layer up to the zone
  bottom; `center` never moves) and the wrap budget narrows to the
  zone width; the burned captions sit inside the zone too (the
  caption margin is floored at the platform's bottom UI depth + a
  2% inset, so a house style margin can never push them into the
  platform UI). `diagnose` warns about any layer the render will
  move, with the pixel numbers. Without a platform the film keeps
  the legacy positions (`top` at 0.08H, `bottom` ending at 0.92H).
  Unknown platform ids fail validation. The platform is part of
  the shot segment cache key, so changing it rebuilds the shots.
- `brand` is optional: one of `amber-teal`, `warm-story`,
  `minimal-line` — the full table lives in
  `skills/shorts-video/brands.json`, or your own ids from a
  `MEDIAKIT_BRANDS` file (same shape; ids add to the built-ins
  and can never redefine one). One id paints the whole film
  in a channel's look: its palette fills template color params
  the shot did not pass (`title-card` bg1/accent/fg, `bounce`
  bg/color, `slide-in` bg/card/fg, `rings` bg/color), its `text`
  color and `text_size` fill a text layer's missing `color`/`size`,
  and its `style` fills the caption style when neither an explicit
  `style` nor a preset sets one (resolution order: explicit >
  preset > brand). An explicit value always wins and is reported
  in `brand_overrides`; brand-filled fields are listed in
  `brand_applied`. The resolved brand (id + palette + text size +
  style) is part of the fingerprint, so editing `brands.json` (or
  your `MEDIAKIT_BRANDS` file) re-approves the film. Unknown brand ids fail validation. A
  brand never touches a `color` shot's color — that stays
  explicit, shot by shot.
- `voice` is required: `path` plus `lead`/`tail` in seconds (default
  0). `music` is optional (`volume` 0–1, `duck_db` 0–24). `sfx` is
  optional, at most 16, each `{file, at, volume}` with `at` inside
  the final timeline.
- `captions` is optional (`.srt`/`.ass`/`.vtt`).
- `chapters` is optional: 1–32 named markers `{title, at}` with
  `at` in seconds or `MM:SS`, strictly increasing, inside the
  film (`0 <= at < total`). On render they become real MP4
  chapters in `final.mp4` (the last chapter runs to the film
  end); a preview carries no chapters — it is a clipped window,
  so chapter times would not line up. Titles are 1–128
  characters; `= ; # \` and newlines in a title become spaces
  (ffmetadata syntax).
- `hook` is optional: `{shot, start?, end?}` — the hook slot, the
  opening segment the whole film is built around. `shot` is a shot
  id; `start`/`end` are seconds (or `MM:SS`) inside that shot
  (default the whole shot). Validate echoes it with
  `film_start_seconds`/`film_end_seconds`, so the director, the
  `hook` tool and later edits all mean the same segment. A hook
  that does not open the film warns at validate (and again in
  `diagnose`); so does a hook slot on a shot whose `role` is not
  `"hook"`.
- `dialogue` is optional per shot: the script line spoken during
  that shot (a string, at most 5000 characters — annotation only
  for the render, like `role`). It is the input `align_voice`
  splits the voice by: each shot's share of the voice is
  proportional to its dialogue characters, with boundaries snapped
  to the middle of the nearest pause. A shot with no dialogue is
  unspoken and keeps its duration when aligning; a `--lines` file
  overrides the field per shot. See `align_voice` below.
- `style.json` (next to the film, not inside it) is optional:
  `{version: 1, name, pace: {cuts_per_min, longest_hold_s?}}` —
  the channel pace `diagnose` scores the film's planned cuts per
  minute + longest hold against (Takes' `measure_pace` /
  `check_edit`). `measure_pace <reference.mp4> --style-file
  style.json` writes measured pace into it; `init_project`
  scaffolds starter defaults (10 cuts/min, hold 12s). Films under
  15s are too short to compare; a style with no pace block, or a
  broken one, is reported, never silently skipped.
- `shots`: 1–64, each with a unique `id` and a `duration` of
  0.5–600s:
  - Every shot may carry `role` — `hook`, `context`, `core` or
    `payoff` (Outtake's cut-plan structure): which beat of the arc
    the shot carries. Annotation only — the render does not move —
    but `diagnose` checks the arc: more than one `hook` role warns,
    a `hook` role past the first shot warns, a `payoff` role before
    the last shot warns.
  - Every shot may carry `variants` — alternate takes A/B/C of the
    same shot (Takes' `set_storyboard`): an array of 1–8 takes,
    each with the same kind's source fields (`source`/`start` for
    video, `source`/`zoom` for image, `scene`/`template`/`params`/
    `assets` for `canvas_scene`, `color` for color) plus an optional
    `label` (default A, B, C… — must be unique) and an optional
    `hook` label naming which hook this take opens with, so the
    `hook` tool's output feeds straight into the storyboard.
    `selected` (index or label, default 0) picks the take that
    renders. When `variants` is present the shot's own source
    fields must be absent — two places naming the clip is an
    ambiguity, not a default. Every take is validated by the same
    rules as a primary take (probe + hash + motion-gate + template/
    brand); unselected takes are still probed and hashed and are
    listed in the receipt, so switching `selected` re-renders only
    that shot (the segment cache key is the selected take's hash
    + start). Validate echoes `variants` (label, selected, hook,
    source/start) and `selected_label` per shot; a single-take shot
    reports one variant, label `"A"`.
  - `image`: `source` is a still. With `zoom` it renders through
    `zoom_pan` (`from`/`to` 1–10, `focus`/`focus_end` as [x, y] in
    0–1). Without `zoom` it holds still through `image_to_video`.
  - `video`: `source` is a video file, `start` (default 0) is where
    the shot begins in the source; `start + duration` must not pass
    the source duration. Reframed (crop) to the manifest size.
  - `color`: `color` is a 6-digit hex (RRGGBB). A solid card —
    for separators and title beats.
  - `canvas_scene`: `scene` is a JS module that draws every frame
    in code (Canvas 2D) — see Canvas scenes below. Real 30fps
    motion, not a still: the director's animation path. Use a
    `.cjs` file — a `.js` scene under a `"type": "module"`
    package is treated as ESM and `module.exports` is not defined
    there (the loader says so when it happens).
  - Any shot after the first may carry `transition: {type,
    duration}` — see Transitions below.
  - Any shot may carry `text` — one text layer object, or an array
    of up to 4: `{text, position?, size?, color?, box?, start?,
    end?}`. A drawtext lower-third / title timed inside the shot:
    `text` is 1–200 characters (long lines wrap to fit the frame);
    `position` is `top` (default — clear of the burned captions,
    which sit near the bottom), `center` or `bottom`; `size` is
    pixels (default min(width, height)/12 — 90px at 1080×1920);
    `color` is a 6-digit hex (default white); `box` draws the
    black@0.6 box behind the text (default on); `start`/`end` are
    seconds inside the nominal shot (default the whole shot) and
    are validated against the shot duration. With a film-level
    `platform`, `top`/`bottom` clamp into that platform's safe zone
    at render (see `platform` above); without one, `top` sits at
    0.08H and `bottom` ends at 0.92H. Layers render in a
    second pass over the built segment, so they work on every shot
    kind (image / video / color / canvas_scene) and are part of
    the segment cache key — changing only the text rebuilds just
    that shot. Latin and Vietnamese shape correctly; complex
    scripts (Indic, Thai) need libass, which layers do not use.
  - Any shot may carry `audio_level` 0–1 (default 1, unity gain):
    it scales the whole film mix (voice + music + SFX) inside
    that shot's nominal window — the same window boundaries
    `verify_cuts` checks. Applied after the −14 LUFS master, so
    the ratios between windows are exact: 0.25 is −12 dB, 0 mutes
    the shot (validate warns). The level changes exactly at the
    cut, even under a transition — transitions stay video-only.
    Default 1 is deliberate, not 0.5: a 0.5 default would silently
    attenuate every existing film by 6 dB. The level is part of the
    manifest, so changing it re-approves the film; the shot
    segments are video-only, so it never rebuilds them.

## Motion gate

A still picture that does not move is dead air. An `image` shot
without `zoom`, and a `color` shot, may last at most 2.5s — longer
fails validation (`motion-gate`). Split the shot, or give the image
a zoom. Video shots are assumed to move.

## Transitions

A shot after the first may carry a `transition` — the join from
the previous shot into this one:

```json
{"id": "s2", "kind": "video", "source": "clip.mp4", "start": 2, "duration": 5,
 "transition": {"type": "fade", "duration": 1.0}}
```

- `type` is one of the 49 xfade names `concat` accepts
  (`fade`, `dissolve`, `wipeleft`, `slideleft`, `circleopen`, … —
  the same list, so the two tools agree).
- `duration` is 0.1–10s. It is centered on the cut: half of it
  shows the tail of the previous shot, half the head of this one.
- The total duration does NOT change, and the audio does NOT
  change — transitions are video-only, the voice and music run
  straight underneath. The frame math stays exact: the joined
  video still has exactly `total_frames`.
- How it stays exact: every shot segment is built longer by its
  handles (half the transition on each side), and the xfade
  chain consumes exactly the handles. The duration is converted
  to frames first (`F = round(duration × fps)`), so a 0.5s
  transition at 30fps is 15 frames — 8 before the cut (the next
  shot's incoming handle) and 7 after (the previous shot's
  outgoing handle).
- Rules, all enforced at `validate` time:
  - The first shot cannot have a transition (there is no cut
    before it).
  - The transition must not be longer than the shorter adjacent
    shot.
  - A `video` shot needs the handle footage to exist in its
    source: `start` must be at least the incoming handle before
    the shot, and `start + duration + outgoing handle` must not
    pass the source end. Image and color shots have no such
    limit (their content is generated).
- In a `preview`, a transition is dropped (hard cut, with a
  warning) when its cut falls outside the preview window, or
  when the next shot is clipped below its handle.
- v1 limits: the join itself is not cached (a second render
  reuses the shot segments but re-encodes the join), and there
  is no audio crossfade — the voice timeline is never touched.

## Canvas scenes

A `canvas_scene` shot is code that draws the shot, frame by
frame, in Node with Canvas 2D — the same deterministic pipeline
as the `local-video-pipeline` skill (frame N is a pure function
of `t = N/fps`, no realtime capture, no dropped frames). This is
the director's animation path: smooth 30fps motion for things a
still image cannot do, with no AI video account and no browser.

```json
{"id": "chase", "kind": "canvas_scene", "scene": "chase-scene.js",
 "duration": 3.975,
 "assets": {"bg": "kitchen.png"},
 "params": {"speed": 1.2}}
```

- `scene` is a JS module path (relative to the manifest, like
  every other path). It must export `draw` (CommonJS, same
  contract as the pipeline skill):

  ```js
  // chase-scene.js
  module.exports.draw = async (ctx, t, W, H, assets, M) => {
    // ctx: Canvas 2D context, t: seconds (0..duration), W/H: pixels
    // assets: {name: Image} from the shot's `assets` map
    // M: {duration, fps, params, lib: {camera, fx}}
  };
  ```

  `M.lib.camera` (`shot`/`at`/`apply`, virtual 2D camera) and
  `M.lib.fx` (`ease`/`prog`/`fade`/`pop`/`slide`, `spring`/`springPop`,
  `makeParticles`/`positions`, `transition`/`drawTransition`,
  `glow`) are vendored into MediaKit from the pipeline skill —
  the scene works with no other dependency. `cam.shot({ease})`
  takes any `fx.ease` name (the full set below), so a camera move
  can use `easeOutBounce` or `easeInOutElastic`, not just the four
  legacy names `linear`/`in`/`out`/`inOut` the camera used to know.
  `fx.ease` holds the full easings.net set — `easeIn`/`easeOut`/`easeInOut` × Sine, Quad,
  Cubic, Quart, Quint, Expo, Circ, Back, Elastic, Bounce (30 names),
  plus the legacy short names `linear`, `in`, `out`, `inOut`,
  `outBack` (unchanged behavior: `in` = `easeInCubic`,
  `out` = `easeOutCubic`, `inOut` = `easeInOutQuad`,
  `outBack` = `easeOutBack`). `fx.spring(t, t0, {mass, stiffness,
  damping})` is a damped harmonic oscillator settling 0 → 1
  (defaults 1/120/12, overshoot ≈ 1.13) — use it instead of a fixed
  easing curve when a move should land with a physical ring-down;
  `fx.springPop` is the same spring as a scale factor. `M.params` is the
  shot's `params` object, so one scene file serves many shots.
  The scene must be deterministic: same `t` ⇒ same frame. No
  `Math.random()`, no `Date.now()` — use `fx.rng(seed)` for
  randomness. A scene that reads the clock or the network is a
  bug, not a feature.

### Scene templates

For shots that need motion but not a custom scene, use a
built-in template instead of a `scene` file — a shot says
`"template": "bounce"` and MediaKit resolves it to a shipped
`.cjs` module under `src/canvas-scene-lib/templates/`. The
registry is `skills/shorts-video/scene-templates.json` (one
entry per template: `id`, `name`, `description`, `file`,
`params`); the ids in the registry must match
`SCENE_TEMPLATE_IDS` in `src/core.js`, and a missing or corrupt
registry fails loudly instead of resolving to different motion.

```json
{"id": "bounce", "kind": "canvas_scene", "template": "bounce",
 "duration": 2.0, "params": {"color": "#EF4444", "bounces": 2}}
```

- A shot takes either `scene` or `template`, never both.
  Template shots take no `assets` (they draw everything in code).
- `params` are merged over the template's defaults — only
  override what changes. Unknown param names, wrong types, and
  out-of-range numbers fail validate with the allowed list.
- Templates available now (see the registry for defaults):
  `title-card` (gradient + big sliding title + accent bar;
  `text`, `bg1`, `bg2`, `fg`, `accent`), `bounce` (ball on a
  floor line with squash + shadow; `color`, `bg`, `radius`,
  `bounces`, `apex` — ball height as a fraction of frame height,
  default 0.12; raise it when the shot carries a top text layer,
  because the ball top at the default apex reaches 0.075H, inside
  the title band — `diagnose` warns with the exact numbers when
  they overlap), `slide-in` (rounded card slides in from the left,
  text fades in; `text`, `bg`, `card`, `fg`, `ease` — any `fx.ease`
  name, default `easeOutCubic`), `spring-in` (rounded card springs
  in from nothing with a physical overshoot and settles; `text`,
  `bg`, `card`, `fg`, `stiffness`, `damping`, `mass`), `rings`
  (concentric rings expand and fade; `color`, `bg`, `count`,
  `speed`).
- Once a card template's entrance settles it keeps breathing
  gently — `title-card`/`slide-in`/`spring-in` scale ±1.2% around
  the frame center (`fx.idleScale`, period 5s, ramped in over 1s so
  the value and the slope join smoothly at the settle), and
  `title-card` also floats ±0.4% of frame height (`fx.idleDrift`,
  period 7s) because a scale around the center barely moves a
  centered title. `rings` and `bounce` already move continuously
  and need no idle. The point is the receipt QA: a settled card
  used to read as a frozen frame (freezedetect n=-60dB, d=2s) and
  fail `frozen_frames` — with idle motion a 4s and an 8s shot of
  each card template measure verdict `moving` with zero frozen
  intervals (calibrated lượt 240).
- Validate echoes `template` + the merged `params` per shot,
  and the segment cache key includes the template id, so
  changing a param re-renders only that shot.
- Write a custom scene file when the shot needs something no
  template does; reach for a template first when it fits —
  that is the director's shortcut from script to storyboard.
- `assets` (optional) maps names to still-image paths, loaded
  with `loadImage` and handed to `draw` as `assets`. Each must
  be a still image (same probe as an `image` shot).
- `params` (optional) must be a plain JSON object.
- `duration` is 0.5–60s. Rendering costs real CPU (one PNG per
  frame at full size), so keep scenes short — a film is made of
  many short canvas shots, not one long one.
- The motion gate does NOT apply: a canvas scene is assumed to
  move by construction. The author owns the motion; the suite
  proves it by measuring frame-to-frame change on the demo
  scene (two frames 2s apart must differ — PSNR below 25 dB).
- Transitions work like `image` shots: the content is
  generated, so there is no source-handle limit. In a preview,
  a clipped canvas shot renders from `t = 0` for the clipped
  frames.
- The scene runs as local code with the user's privileges — a
  manifest you did not write can run arbitrary JS in its scene
  modules. Only render manifests you trust, the same as any
  code you run.
- Needs the `canvas` npm package (installed with MediaKit).
  If it is missing, `validate` passes but the build fails with
  a clear message telling you to install it.

## Aligning shot durations to the voice — `align_voice`

Hand-typing shot durations to match a voiceover is guessing. The
voice is the master clock, so `align_voice` measures the cuts:

```bash
mediakit align-voice film.json
mediakit align-voice film.json --lines lines.json --apply -o film-aligned.json
```

- Dialogue comes from each shot's `dialogue` field, overridden per
  shot by a `--lines` file `[{shot, dialogue}]`. Shots with no
  dialogue keep their durations; the spoken shots split the voice
  time their run covers.
- Each spoken shot's share is proportional to its dialogue
  characters (whitespace removed — one CJK character counts the
  same as one Latin letter), then each interior boundary snaps to
  the middle of the nearest pause within 600ms (`--snap-window-ms`,
  pauses of at least `--min-silence` seconds, default 0.25,
  at `--threshold-db`, default −40).
- Durations are whole frames at the film fps, and each spoken run's
  frame sum is preserved — the aligned film still tiles lead +
  voice + tail exactly, so `assemble validate` passes on it.
- Plan mode (default) writes nothing: it reports the
  `dialogue_key` (sha256 over `[[shot id, dialogue]]` in film
  order), per-shot durations/deltas/snap info, and violations — a
  still image or color card pushed past the 2.5s motion gate, a
  text layer ending past the new shot duration, a transition longer
  than its shorter neighbour, a hook window past its shot.
- `--apply` writes the aligned film (never over the input) and
  embeds the dialogue it aligned from, so a later re-align
  reproduces the same key without a `--lines` file. It re-validates
  the written file and refuses when there are violations, or when
  `--expected-key` differs from the computed key — a changed line
  or a reordered shot refuses with `DIALOGUE_CHANGED` instead of
  silently aligning the wrong script.

The idea is agent-storyboard's `timing.mjs`
(`estimateTiming`/`applyTiming`/`dialogueKey`), re-implemented for
MediaKit's frame-exact film math. One deliberate difference: the
snap target is the pause midpoint, not the silence start — the
exact start of a detected silence wobbles with the threshold,
while the middle of a pause is silence on both sides.

## Cache and approval

- Shot segments are cached per shot in
  `.mediakit-assemble-cache/` next to the manifest, keyed by the
  shot + asset bytes + dimensions/fps/preset. A re-render reuses
  unchanged shots (verified by size + SHA-256); editing one shot
  rebuilds only that shot. Preview segments use different keys
  (half size), so a preview never pollutes a full render.
- A checkpoint ledger (`--checkpoint-file <path>` on preview/render)
  records each shot the moment its segment is ready — cache key +
  segment digest, written atomically after every shot, so a kill
  mid-render leaves a truthful record. `assemble --mode status
  --checkpoint-file <path>` verifies each recorded shot against the
  cache and reports `done` / `stale` (the film changed that shot) /
  `missing` (cache entry gone) / `pending` (never recorded). One file
  holds one mode: handing a render a preview checkpoint starts a
  fresh ledger and reports `reset_from_mode`. The receipt and the
  preview doc echo the ledger as `checkpoint_file` + `checkpoint`
  (`shots_done` / `shots_total`).
- The fingerprint is SHA-256 over the manifest bytes + voice bytes +
  asset bytes + caption bytes + style values. Any change to any of
  them invalidates the approval, and `render` says exactly what
  changed (manifest / voice / asset / captions).
- The receipt (`assemble-receipt.json`) records the fingerprint,
  the approval status (`approved` / `forced`), per-shot cache hits,
  the measured final duration/dimensions/loudness, the chapters,
  and the `qa_report` result.

## Multiple cuts — one film, several deliveries

A film may declare `cuts: [{id, name?, shots?}]` (1–16 entries)
to deliver a full film plus shorter versions from the same shots
and assets — a teaser, a middle-only cut, a vertical re-cut. The
id `full` is reserved: it is the implicit whole film and is always
first, even when `cuts` is absent. A cut's `shots` is a strictly
increasing list of shot indices (default: all shots); `name` is a
≤128-char display label (default: the id).

- The full cut IS the film: same fingerprint, same approval path,
  same legacy output names (`final.mp4`, `preview.mp4`,
  `assemble-receipt.json`). A film without `cuts` renders
  byte-identically to before.
- A cut's voice is sliced from the padded film voice at the cut's
  shot windows (a gapped cut concatenates the windows); chapters
  and explicit SFX are re-based to cut time, and anything that
  falls outside the cut is listed as dropped — never silently
  lost. A transition is dropped where the cut skips the previous
  shot (a hard cut). `plan` discloses every cut (shots, windows,
  chapters/chapters_dropped, sfx/sfx_dropped, dropped_transitions,
  hook) and `validate` a summary; `validate`/`plan`/`preflight`
  are film-level and refuse `--cut`.
- `--cut <id>` (preview/approve/render/status) targets one cut:
  outputs are `final-<id>.mp4` / `preview-<id>.mp4` /
  `assemble-receipt-<id>.json`, the approval file is
  `<stem>.assemble-approval-<id>.json`, and the checkpoint ledger
  gains a `cut` field — a ledger from another cut is a
  `cut_mismatch` (not a stale film), and `status` without `--cut`
  adopts the cut the ledger holds. A render without `--cut` on a
  film with cuts first checks the approval of EVERY cut, then
  renders all of them, full first, sharing one `--checkpoint-file`
  namespaced per cut (`ledger-teaser.json` next to `ledger.json`).
  An async render always renders exactly one cut (`--cut` is
  required when the film declares cuts).
- Limit: `.ass` captions cannot be re-based, so a non-full cut
  with `.ass` captions is refused — use `.srt`/`.vtt` for films
  with cuts. The full cut never re-bases and accepts `.ass`.
- `verify_cuts --cut <id>` verifies one cut's render against the
  cut's own timeline (same cut resolution as the render — a
  dropped transition is checked as the hard cut it became); run
  it on `final-<id>.mp4`. Without `--cut` it verifies the full
  film; verifying a cut's video against the full film fails on
  duration, which is the correct catch for a wrong delivery.

## Async renders (jobs)

A full render takes minutes, so the MCP call does not have to
wait for it. `assemble --async` / `async:true` (render mode
only) validates the manifest and the approval gate
synchronously, then returns a `job_id` immediately and renders
in a detached worker process. Poll it with the `job` tool:

- `job {job_id, action: "status"}` — `queued` → `running`
  (with `progress: {stage, percent}` + the live `pid`) → `done`
  (with `result`: output, duration, frames, LUFS, SHA-256, QA
  verdict) or `failed` (with `error`). Poll every 2s — a render
  takes minutes, not seconds.
- `job {action: "list"}` — all jobs, newest first.
- `job {job_id, action: "cancel"}` — stops a queued or running
  job. The worker is its own process group, so the kill takes
  the ffmpeg children with it; a job cancelled while queued is
  never rendered, and a cancelled job stays cancelled — the
  worker never overwrites it with done/failed afterwards.
- Cancelling a terminal job (`done` / `failed` / `cancelled`) is
  refused; an unknown id is `JOB_NOT_FOUND`.
- Jobs live under `MEDIAKIT_JOBS_DIR`, else
  `<workdir>/.mediakit-jobs`, one directory per job (`job.json` +
  `worker.log` — the worker's stdout/stderr, including the
  receipt JSON it printed).

## CLI

```bash
mediakit assemble film.json --mode validate
mediakit assemble film.json --mode plan
mediakit assemble film.json --mode preview -o out/ --preview-seconds 20
mediakit assemble film.json --mode approve -o out/
mediakit assemble film.json --mode render -o out/
mediakit assemble film.json --mode render -o out/ --force
mediakit assemble film.json --mode render -o out/ --force --async
mediakit job <job-id>            # status
mediakit job --list              # all jobs, newest first
mediakit job --cancel <job-id>   # stop a queued/running job
```

## Out of scope for v1

Dual-format output (one manifest = one aspect — run `social`
after for the other ratios), and motion detection inside video
shots.
