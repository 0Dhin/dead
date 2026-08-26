# 0054 — A mood is a table the clock reads

**Status:** accepted · 2026-08-25

## Context

The world had exactly one look: a hand-tuned NIGHT, written as literals at the
point in `content/world/environment.view.ts` where the sky was constructed. That
was the right shape while there was one, and it stopped being the right shape
the moment we wanted two — a day/night cycle, and a set of moods different
enough that the game reads as a different game in each.

The reason it stopped working is not that literals are ugly. It is that **half
of the look was never in the palette at all.** A `SkyPalette` covers the dome
colours, the sun direction and the clouds. It does not cover:

- the two light intensities (`env.sun.intensity`, `env.hemi.intensity`),
- the mist band (`MIST_DENSITY`/`MIST_HEIGHT`/`MIST_AERIAL` in `post.view.ts`),
- the resting grade (`GRADE_SATURATION`, `VIG_REST`, same file),
- the raymarch strength (`VOL_INTENSITY`, `volumetric.view.ts`),
- the mote tints (`MOTE_DIM`/`MOTE_LIT`, `dust.view.ts`).

A second look written the same way as the first would have had to reach into
five modules' private constants. A sixth would have had to do it again.

## Decision

**The look is a struct, a mood is a table of them, and the clock reads it.**

- A **`Look`** is every number the world's appearance is made of at one
  instant — flat, complete, plain numbers and sRGB hex, no `three`.
- A **`Mood`** is a list of Looks pinned around a 0…1 clock, plus a `period`.
- **A mood with nine stops IS the day/night cycle. A mood with one stop is a
  still.** Same mechanism, same code path; a mood with `period: 0` simply never
  consults the clock.

All of it lives in `content/world/mood.view.ts`, in the safe zone. **No
framework file was touched, and the CONTENT stamp did not move** — everything
here is render-domain, which is the check's own verdict rather than a claim.

### Why "the vibe" and "the time of day" are one system, not two

The obvious design is a base day cycle plus a mood applied as a grade over it.
It was rejected for a concrete reason: every mood then looks like the same day
wearing a filter, which is the opposite of "the vibe can be very different".
`ashfall` is not tinted noon — it has different mist, different fill, a
different disc weight and a saturation half of anything else in the file.

The next design after that — partial Looks layered over a base — was rejected
for a harder reason: **interpolating two partials that name different fields
has no honest answer**, and "inherits unless overridden" makes a mood a diff
nobody can read. Every stop states everything, and `blend` is a lerp with no
cases in it.

### Where the phase comes from: `world.tick`

Not `Date.now`, not a render clock. The tick is the one number every client
already agrees on, so every client's sky agrees for free with nothing new on the
wire — which is S4 ("never stream what a replica can derive") satisfied by
construction rather than by argument. It also means the sky slows with the world
on a hitching machine instead of running ahead of it, and that a replay replays
its own weather.

This is the thing `sky.ts` has anticipated in a comment since it was written
("a world can drive time-of-day later by mutating `Sky.uniforms` per frame —
derived from replicated sim state, nothing new streamed"). This is that.

### One luminary, three discs

The sky has exactly ONE direction uniform, and the framework's `setSunDir`
couples the dome disc and the shadow-casting light to it. A cycle that wanted a
sun by day and a moon by night could have broken that coupling. It does not.

Instead all three discs read the SAME `sunDir` and the SAME `sunColor`, and
differ only in SIZE — which is `sunNode`'s one build-time argument and therefore
the only thing a uniform cannot change. `sky.view.ts` composes three of them at
1.6° / 2.6° / 6.0°, each multiplied by its own weight uniform, and the mood
crossfades between them. Consequences:

- **Sunset is a crossfade in place**, not one body vanishing and another
  appearing somewhere else.
- **Nothing has to keep two palettes agreeing.** The mood drives `sunColor`
  warm by day and pale by night; whichever disc is weighted takes it.
- **Shadow direction is continuous all the way round the clock.** The azimuth
  sweeps a full 360° over a turn and the elevation bobs twice — once for the
  sun's noon, once for the moon's midnight. It is not astronomy. It is a key
  light that never jumps, which is worth more.

The third disc (`MOON_HUGE_DEG`, ~20× the real moon) exists for exactly one
mood. A moon that size does not read as astronomy, it reads as *wrong*, and
reading as wrong is the job.

### Nothing rebuilds

ADR 0016's rule holds unchanged and is the reason a mood may change per frame at
no cost: **the day and the night are both in the graph, always, and a uniform
picks between them.** A sky that recompiled at dawn would stall the frame every
ten minutes. The cost is a few extra ALU in a shader that runs once per
background pixel and is nowhere near the frame's bottleneck.

Three things had to become live to make that true, and all three were content:

1. **`MistEnv.fogColor`** was a `THREE.Color` baked into the graph at build
   time. It is now `sky.uniforms.horizon` *itself* — not a copy — which makes
   `resolveSky`'s fog-colour-equals-horizon coupling structural. This was the
   one genuine bug in the way: a dawn whose sky went orange over fog that stayed
   navy is not a sunrise, it is something you can see is broken.
2. **`PostRest`** grew `vignette` and `saturation`, so `reactTo` reads its floor
   from the struct instead of from two module constants. A mood moves where the
   picture sits at peace; the response to being bitten is unchanged and shared.
3. **The dust tints** became uniforms with a `setTint`. The mote field is the
   only part of the picture centimetres from the lens, so it is the one colour
   the player reads at all times without noticing — `neon` tinting it cyan
   against a magenta sky is most of what makes that mood work.

## Consequences

- **The shipped night is now a row in a table** (`SHIPPED_NIGHT`), and
  `DAY_START_PHASE` puts it under frame one of a fresh world. The game opens on
  the frame it has always opened on. `site/test/mood.test.ts` asserts that row
  field-by-field against the modules its numbers came from, so a retune in
  `post.view.ts` that forgets it fails rather than drifting.
- **Adding a vibe is a `Look` literal and a line in `MOOD_IDS`.** There is no
  branch on a mood name anywhere in the codebase, which is the property that has
  to survive.
- **Two new settings rows** (Mood, Time) come through the `SettingSpec[]` seam
  ADR 0016 built. The framework still has not learned what fog is.
- **`?mood=` and `?tod=` are the authoring loop.** `?tod=` is a raw phase rather
  than a named hour on purpose: the frames worth judging are the ones *between*
  stops, and waiting ten minutes per attempt is how a palette goes untuned. It
  is deliberately not persisted — it is a tool, not a preference.
- **`MIN_ELEVATION` is a real constraint, not taste.** `defaultLights` builds a
  ±45 m shadow box centred on the origin; a key light nearer the horizon than
  ~14° throws shadows longer than that box can hold and they clip at the plaza's
  edge. `blend` lifts rather than clips, and the test holds it between stops as
  well as on them.
- **`VIG_MAX` became a real ceiling.** It had comfortable headroom against a
  resting 0.34; `blackout` rests at 0.52, so a bad wound in a pressing wave now
  genuinely clamps. That is the intended feeling, and it is why the test asserts
  no mood rests above it.
- **Noon is deliberately overcast.** The one stop that could undo the game is a
  picnic sky over a plaza full of zombies — it is funny, and the horror does not
  come back at dusk once it has been laughed at. The top of this day is bright
  and bleak, and bleak survives being lit.
- **What is NOT here, and what this is shaped for:** waves do not pick the mood
  yet. The Director already publishes `wave` on replicated script state and
  `environment.view.ts` already reads that entity for `intensity`, so the hookup
  is one function from a wave number to a `MoodId` and nothing in this ADR has
  to change for it. That is the point of a mood being a name in a table.

## What this cannot tell you

Whether any of it looks good. Six palettes and nine stops are a real-hardware
question (C3) — headless GPU is SwiftShader and lies. The tests pin that the
table is self-consistent, that the shipped night survived, and that the clock
never hands the world a frame nobody authored. They cannot pin a colour.

---

## Postscript — the second pass, and a position that changed

The first pass covered the sky, the lights, the mist band and the resting
grade. Reviewing it against *everything the environment actually is* found six
levers it could not reach, and one of them was a real bug rather than a gap.

### What was still out of reach, and now is not

| Lever | Was | Is |
|---|---|---|
| **The split tone** (ASC-CDL slope/offset/power) | three baked `vec3`s | live uniforms, in `BASE` |
| **Fog character** (bank amplitude, sunward glow) | module constants | `mistBanks`, `mistGlow` |
| **Fog/dust/shaft drift speed** | fixed rates | all read `windSpeed` |
| **Shaft density** | a uniform nothing drove | `shaftDensity` |
| **Dust population** | tier-only | `dustDensity` (a multiplier) |
| **Local contrast, grain, exposure** | constants / tier-only | `localContrast`, `grainScale`, `exposure` |

Two of those deserve their reasoning recorded.

**The split tone was the worst omission.** It is the largest colour lever in
the stack, and baking it meant every mood — however different its palette —
came out through the cold-shadows/warm-highlights grade the *night* was built
on. That is right for the night and wrong for `neon`, whose darks want to fall
violet, and for `bloodmoon`, which wants them red. It is now the one place a
mood can invert the house style, and both of those moods do.

**Exposure is the only lever that moves the whole picture.** Every other
brightness field moves lit surfaces; this one moves emissives with them. It is
why a green exit sign reads as a faint marker at noon and as a beacon in
`blackout` without either mood mentioning the sign. `toneMappingExposure` is a
`rendererReference` in three's tone-map node, so it is a per-frame uniform
write and not a rebuild.

**`windSpeed` became the world's one wind.** It drove cloud drift and nothing
else, which left the mist banks, the volumetric churn and the dust sliding at
fixed rates that disagreed with the sky above them. The three content readers
integrate it (`windPhase`, accumulated per frame) rather than multiplying it
into `time` — the obvious `time.mul(wind)` spelling makes a mood that changes
the wind *teleport* the pattern instead of speeding it up.

### The position that changed: partial looks

ADR 0054 above says every stop must state every field, and that "inherits
unless overridden turns a mood into a diff nobody can read". **Half of that is
now wrong and the file does the opposite.**

The half that stands, unchanged: a partial look blended against another partial
has no honest answer. `blend` and `lookInto` still never see anything but
complete Looks.

The half that inverted: *a full literal reads better*. That was true at 24
fields and false at 34. What makes `ashfall` **ashfall** is about eight numbers,
and burying those among twenty-six every mood shares hides the mood rather than
revealing it — the grade triples being the clearest case, at nine numbers that
are identical in five of six moods. So `look(partial)` spreads over a `BASE`
**at module load**, resolving to a complete `Look` before anything downstream
sees it. `BASE` is the shipped night, which makes every literal a legible diff
against a real look instead of against zero — and makes `NIGHT` literally
`look()`.

### `variant` — derivation, and why `ashfall` uses it

"The day, but ashen" as nine hand-authored stops is a second table that has to
be kept in step with the first forever; retune dawn and ashfall's dawn silently
stops being dawn. `variant(base, spec, patch)` maps a **function** over a
mood's stops at module load and returns an ordinary `Mood`. The patch is a
function rather than a flat override set because that is what lets it say the
useful things — "drag every colour 70% toward ash", "halve the key, whatever
the key was", "cap saturation rather than scale it". `ashfall` is now the day
put through that filter, so an ash-choked *dawn* exists, which no still could
have produced.

### A mood is never cut to

Every field in a `Look` is a physical claim about the world, and a world does
not change those between two frames. Each `Mood` carries its own `fade`
(`bloodmoon` lands in 2 s, `ashfall` settles over 9), and the environment
snapshots **what is on screen** — not the outgoing mood's table — so a mood
changed mid-fade keeps its place. This is the piece the wave hookup was
actually blocked on.

### What the live check caught that three green gates did not

**A black screen at 100 fps.** `dustDensity` multiplies the tier's mote count;
`instanceCount` is a promise about buffers sized once at construction; and
WebGPU answers an over-long instanced draw by rejecting the whole command
buffer:

```
Instance range (first: 0, count: 3570) requires a larger buffer (42840)
than the bound buffer size (36000) of the vertex buffer at slot 1
```

Every frame died. Four of six moods rendered nothing, and the only reason
`deadlight` mostly worked is that its noon density happens to be *below* 1.
Nothing in the picture pointed at dust.

`dustAlloc` is now sized for `DUST_MOOD_MAX` as well as the richest tier,
`resize` clamps as a backstop, and `mood.test.ts` refuses a mood that authors
past the ceiling — which caught `ashfall` at 2.04 immediately, because it
*multiplies* the day's own density rather than replacing it. The ceiling went
to 3.

The general lesson is the one C3 already states and this is the sharpest
instance of it yet: **a test that never draws cannot see a draw-call bug.** The
gates were green through all of it.

### Still not reachable, and deliberately

- **The soundscape is mood-blind.** The ambience beds are wave-driven. A mood
  ought to be able to muffle the world (`ashfall`) or empty it (`blackout`),
  and that wants either per-mood assets or a filter node on the bed — a
  decision, not a field.
- **Lamps and headlights do not know the hour.** Exposure papers over it;
  actually switching them at dusk is a lamp-lifecycle change (ADR 0011's
  territory), not a palette one.
- **Weather is not an orthogonal axis.** Rain cuts across time-of-day and would
  want its own axis rather than a mood per hour × per weather. There is no
  precipitation system to drive yet.
- **Shadows cannot be switched off by a mood.** `castShadow` recompiles
  materials, so it stays a tier lever (ADR 0011). `ashfall` takes the shadows
  away by cutting the key and flooding the deck instead, which is cheaper and
  reads the same.

---

## Postscript 2 — a review pass, the dust, and god rays

### Two correctness holes the review found

**The elevation floor was applied in one place and not the other.** `blend`
lifted anything below `MIN_ELEVATION`; `look()` did not. So a stop authored at
5° kept the 5 in the table and showed 14 on screen, with nothing anywhere
admitting the difference. A mood is judged by *reading* it, so what it says has
to be what it does — `look()` clamps too now.

**Nothing guarded that a `Look` field is actually used.** A field added to the
struct and forgotten in `applyLook` fails nothing: the table resolves, the blend
blends, the tests pass, and the number simply never reaches a uniform. Same
failure `ui-settings.test.ts` guards for a settings key with no consumer, and
now caught the same way — two source scans assert that every field is read by
`applyLook` and written by `blend`. (`elevation`/`azimuth` are exempt and
*named*: they are consumed as a pair by `dirOf`.)

### Far less dust

`DUST_BASE` 2000 → **620**, and it is the header's own rule turned back on the
field: "the moment you can point at individual sprites it has failed." At 2000
you could — it was tuned as a texture for one look, then moods started
multiplying it past 1.4× and what came out was not thicker air, it was confetti.

The cut is at the **base**, not spread across the moods, because the per-mood
numbers were right *relative to each other* and re-tuning fourteen looks to fix
one number is how a table stops meaning anything.

The spread then widened, and the reasoning changed with it. `dustDensity` now
tracks **the light angle**, not how grim a mood is:

- a **high** sun lights motes from above and behind, where they contribute
  nothing and read as dirt on the lens — `NOON` is the thinnest in the file at 0.3
- a **low** sun rakes *through* the field and every mote lights up — dawn, dusk
  and `goldenhour` (1.6) carry the most

Five to one across the day, and a new look should be authored by asking where
the sun is rather than how bad things are.

### God rays

`volumetric.view.ts` has always had a stated blind spot: three's
`VolumetricLightingModel` skips any light without a `distance`, and a
`DirectionalLight` has none — so the sun and moon, the two brightest things in
this world, put nothing in the air. That is what `godrays.view.ts` covers, and
the two modules are complements: the note that rules `GodraysNode` out for the
lamps ("branches on isPointLight/isDirectionalLight only") is exactly what makes
it right for the one light that is not local.

It is **shadow-marched, not screen-space** — the shafts are cast by the geometry
really blocking the light, so they are there whether or not the sun is on
screen. The limit that follows: they exist only where the shadow map does, which
is `defaultLights`' ±45 m box. That is the same edge the shadows already stop
at, so nothing disagrees.

**Two bugs on the way in, both mine, both invisible to the gates:**

1. `raymarchSteps.value = uint(32)`. The node declares it as
   `uniform(uint(60))`, where the `uint()` gives the uniform its *type* and is
   not the shape of its value. Assigning a TSL node retyped it as `"node"` and
   the shader failed to compile — a console error and a silently missing effect,
   with nothing wrong in the picture.
2. **The node is colourless.** It outputs `vec3(illum)` with no reference to the
   light's colour or intensity anywhere in it. Added straight in, that means
   white shafts over a blue-black night — which reads as the picture being
   washed out, not as moonlight — and a 0.34-intensity moon throwing the same
   shafts as a 2.2 noon sun. The output is now multiplied by a tint this module
   owns: the luminary's own colour, scaled by the mood. Same coupling the mist's
   inscattering already uses.

**Measured**, back-to-back on one machine in one sitting, `goldenhour` at HIGH,
seven samples each way: **3.91 ms mean off, 4.20 on** — about 0.3 ms. The honest
reading is a *bound*, not a number: run-to-run spread was ~0.7 ms, wider than
the effect, with the ranges overlapping. So: under half a millisecond at half
resolution and 32 steps, on that GPU, and nothing can be said about any other.

They are on HIGH only. On that evidence they would probably survive in MEDIUM —
but MEDIUM is the tier already choosing between AO and MSAA, and "probably" is
not what the ladder's monotonicity rule is built on. One line, once somebody has
a second machine.

**The pass runs even when a mood wants none** (`NOON` at 0.2, `blackout` at
0.15), because the alternative is rebuilding the graph on a mood change. That is
ADR 0011 and ADR 0016's standing answer — put it in the graph and drive it to
zero — and it is the same trade the whole rest of this file makes.

---

## Postscript 3 — the presets, audited against everything the moods added

The mood system landed twelve new fields, three new passes and a new tier flag
over two days. This is the pass that checked the four presets still make sense
with all of it in, and it found three problems — two of them in what HIGH is
supposed to mean.

### What was already right

Worth stating, because it is most of the surface:

- **OFF returns early** from `applyPost` before the volumetric, god-ray and
  bloom adds. Its escape hatch is intact.
- **God rays are double-gated** — on `q.godRays` *and* on `q.shadowMap > 0`,
  because the pass marches a shadow map that a tier may not have built.
- **Grain composes correctly**: the tier is the ceiling, the mood a multiplier,
  so a preset with grain off stays clean however a mood scales it. Chromatic
  aberration stays tier-only on purpose — one escape hatch is an exception, two
  is the rule quietly gone.
- **Dust is tier × mood**, clamped to the allocation.
- **Exposure and the sky dials reach every tier**, including OFF: exposure rides
  the renderer's own tone map and the dials are on the background node, neither
  of which is part of the post chain.
- **Monotonicity holds** with both new numeric fields.

### 1. HIGH's shadow map was MEDIUM's

`defaultLights` builds 4096² and every tier from MEDIUM down cut it to 2048.
That cut rested on a stated fact — *"at 0.5 the moon barely draws an edge at
all"* — which was true when the key light was always the moon. The cycle made
it 0.14 to 2.2, and at noon it draws a hard edge on a flat cel backdrop, which
is the case 4096 was sized for.

2048 over the ±45 m box is ~4.4 cm/texel against a ~7 cm stair-stepping
threshold: not broken at noon, but sitting on about a third of its margin. HIGH
takes the full map back and halves the texel.

### 2. AO resolution was a constant, not a tier lever

`AO_RESOLUTION_SCALE = 0.5` applied to every tier, and this is the one that
matters most, because **the AO fade is derived from the buffer height**.
`aoTexelsAt` measures how many AO texels the search radius spans at a distance
and fades the term out below what an estimate needs — so the buffer size is
literally *how far ambient occlusion exists*. Every tier gave up at the same
few metres.

It is `Quality.aoScale` now, and HIGH runs 1.0: sharper contact shadows near,
and roughly twice the distance before AO lets go. On a plaza whose whole read is
bodies standing on ground, that is the difference between the near ones being
planted and all of them being planted. `quality.test.ts` pins that MEDIUM still
carries the value the fade's numbers were measured at.

### 3. OFF was the one preset whose *air* was not the mood's

`FOG_NEAR`/`FOG_FAR` were build-time constants, 25 → 150 m. Only OFF draws that
band — everything else replaces it with the mist — so `NOON` asking to see the
car park and `blackout` asking for seventy metres of nothing both got 150.

**A preset changes how well the world is drawn. It must never change what the
world is**, and that was the one place it did. The band is derived from
`mistAerial` now (`fogFarFor`, in `mood.view.ts` where the field lives and a
test can reach it), through the same curve the mist uses: `1 - exp(-(d·aerial)²)`
passes ~0.63 at `d = 1/aerial`. `FOG_FAR_K` is chosen so the shipped night lands
on exactly 150; noon opens to ~560, `blackout` closes to ~86.

### A note on what HIGH's headline lever actually does

`pixelRatio: 2` is applied as `min(devicePixelRatio, 2)`, so on an ordinary 1×
desktop monitor it is **inert** — HIGH and MEDIUM render at the same resolution
there. That is correct behaviour, and it is also why the two fixes above matter:
on the most common display, the shadow map and the AO buffer are now most of
what HIGH actually buys, where before it was DoF (which only engages on aim) and
50% more of a sparse mote field.

### ⚠ Not measured

The cost of both upgrades is **unknown**. Chrome's GPU adapter dropped
mid-session and came back without `timestamp-query`, so the perf readout lost
its GPU timing for the rest of the sitting. All four presets were confirmed to
render correctly at noon (OFF 1.18 / LOW 3.34 / MEDIUM 3.47 / HIGH 3.15 ms —
taken *before* these two changes), but nothing here has a number after them.

That matters more than usual because both are the expensive kind: 4× the shadow
fill on a pass that re-renders the whole instanced set, and 4× the AO fill. They
are on the tier whose job is to spend, and the ladder's monotonicity is
unaffected either way — but **`HIGH` should be re-measured before it is
trusted**, and PLAN carries that.

---

## Postscript 4 — Resolution as a row

The preset ladder couples resolution to quality: `pixelRatio` runs 1 / 1 / 1.5 / 2
and `renderScale` 0.7 / 0.85 / 1 / 1. On a 2× laptop panel that makes HIGH a
5.2-megapixel buffer for a 1440×900 window, and the only way down is to give up
the whole effect stack with it.

**Resolution is orthogonal to every preset**, exactly the way `Bodies` and
`Frame Rate` already are, and for the same stated reason: a Retina laptop may
want the full filmic stack at a quarter of the pixels, and a 1× desktop may want
the opposite. Neither can move alone as a tier field. So it is a row.

### It drives the pixel ratio, not `renderScale`

`renderScale` shrinks the **scene pass** only. Everything after `renderOutput` —
grade, selective saturation, local contrast, depth of field, vignette, grain —
and the UI composite all run at the **full drawing buffer** whatever the scene
pass did. So on a 2× panel `renderScale` leaves most of the post chain paying
full price, and the pixel ratio is the only lever that moves all of it.

`bufferScale(tierPixelRatio, devicePixelRatio, resolution)` caps the tier by the
device *first* (asking a 1× panel for 2 buys nothing but memory) and applies the
row's fraction *after*, so a percentage means the same thing on every display.
Floored at 0.25 against a bad `?res=`.

The cost, worth naming: **the UI softens with the world**, because they share
the buffer. Every game's resolution slider does this.

It is applied **live** — `setPixelRatio` resizes the buffer and the passes
follow, and the AO fade re-derives itself from `getDrawingBufferSize` every
frame. No graph is rebuilt, nothing recompiled. Unlike the Graphics row, this
one is free to sweep while watching the frame, which makes it the first thing to
reach for on a machine that cannot hold its preset.

### The default is 100%, and has to be

Every tier documents its own resolution intent — MEDIUM is described as "native
resolution", HIGH caps the ratio at 2. A default below 100% would make all of
those statements false and mean the shipped look is not the one anybody tuned.
The row exists to be *reached for*, not arrived at. `quality.test.ts` pins it.

**What to reach for on a 2× panel:** MEDIUM already caps at 1.5 rather than 2,
so it is ~44% fewer pixels than HIGH before this row is touched. From there,
**MEDIUM + 75%** lands at an effective 1.125× — just above native — and is the
sweet spot for a MacBook Air. **HIGH + 50%** keeps the entire effect stack at
exactly native pixels.

### ⚠ The HIGH re-measure is still owed, and this sitting could not do it

Chrome's GPU adapter crashed mid-session and a new tab recovered it — on a
**degraded** adapter. The proof is the OFF tier, which has no post chain, no
shadows, no AO and no dust, and which nothing in these changes touches: it read
**1.18 ms before the crash and 9.83 ms after**, with MEDIUM going 3.47 → ~25 ms
over the same interval. Every number taken after that point is void, including
against each other.

So the shadow-map and AO upgrades on HIGH remain unmeasured, and PLAN keeps the
item. The lesson is now in the project's live-reading notes: **anchor any A/B
with an OFF-tier reading at both ends** — if OFF is not ~1 ms on this machine,
the adapter has degraded and the sitting is over.

---

## Postscript 5 — two moods retuned, the settings page reorganised, and HIGH finally measured

### `bloodmoon` was harsh because nothing in it was cool

The obvious reading of "too intense" is "too saturated", and that was part of it
(1.15 clipped, and everything that clips lands on the same flat colour). But the
structural cause was different: a red key under a red dome **derives a red
fill**, so every surface was red on its lit side and red on its shade side. One
hue at one temperature, with no tonal opposition anywhere — which is what harsh
actually is.

That could not be fixed by any existing field, so `Look` gained **`fillTint` /
`fillMix`**: the shade side's own colour, when the dome's is the wrong answer
for it. The hemisphere fill is normally derived from the dome (`resolveSky`'s
rule) and that is right almost always — this is the opt-in for the case where it
is not. It matters more here than it would elsewhere because the cel material
bands only the *key's* term, so the hemisphere colour **is** the shade side, in
full, on every surface.

`bloodmoon` now leans its shade 45% toward a blue-violet. Alongside that:
saturation 1.15 → 0.95, the grade's crush eased (−0.02/−0.06/−0.06 was a chasm
that pushed the darks monochrome), `mistGlow` 0.7 → 0.32 (the blown ground
band), local contrast and grain down, fill up. The identity is intact; the
shouting is gone.

### `neon` was one hue at one value

Neon is not a colour, it is **saturated light against dark** — a tube reads as
neon because of the night around it. The first pass painted the dome, the air
and the ground the same magenta as the light, which is a filter over the lens
rather than a place.

Three changes, in order of how much they mattered:

1. **The dome and ground went much darker** (`zenith` 0x120836 → 0x07031a), so
   the magenta reads as glow rather than paint.
2. **A cyan shade side** (`fillTint` 0x2fd8ff at 0.75). Magenta-versus-cyan is
   the pairing the whole look rests on, and until now the only cyan in the mood
   was the mote tint — a few hundred specks trying to carry a colour scheme
   alone. Every surface is now magenta where the light lands and cyan where it
   does not.
3. **Much thinner air** (mist 0.0055 → 0.0032, glow 0.6 → 0.3) so the plaza is
   dark with pools of colour in it, and the horde silhouettes survive.

Plus saturation 1.35 → 1.08, and a grade whose shadows fall toward cyan-teal so
the grade and the light agree about which direction "cool" is.

### The settings page had no hierarchy

`Environment.settings` is one flat `SettingSpec[]` and the framework has no idea
what any of it means (ADR 0016) — which is right, and left the Graphics page as
a single block labelled "Presets" holding six rows answering two unrelated
questions. It is split on the **key namespace**, which already carried the
distinction: `gfx.*` is what the machine does, `mood.*` is what the world is.
Derived from the keys rather than from a list of labels, so a new `gfx.*` row
lands under **Display** without anybody teaching the schema about it, and
anything matching no known root still gets drawn in a trailing group — a row
that vanished for being unrecognised would be a setting that exists, persists
and cannot be reached.

**The restore row moved to the foot of every page it restores.** Its own group
always made it safe from being pressed while scanning, but not being interleaved
is not the same as leading, and a destructive action as the first thing on a
page inverts the page's hierarchy — the reader meets "undo everything" before
they have met anything to undo.

### A choice row was painted as buttons and behaved like a spinner

`activate` ran `adjust(+1)` wherever in the row you clicked, so getting from
`Golden` to `Neon` meant clicking `Neon` four times and watching the value land
on three other moods first. The strip was *painted* as segments and *hit-tested*
as one row.

`choiceCell` / `choiceCellAt` now live beside `sliderTrack` in the layout module
for the reason that one is shared — "two spellings put the grab a few pixels off
the ink" — and `setChoiceAt` is the exact counterpart of `setSliderAt`. Pointer
only: `confirm` still steps by one, because a gamepad has no pointer and
stepping is the only thing a button can mean there. The label half is
deliberately dead rather than falling back to "advance by one".

### HIGH, measured at last

Noon, `deadlight`, one sitting, **bracketed by an OFF-tier reading at both ends**
(0.59–2.10 ms — healthy, and matching the pre-crash 1.18):

| tier | mean | range |
|---|---|---|
| OFF | ~1.0 ms | 0.59 – 2.10 |
| MEDIUM | **3.11 ms** | 2.75 – 3.41 |
| HIGH | **4.11 ms** | 3.67 – 4.65 |

**About 1.0 ms, and the ranges do not overlap** — a clean separation, unlike the
god-ray A/B whose effect was smaller than its spread. That millisecond buys the
4096 shadow map, full-resolution AO, god rays, depth of field, always-on
aberration and 1.5× dust.

Two HIGH samples read 45.6 and 34.3 ms and were **discarded as transient
spikes**. The closing anchor is what licenses that call: a degraded adapter
would have taken OFF with it, and OFF came back at 1 ms. That distinction —
spike versus degradation — is the entire reason the anchor rule exists, and this
is the first sitting it has paid for itself.

---

## Postscript 6 — the god rays become rays

Shipped, the effect read as **haze**: the frame got brighter near the light and
there was nothing in it you could point at and call a beam. Two things were
missing, and neither was a tuning value.

### 1. Nothing separated shaft from not-shaft

`GodraysNode` accumulates smoothly along the ray, so its raw output is a
gradient — a lot of dim light everywhere the sun is not fully blocked, a little
more where it is not blocked at all. This module multiplied that by a flat tint
and added it, which preserves the gradient exactly. More gain made a brighter
haze; less made a dimmer one. There was no setting that made it a beam.

**`GODRAY_SHAPE`** raises the normalised accumulation to a power before
tinting, and the two halves of the signal behave differently under it: the
ambient half sits low in the range and is crushed toward nothing, while the
peaks sit at the top and barely move. What survives is the *difference* between
air the light reaches and air it does not — which is the definition of a shaft.

`GODRAY_GAIN` went 0.16 → 0.3 in the same breath, and the mood amounts came up
with it. That is one decision, not three: the curve throws away most of the
effect's energy, so the peaks have to rise or the whole thing simply dims. Same
total light in the frame, spent on beams instead of on fog.

### 2. The march has no idea where the light is on screen

Crepuscular rays are strongest looking toward the light and fall away around
it, and that gradient is most of what makes a photograph of them read as one.
The pass lit every pixel equally.

The fix needs a fact the shader cannot have, so the CPU supplies it:
`aimGodRays` projects the luminary each frame and hands over its screen UV.
Two details that would each have been a silent bug:

- **`project` inverts behind the camera** rather than degrading — it mirrors
  the light to the opposite corner and drags the bright half of the effect
  there. So the facing term is computed *independently*, from the camera's
  forward vector against the light's direction, and gates the whole bias.
- **NDC is y-up, UV is y-down.** Getting that backwards mirrors the lean into
  the wrong half of the screen, which reads as the effect being broken rather
  than as a flipped axis.

It is a **bias, not a mask** (`GODRAY_RADIAL_FLOOR`). A hard radial cut would
throw away the property that makes shadow-marching worth doing at all — that
the warehouse throws bars across the plaza whether or not you are looking at
the sun. The floor keeps that; the peak puts the drama where the eye already
is.

### Verified by A/B, not by assertion

Same frame (`deadlight` at nightfall, HIGH), old composition against new: the
old lifted the entire lower frame uniformly and washed the horde; the new
concentrates the violet toward the moon on the left and leaves the right side
of the plaza clean and dark. Energy moved from *everywhere* to *toward the
light*, which is the whole change.

Checked at the two highest-energy stops (`DUSK` at 1.6, `DAWN` at 1.5) for
clipping — neither blows.

### What is still not reachable

Distinct **bars** need geometry with gaps in it between the camera and the
light, and the boot camera looks at a solid warehouse wall across a flat plaza.
The effect is correct and will cut bars where the world offers them; this world
mostly does not offer them from that one viewpoint. Judging that properly wants
a free camera, which is a separate thing to want.
