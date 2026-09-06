# 0115 — A speed line is a stamp, not a trail

**Status:** accepted, 2026-09-05 (branch `dhin`). Client render only — the
determinism domain is untouched, the CONTENT stamp is unmoved, no golden
scenario builds the system. Framework:
`packages/client/src/render/speedlines.ts` (the whole mechanism — the stroke,
the three families, the cel step, the pixel floor), the spec types on
`ViewDef.speedLines` (`client/src/def.ts`), `RigRenderer.drawnBonePos` and
`air` on `beatsOf` (`render/rig.ts`), the construction and per-frame drive
(`createApp.ts`), and the opt-in on the offline harness
(`StageOpts.speedLines`, `Stage.camPos`/`camPx` — `packages/stage`). Content:
the ink and the humanoid's numbers (`content/fx/speedlines.view.ts`), the
pawn's one line (`content/pawn/view.ts`), the Speed lines row
(`content/world/environment.view.ts`). Studio: on in the anim tool, so a mark
can be looked at at a named tick. Pinned by
`packages/client/test/speedlines.test.ts` (30 — the geometry, the placement and
the housekeeping), `site/test/speedlines.test.ts` (18 — the ink and the
composition), `site/test/speedline-gates.test.ts` (6 — the gates, against the
real rig), `site/test/speedline-moments.test.ts` (4 — the punctuation) and
`site/test/speedline-cost.test.ts` (3 — the cost property).
**Looked at as stills in the studio; NOT felt in motion** — see "What is owed".

## The ask

*"High quality artistic speed lines that come from our character when we are
moving fast and doing things like jumping or running. We want these speed
lines to show animation and the movements of the character. We want it to be
artistic … we want to know the secrets that make these speed lines from the
character look good. Also when are the best times to use them."*

Two halves, and they pull in different directions. "Speed lines" as a phrase
usually means the screen-space vignette every engine has a shader for. "Come
from our character" and "show the movements of the character" mean something
else entirely, and it is the harder and better thing.

## What the craft actually says

Manga does not have one device here; it has three, and they are named
separately because they do different jobs.

- **動線 / 流線 (dōsen / ryūsen), motion lines** — drawn CLOSE to the subject,
  tracing the path a specific part swept. This is the one that shows the
  animation, and Clip Studio's own guidance is explicit that these are drawn
  near the character while speed lines are drawn in the background.
- **スピード線 (speed lines)** — parallel lines in the PLATE, behind, along the
  travel. "The world is going past", not "this arm did this".
- **集中線 (shūchūsen), focus lines** — radial, from a ring around the subject
  inward or outward, with a hole in the middle the subject sits in. Punctuation
  and attention, fired on one beat.

The 3D literature lines up with that split. Lendenfeld's survey of smear frames
in games separates elongated in-betweens, multiples, and motion lines/streaks,
and the SIGGRAPH 2024 SMEAR paper implements the same three from one underlying
quantity — with the rule that stylisation is limited to fast-moving parts by
vertex velocity, which is the gate this system's `LimbStrokes.gate` is.

So: three families, one primitive. A STROKE.

## The decision

**A stroke is a stamped, camera-facing, tapered ribbon with a life.** Content
decides whether a given stroke is a limb's arc, the air a body pushed, or the
punctuation on a moment; the mechanism draws strokes and never learns those
words. One mesh, one draw call, one material.

### The secrets, in the order they matter

Every one of these came out of the craft rather than the graphics, and the
first two are worth more than the rest together.

**1. A stroke is a STAMP, not a follower.** This is the whole difference
between an anime smear and a CG trail, and it is one line of code. A trail
renderer keeps its tail attached to the moving thing, so the ribbon wobbles and
slides and reads as jelly. A cel's speed line is ink on the plate: laid down
once, never moved again, and the character runs out from under it. Nothing here
is re-positioned after birth — which is also why it costs nothing per frame.

**2. The cel step.** Strokes are born on a quantised clock (12 Hz — action shot
on twos) and their fade steps down in whole levels (`ink.steps: 3`), so a mark
is there, then fainter, then gone. A smoothly interpolated alpha is the loudest
possible tell that a computer drew it; it is the same reason Arc System Works
animate character rigs at 15 fps inside a 60 fps game. Every family on one body
steps TOGETHER, because a hand-drawn frame carries all of its marks at once.

**3. The width is a curve.** A constant-width line is wire. `StrokeTaper` is a
named vocabulary — `comet`, `brush`, `wedge`, `hair` — because each name is a
claim about what kind of mark this is, and the width is written per sample so
the profile is free at draw time.

**4. Two values, not one.** A bright core inside a darker rim survives any
background; single-value ink is at the mercy of the sky, and this game has a
day/night cycle so it will meet both inside one session.

**5. The gap.** A motion line does not touch the thing it belongs to. Welded to
the fist it reads as a growth. Every burst's `inner` is set to clear the
silhouette for the same reason — and the first cut got this wrong twice (see
below).

**6. The arc, not the vector.** A limb swings; the mark follows the swing.
`LimbStrokes.travel` is how much of the body's own displacement is kept on top
of that. At 1 a sprint turns every limb into the same horizontal streak and the
animation disappears into the travel; at 0 the arc is perfect, pinned to the
character, and reads as a logo. 0.42.

**7. Restraint, and a duty cycle.** Two bones, not four. Four wake lines, not
twenty. Lives of a sixth of a second. The gates are set so a walk and a run
leave nothing at all — a stylisation that fires during ordinary movement is not
a stylisation, it is a filter.

### When to draw them — the answer to the second half of the ask

- **On a CHANGE of speed, not at speed.** The eye reads acceleration. Lines at
  a constant sprint become wallpaper inside a second; lines at the moment you
  reach it are information. `WakeStrokes.surge` hangs extra marks on the
  acceleration for exactly this.
- **On the accent frame of an action** — the push-off, the touchdown, the
  strike, the cut. That is the burst family, and it is the one that must never
  be continuous.
- **When the frame rate cannot resolve the motion.** A hand at 10 m/s crosses
  17 cm between frames; that is what a smear is FOR, and it is why the limb
  gate is measured in the body's own frame rather than the world's.
- **NEVER while the player is reading the screen.** `SpeedLinesSpec.quiet` is
  an `AnimFlags` mask and the pawn names `AIM`. Down the sights the screen is
  being parsed, and marks flying off both hands are noise on the one frame
  precision was asked for.

### What this deliberately is NOT

**There is no screen-space focus-line vignette**, and that is a decision. A
vignette is anchored to the LENS; the ask was for marks that come off the
character and show what the character did. The burst family does the 集中線 job
in world space, where it stays pinned to the body it belongs to, survives the
camera moving, and is occluded by the world like everything else. It would be
half a day to add the vignette on top (`content/world/post.view.ts` owns the
chain) and it would cost a full-screen pass and a quality-tier field; it should
be added, if at all, for a specific dramatic beat rather than for speed.

**The marks are achromatic.** `content/ui/tokens.view.ts` states the rule and
the reason: `post.view.ts` runs a `selectiveSaturation` that drains the world
and spares RED so the only saturated thing on screen is the thing trying to
kill you. A hued speed line would compete with the single channel the renderer
works hardest to protect. So the ink is the interface's own two values —
`INK` over `GROUND` — and `speedlines.test.ts` fails if that stops being true.

## The altitude, stated plainly

This is a framework change and it did not have to be one until the last step.
Everything about drawing stamped ribbons could live in `content/`, the way
`dust.view.ts` and `bugs.view.ts` do — a content module gets a `View` at build
and an `EnvFrame` every frame.

What content cannot get is **where a bone is drawn.** `EnvFrame` carries the
world, the player id and the health; the rig is not on it and should not be,
because it is curated as "what the HUD already knows". Without bone positions
the only available family is a body-level wake, and "show the animation" is
precisely the part that needs the limbs.

So the seam is the one `lamps` and `emitters` already hang off: **mechanism in
`packages/client/src/render`, policy on `ViewDef`.** Every number that decides
what a mark looks like is in `content/fx/speedlines.view.ts`; the framework
holds no colour, no taper choice, no gate and no moment.

Two small reads were added to `RigRenderer` for it, both pure:

- **`drawnBonePos`** — `boneWorldOf` answers where the PRIM skeleton put a
  bone, which is right for the retarget and the goldens and wrong for anything
  that leaves a mark: under the stock VRM the two are 0.30 m apart at the
  chest. It reuses `applyAttach`, so there is no fourth definition of that
  rigid move to drift.
- **`air` on `beatsOf`** — see below. It replaced a `landT`/`landSev` pair that
  was added first and turned out to be the wrong signal.

## What the first cut got wrong

Four things, all found by measuring rather than by reading, and all worth
recording because three of them would have passed every test in the repo.

**The ring index was a lap out.** `resampleRing`'s oldest-entry index was
`(head - count + ((k % count) + count)) % cap`, which is `head + k` — the right
answer whenever `count === cap` and the wrong one every time before the ring
has filled. Every test that ran a full ring agreed with it. The one that
started a body with five frames of history caught it.

**The gates were guessed and both were wrong.** `site/test/speedline-gates.test.ts`
now drives the real scenarios through the real rig and measures what the system
measures. The drawn hand, in the body's own frame, in m/s:

| scenario | p50 | p90 | max |
|---|---|---|---|
| walk | 1.0 | 1.4 | 3.3 |
| run | 1.7 | 2.1 | 2.1 |
| sprint | 3.5 | 4.8 | 6.0 |
| axe swing | 0.1 | 4.6 | 10.0 |
| sprint pivot | 3.4 | 5.0 | 12.5 |

A run's hands are SLOWER than a walk's peak — the run's arm carriage is
tighter — so there is a clean gap to sit in at 3.4, right at a sprint's median,
which is what makes the marks pulse with the stride. The first guess of 4 / 10
would have drawn almost nothing during a sprint and reserved the whole upper
range for a swing nobody makes most of the time.

**Every stroke was sub-pixel.** The wake was authored at 8 mm of half-width and
the gain multiplied it, along with the length, the count and the opacity — so a
half-strength sprint was an eighth of a mark. The live buffer six metres from
the lens held strokes 1.1 to 4.6 mm ACROSS: a quarter of a pixel to one pixel,
which on screen is not a thin line but grey speckle that crawls. Two fixes. A
`MIN_PX` floor on the drawn width paid for in alpha, which is `dust.view.ts`'s
trade for its motes and for the same reason; and a `WEIGHT_FLOOR` on what the
gain may take off a mark's width and opacity at all — an inker does not draw a
line at thirty per cent width, they draw FEWER lines, so count keeps the whole
range and weight gets a floor.

**A jump drew nothing, for two independent reasons.** Edges are read every
frame and marks are laid on the cel step, and the first cut noticed an edge,
found the step was not due, and set the phase so the next frame would be one —
without keeping the EDGE, which by then had been overwritten. Four frames in
five the moment was silently dropped; `jump arc` produced two strokes in five
seconds, both by luck. Moments are queued on the tracker now and drained on the
step.

And underneath that, a second one: the landing hung off the rig's `land` beat,
whose clock only resets above `SOFT_VY` (4 m/s), because the absorb POSE must
not fold a body that stepped off a kerb. Right for the pose, and it means an
ordinary jump's landing never fires it at all. The event is now the rig's
airborne edge (`beatsOf().air`) and the WEIGHT is a descent this system
measures from its own ring, floored so every touchdown punctuates. A jump that
marks the push-off and nothing on the way down reads as an effect that broke.
`jump arc` went from 2 strokes to 20.

## Cost

One draw call, one mesh, one material, no render target, no readback. The
geometry is fixed at build (256 strokes × 8 samples × 2 vertices, indexed once);
a stamp writes 16 vertices' worth of attributes through `addUpdateRange` and
nothing is touched again until the slot is reused. The vertex shader does the
billboarding, so a moving camera costs zero CPU. Per tracked body per frame the
CPU cost is one ring push per bone plus, on the cel step only, two resamples.

**Measured** (`site/test/speedline-cost.test.ts`, node, every body sprinting):
**0.09 ms a frame at 200 bodies**, against a 6 ms frame — and the same 0.09 ms
at 40, because the `range` gate decides who draws and the extra 160 are past
it. That equality is the cost argument, so it is the assertion; the wall clock
is printed for a human and bounded only loosely, since a timing assertion tight
enough to be interesting is one that fails on somebody else's laptop.

Nothing in the steady-state frame path allocates. Getting there took four
changes found by reading it back, and they are the sort that never show up as a
bug: `stamp` was building an object spread, two `THREE.Color`s and two arrays
per MARK (the ink is resolved once per def now, into a flat pre-linearised
record cached on a `WeakMap`), and rebuilding its attribute list each call; the
capture loop was iterating a `Map` with `for…of`, which allocates an entry
array per bone per frame (parallel arrays now).

**The GPU side is still unmeasured** — see below.

## The review pass, and what it found

The build above was reviewed as a whole afterwards — a fresh read of every
line, an export-usage audit, a cost measurement, and a look sweep across the
moods. Eight things came out of it, and the pattern is worth stating: **not one
of them was about how a mark looks in a still, and every one of them passed the
whole suite.**

Three were real bugs with a shape a screenshot cannot have:

- **The moment queue only ever grew.** Edges are read every frame and drained
  on a cel step, and the step is behind three early returns — the row is Off,
  the body is quiet, the body is out of range. A body away for a minute stored
  a minute of take-offs and landings and fired all of them on the frame it came
  back. The three silent paths drop the queue now; punctuation that could not
  be drawn when it happened is punctuation gone.
- **`reset()` did not reach the GPU.** It zeroes every life, but three uploads
  only the listed `updateRanges` — an EMPTY list is how a whole-buffer upload
  is asked for. With the stamps' ranges still on it (22 of them, in the test
  that found this), the wipe landed on those slots only, every other slot kept
  its old `(birth, life)`, and `uTime` going back to 0 made `t` zero — so every
  dead mark in the buffer came back at full opacity on the next scrub.
- **The scrub was not repeatable.** A seek is reset-and-replay, and the jitter
  seed was not reset with it, so seeking twice to the same tick drew different
  marks — which quietly undoes the one property the studio's scrub exists for.

Two were leaks of a kind the stage has been bitten by before:

- **No `dispose`.** `packages/stage` switches scenario by disposing a stage and
  booting the next into the same scene, and its own `dispose` carries the scar
  from the last time a render object was left behind. This mesh sets
  `frustumCulled = false`, so a leaked one is not even skipped.
- **Update ranges piled up during a scrub**, which replays hundreds of ticks
  between two draws. Past `RANGE_CAP` the list is dropped and the whole buffer
  goes instead.

One was a look bug hiding behind a claim this ADR makes:

- **The rim was sub-pixel, so "two values, not one" was not actually
  happening.** As a FRACTION of the half-width, with the core ending at 0.52
  and the brush's alpha already falling from 0.66, the band where the rim was
  both its own colour and fully opaque came to 14 % of a half-width — and a
  limb mark six metres out is 2.6 px of half-width. Visible in a zoom as a dark
  line on one edge and nothing on the other, which is what a sub-pixel feature
  looks like. An inker does not scale the outline with the stroke; it is one
  pen width whatever the mark. The rim is a constant `RIM_PX` inside the edge
  now, and the authored `ink.core` became the FLOOR that stops a thin mark
  going all rim.

And two were dead weight:

- **`toneMapped: false` did nothing.** It was the only use in the kit, and
  `toneMapped` appears nowhere in three's node path — only in its WebGL
  helpers. Had it worked it would have been wrong: the scene renders linear and
  `post.view.ts` calls `renderOutput` for everything at once, so a material
  that opted out would be the only thing in the world not sitting in the same
  exposure as the world.
- **`speedLineScale` was exported and imported by nothing.** Content declares
  the row; the framework reads it.

Allocation in the frame path went to zero along the way — `stamp` was building
an object spread, two `THREE.Color`s and two arrays per MARK, and rebuilding
its attribute list each call; the capture loop was iterating a `Map` with
`for…of`, which allocates an entry array per bone per frame. See "Cost".

## How they hold up across the moods

Swept with `__schizo.speedLines.probe()`, which holds one of each taper still
so a mood can be photographed rather than chased. Four axes, which is what the
six moods reduce to:

| Case | Verdict |
|---|---|
| `deadlight` t 0.02 — near-black night | Strongest read of the four. Both weights clear against sky and building |
| `deadlight` t 0.50 — bright blue day | Reads on the sky and across the building; the rim is doing the work at the boundary |
| `ashfall` t 0.35 — pale grey haze, the worst case for white ink | Legible, and the case that justifies the rim outright — the dark edge is what separates the mark from the grey |
| `bloodmoon` / `neon` — fully saturated red and magenta | Neutral ink stays neutral against a drenched frame, and does not compete with the red the grade protects |

One taste call worth naming rather than fixing: the ink is a fixed value
against the tone-mapped scene, so at night the marks are the brightest thing on
screen and at noon they sit in. That is the anime convention — ink is ink, not
a light — and it is why they read at all in `ashfall`. If they ever want to
follow the mood, `content/world/mood.view.ts` is where the coupling would go
and it should be a deliberate decision, not a drift.

## What is owed

- **Feel.** Every judgement in this ADR was made from stills in
  `/studio/anim/` and from numbers off the live buffer. The Chrome tab
  available to the agent reports `document.hidden`, so `requestAnimationFrame`
  never fires and the game cannot be watched at rate (the standing trap; the
  studio's reset-and-replay is what made stills possible at all). **Nobody has
  seen these marks move.** The cel step is the single most feel-dependent
  number in the file and it has been reasoned about, not watched.
- **A GPU cost number.** The argument above is structural, not measured.
- **The moods in MOTION.** They were swept with held marks, which answers
  "does the ink read" and not "does the effect read". `goldenhour` and
  `blackout` were not swept at all — the four axes above were judged to cover
  them, which is a judgement rather than a look.
- **A second body.** `humanoidStrokes(scale)` scales its lengths, and no
  non-canonical morph has been on screen with marks on it.
