# 0054 — A mood is a table the clock reads

**Status:** accepted · 2026-08-25

## Context

The world had one look: a hand-tuned NIGHT, written as literals where the sky
was built. That was right while there was one. It stopped being right the moment
we wanted a day/night cycle and a set of moods different enough that the game
reads as a different game in each.

The reason is not that literals are ugly. **Half of the look was never in the
palette.** A `SkyPalette` covers the dome, the sun direction and the clouds. It
does not cover the light intensities, the mist band, the resting grade, the
raymarch strength or the mote tints — those were private constants in five other
modules. A second look written the same way would have had to reach into all of
them; a sixth would have done it again.

## Decision

**The look is a struct, a mood is a table of them, and the clock reads it.**

- A **`Look`** is every number the world's appearance is made of at one instant
  — plain numbers and sRGB hex, no `three`, so the whole table is checkable in
  node (`site/test/mood.test.ts`).
- A **`Mood`** is a list of Looks pinned around a 0…1 clock, plus a `period`.
- **Nine stops IS the day/night cycle. One stop is a still.** Same mechanism,
  same code path; `period: 0` simply never consults the clock.

All of it is `content/world/mood.view.ts`, in the safe zone. The half that needs
THREE — writing those numbers onto uniforms and lights — is `applyLook` in
`environment.view.ts`, the only place holding every handle. Same split as
`reactTo`/`driveUniforms` one folder over.

**No framework file was touched for the look, and the CONTENT stamp did not
move** — it is render-domain, which is `npm run check`'s verdict rather than a
claim.

### The phase is `world.tick`

Not `Date.now`, not a render clock. The tick is the one number every client
already agrees on, so every client's sky agrees for free with nothing new on the
wire — S4 satisfied by construction. It also means the sky slows with the world
on a hitching machine, and a replay replays its own weather. `sky.ts` has
anticipated exactly this in a comment since it was written.

`DAY_START_PHASE` puts the shipped night under frame one, so a fresh world opens
on the frame it always did. `SHIPPED_NIGHT` is that row, pinned field by field
against the modules its numbers came from — a retune over there that forgets it
fails rather than drifting.

### One luminary, three discs

The sky has ONE direction uniform and the framework's `setSunDir` couples the
dome disc and the shadow-casting light to it. That coupling is kept. All three
discs read the same `sunDir` and the same `sunColor` and differ only in SIZE —
`sunNode`'s one build-time argument, and so the only thing a uniform cannot
change. `sky.view.ts` composes them at 1.6° / 2.6° / 6.0°, each with its own
weight, and the mood crossfades.

So sunset is a crossfade in place, nothing keeps two palettes agreeing, and the
shadow direction is continuous all the way round the clock: azimuth sweeps 360°
per turn while elevation bobs twice. It is not astronomy. It is a key light that
never jumps, which is worth more.

### Nothing rebuilds

ADR 0016's rule holds unchanged and is why a mood may change per frame at no
cost: **the day and the night are both in the graph, always, and uniforms pick
between them.** A sky that recompiled at dawn would stall the frame every ten
minutes. The cost is a few ALU in a shader that runs once per background pixel.

Three things had to become live for that, all content: `MistEnv.fogColor` is now
`sky.uniforms.horizon` *itself* rather than a build-time copy (a dawn over navy
fog was the one genuine bug in the way); `PostRest` grew `vignette`,
`saturation` and `localContrast` so a mood moves the floor while the reaction
stays shared; and the dust tints became uniforms.

### `variant` — a mood derived from another

"The day, but ashen" as nine hand-authored stops is a second table to keep in
step forever; retune dawn and ashfall's dawn silently stops being dawn.
`variant` maps a **function** over a mood's stops at module load and returns an
ordinary `Mood`. A function rather than a flat override set because that is what
lets it say the useful things — "drag every colour 70% toward ash", "halve the
key, whatever the key was". `ashfall` is the day put through that filter, so an
ash-choked *dawn* exists.

### A mood is never cut to

Every field is a physical claim about the world, and a world does not change
those between two frames. Each `Mood` carries its own `fade`, and the
environment snapshots **what is on screen** — not the outgoing table — so a mood
changed mid-fade keeps its place.

### What a Look reaches

The system is only worth having if it covers the whole environment, so it does:
the dome and clouds; the luminary's elevation, azimuth, colour, key and fill;
which disc is drawn and how bright the stars are; the mist band, its bank noise
and its sunward glow; the volumetric shafts and the god rays; the mote tints and
population; and the grade — saturation, vignette, local contrast, a grain
multiplier, exposure, and the ASC-CDL split tone.

Two of those earn a note:

- **The split tone** was three baked `vec3`s, which made it the one part of the
  look no mood could reach — every palette came out through the *night's*
  cold-shadow grade. It is the one place a mood can invert the house style, and
  `neon` and `bloodmoon` both do.
- **`fillTint`/`fillMix`** is the shade side's own colour, for the case where
  the dome's is the wrong answer. A red key under a red dome derives a red fill,
  so every surface is red lit AND red shaded — one hue, no tonal opposition,
  which is what "harsh" actually was. It matters more here than elsewhere
  because the cel material bands only the key's term, so the hemisphere colour
  IS the shade side, on every surface.

`windSpeed` became the world's one wind — clouds, mist banks, volumetric churn
and dust all read it. The content readers integrate it (`windPhase`) rather than
multiplying into `time`, because the obvious spelling makes a wind change
*teleport* the pattern instead of speeding it up.

## Two positions that changed

**Partial looks.** This ADR first said every stop must state every field, and
that "inherits unless overridden turns a mood into a diff nobody can read".
Half of that stands: a partial blended against another partial has no honest
answer, and `blend`/`lookInto` still never see anything but complete Looks. The
other half inverted with the field count. What makes `ashfall` *ashfall* is
about eight numbers, and burying those among twenty-odd every mood shares hides
the mood. `look(partial)` spreads over a `BASE` **at module load**, so nothing
downstream sees a partial — and `BASE` is the shipped night, which makes every
literal a legible diff against a real look rather than against zero.

**The restore row.** It used to lead every settings page, defended by "a reset
nobody can find is not much of a reset". Its own group is what made it safe from
being pressed while scanning; leading is a separate thing, and a destructive
action first inverts a page's hierarchy — the reader meets "undo everything"
before anything to undo. It sits at the foot now.

## Consequences

- **Adding a vibe is a `Look` literal and a line in `MOOD_IDS`.** There is no
  branch on a mood name anywhere, which is the property that has to survive.
- **The settings page has a hierarchy**: Display / World / Restore, grouped by
  the KEY NAMESPACE (`gfx.*` vs `mood.*`), so a new `gfx.*` row lands under
  Display without the schema being taught about it, and an unrecognised row is
  still drawn rather than silently lost.
- **`?mood=` and `?tod=` are the authoring loop.** `?tod=` is a raw phase rather
  than a named hour because the frames worth judging are the ones *between*
  stops. Deliberately not persisted — a tool, not a preference.
- **`MIN_ELEVATION` is geometry, not taste.** `defaultLights` builds a ±45 m
  shadow box centred on the origin; a key nearer the horizon throws shadows
  longer than it can hold. `blend` lifts rather than clips, so it holds between
  stops as well as on them.
- **`VIG_MAX` became a real ceiling.** It had headroom against a resting 0.34;
  `blackout` rests at 0.52, so a bad wound in a pressing wave now genuinely
  clamps. Intended, and why a test refuses a mood resting above it.
- **Noon is deliberately overcast.** The one stop that could undo the game is a
  picnic sky over a plaza full of zombies — funny once, and the horror does not
  come back at dusk after that. Bright and bleak survives being lit.
- **Waves do not pick the mood yet**, and the plumbing is done: the Director
  publishes `wave`, `environment.view.ts` already reads that entity, and the
  transition envelope exists. What is left is the design question — which waves
  get which mood, and whether a wave outranks the player's row.

## Four traps, still load-bearing

Each cost real time and each is a hazard the next person can walk into.

1. **An over-long instanced draw kills the whole frame.** `dustDensity`
   multiplies the tier's mote count; `instanceCount` is a promise about buffers
   sized once. WebGPU rejects the draw and invalidates the command buffer, so
   every frame dies — a black window at 100 fps with nothing pointing at dust.
   `dustAlloc` is sized for `DUST_MOOD_MAX`, `resize` clamps, and a test refuses
   a mood that authors past the ceiling.
2. **`GodraysNode` is colourless.** It emits `vec3(illum)` with no reference to
   the light at all, so shafts come out white over a blue-black night and a 0.34
   moon throws the same rays as a 2.2 sun. The output is multiplied by a tint
   this side owns. It also accumulates smoothly, so a flat multiply reads as
   haze — `GODRAY_SHAPE` is what makes it beams.
3. **`uniform(uint(n))`'s `uint` is the TYPE, not the value.** Assigning a TSL
   node into `.value` retypes the uniform as `"node"` and the shader fails to
   compile — a console error and a silently missing effect, with nothing wrong
   in the picture.
4. **Avatars did not cast shadows.** `castShadow` defaults to false and
   `avatar.ts` never set it, so with the shipped default NO CHARACTER cast one,
   while the prim pools did. It surfaced as a *weapon* bug: a held gun is a prim
   riding a pawn, so its shadow was the only mark near a person casting none,
   which reads as the gun's shadow being misplaced. Fixed in the hero path only
   — the crowd tier skins through a `positionNode` override the depth pass may
   ignore, and that reason does not transfer to three's own skinning.

## What this cannot tell you

Whether any of it looks good. Six palettes and nine stops are a real-hardware
question (C3). The tests pin that the table is self-consistent, that the shipped
night survived, that every field reaches a uniform, and that the clock never
hands the world a frame nobody authored. They cannot pin a colour.

STATUS carries the measurements and what is still owed to eyes.
