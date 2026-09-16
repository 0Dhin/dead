# STATUS — where we are right now

**2026-09-16 — Approved School smooth release:** the normal entry keeps the
main menu. Play uses School with a 12-zombie ceiling, Low graphics by default,
cached static draws, no real-time shadows and no atmospheric effects. Phones
automatically use smaller textures and opening-view preparation. Desktop keeps
full textures. Later shadow/contact and combat/scooter experiments are excluded.
The user reported near-60 scenery FPS; nearby combat can still reach about
40 FPS. See [release details](docs/decisions/school-smooth-release.md).

**2026-09-15 — School is the default map:** the existing title and both solo
modes now open School in daylight. The former landscape is available through
`?map=arena`; School skips its terrain, grass and water setup. Weapons and the
jetpack are distributed around School, floating 30 cm above their original
placements and rotating until picked up. The scooter stays beside the entry.
The title avatar faces the camera with a relaxed idle.

School geometry downloads are losslessly compressed (about 48 MB saved).
Full-scene graphics preparation now happens before the title appears, trading
longer loading for less deferred shader work. The observed Low-preset run
took about 97 seconds to prepare; automated camera-look verification was
unavailable, so stutter-free movement is not claimed. The existing shared
startup preparation and graphics settings machinery from ADR 0128 is retained.
See [School default map](docs/decisions/school-default-map.md) and
[School compression results](docs/decisions/school-fast-load.md) for validation
and remaining limits. Radko approved pushing this School build on 2026-09-15.

*(This file answers ONE question: what is true of the tree today. It is
**replaced, never appended**. The narrative is `git log -- STATUS.md`, the
reasoning is [docs/decisions/](docs/decisions/), the map is
[docs/architecture.md](docs/architecture.md), and what is LEFT is
[PLAN.md](PLAN.md).*

*It was cut back once at 1,400 lines and had grown to 6,809 by 2026-09-01 —
106 dated entries — and by then it was contradicting itself in ways an agent
would act on. A status file you have to date-check is not a status file. Cut
it again the moment it starts reading like a changelog.)*

---
**2026-09-09, branch `dhin`** — **a biome owns its water, and the air stops
thickening** ([ADR 0127](docs/decisions/0127-a-biome-owns-its-water-and-the-air-stops-thickening.md)),
on top of **a governor may only read what it can shed**
([ADR 0126](docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md)),
**a frame is never one bad pixel from black**
([ADR 0125](docs/decisions/0125-a-frame-is-never-one-bad-pixel-from-black.md)),
**a pipeline is compiled before anyone is
playing** ([ADR 0124](docs/decisions/0124-a-pipeline-is-compiled-before-anyone-is-playing.md))
and **the fog has a top, not a lid**
([ADR 0123](docs/decisions/0123-the-fog-has-a-top-not-a-lid.md)), on top of
the menu taking the frame ([ADR 0122](docs/decisions/0122-the-glass-gets-a-material-and-the-menu-takes-the-frame.md)
and its addendum), the water's second pass and the rocks ([ADR 0121](docs/decisions/0121-the-water-mirrors-the-sky-and-the-shore-is-a-gradient.md),
[ADR 0120](docs/decisions/0120-a-rock-is-stood-on-where-it-is-seen.md)), the
front door ([ADR 0119](docs/decisions/0119-the-game-opens-on-the-world-and-play-seeds-it.md))
and the device tiers ([0116](docs/decisions/0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md),
[0117](docs/decisions/0117-resolution-is-a-governor-and-it-only-ever-repairs.md)).
All three gates green. The water/biome, fog and UI passes moved no stamp and
no golden (view code) — the palette is `palette.view.ts` precisely so a colour
is not sim state. The CPU pass DID move the stamp, and only by a comment: the
stamp is a sha256 over the raw bytes of the sim-domain closure, and
`content/modes/kit.ts` gained a note about the `?horde=` trapdoor, so the
string changed while the behaviour did not. The water/rock work before them
moved it four times for real, and re-baselined the probe twice.

**2026-09-12 — the scenery batches stopped reserving 667 MB they never used**
([ADR 0126](docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md),
the addendum). ADR 0126's `START_VERTS` was sized for the THREE batches a
per-MATERIAL design made and never re-derived for the 177 the per-CELL design
makes, so all 178 reserved 98,304 vertices each — 667.5 MB of arena against
44.8 MB used, 532 MB of it visible under `BatchedMesh.geometry` in a heap
snapshot. A batch is sized from the geometry that opens it now: **boot heap
835 → 223 MB**, arena 14.9× → 1.4×, with the batch count, the folded
placements and every draw number unchanged. Render domain: no stamp, no
golden.

**The report it was found under is now ANSWERED: it is the water's planar
reflection.** Bisected on the reporting machine with the flags below —
`?water=off` removed the hitch, and `?reflect=off` removed it too, which
localises it past "water" to the PASS and clears the surface shading. That
pass is the scene rendered a second time from a virtual camera under the
plane: the ground and every grown tree (`REFLECT_LAYER`), its own render list,
its own draws, into a quarter-buffer half-float target — and it is worn only on
the top tier, where `Quality.waterReflect` asks for the planar graph. It runs
on the frames a water sheet is in the frustum, which is why turning toward a
pool starts it and standing still never does.

**Fixed by retreat, 2026-09-12: `Quality.waterReflect` is false at HIGH**, so
no shipped tier renders the scene twice. The mirror is the price, and it is the
right price while the top tier is otherwise shipping a feature that stalls the
frame. The planar graph is still built and still pinned by
`site/test/water-tiers.test.ts` — `?reflect=on` wears it — because a pass
nobody can switch on is a pass nobody will fix.

**What is still open is the SHAPE, not the cause.** An extra pass should read
as steady cost; this reads as a periodic stall. Two candidates were opened and
closed in three's `ReflectorNode` — the target Map is strong rather than weak
but `view.camera` is built once, so there is one entry and no leak; and
`_updateResolution` calls `setSize` every frame but `RenderTarget.setSize`
early-outs on unchanged dimensions, so it only bites when the drawing buffer
moves (the resolution governor's step, PLAN 2.10). Neither is it. The pipeline
reading is ruled out by the hitch log itself: one event of eleven moved
`pipelines`, ten moved nothing.

**The history, kept because it cost four wrong answers.** "A giant lag spike, constantly, while turning and moving; standing
still is fine" was diagnosed as garbage collection on a 2 GB heap — eleven of
twelve hitch events moved no counter and neither governor was engaged. The
fix halved the heap (2150 → 1024 MB) and **the hitches were unchanged**, which
retires the GC reading: heap size is not the cause. A DevTools trace of a
stalled frame puts 52.5 % of its self-time in `copyExternalImageToTexture`
reached from `Bindings._update → Textures.updateTexture` in the transparent
pass — an existing texture uploaded AGAIN, which moves no counter three keeps.
`?texlog` (below) was built to name it and has still never been run on the
reporting machine — the answer came from REMOVING things instead, which is the
cheaper instrument and the one that worked. Four causes were guessed and
discarded before that; two shipped as changes that did not help. The lesson is
the flags, not the log: a bisect needs no instrument to read, and `?water=off`
answered in one run what four traces had not.

## The water is a biome's, not a shader's

**The report was "our water has sort of a colour scheme for a beach".** It
did, and the frames said so at once: from the air at noon the mere was a
Caribbean atoll in an English meadow. Four causes, and only the first is the
one that was reported ([docs/water.md §8](docs/water.md) has the table).

**The palette was a lagoon's and it was welded shut.** `ABSORB` 0.95/m still
shows a two-metre shelf's floor, so the bright turquoise survived out to the
drop and painted the ring; the deep was an OCEAN blue, a colour that comes
from tens of metres of pure water a 3.4 m pond never accumulates. And every
colour the ground and the water are was a module constant in the shader that
draws it. `content/world/palette.view.ts` is that as data now — a `ground`
block and a `water` block, in `mood.view.ts`'s shape, with the rule that a
field belongs there if a different biome would answer it differently. **The
absorption is the identity and the hex is the residue.**

**This world's water is eutrophic**: 1.9/m, a dull olive shelf over a
near-black green deep, the depth ramp taking saturation and value AWAY rather
than adding them, and the picture carried by the mirror (`reflectMax` 0.6,
`reflectTint` 0.3). Plus an algal scum on the shallows, weed beds drawn as the
BED going dark, wind lanes along the wind, and a dirty wrack line where surf
used to be.

**A mood can reach it now.** The body was multiplied by a SCALAR, which is why
a lake under a blood moon stayed grey-cyan while every other surface went red;
it takes `keyColor`/`shadeTint` off the `LookUniforms` it already had, and
`Look.waterTint`/`waterMix` for the four looks that are not a time of day.

**The pools sat in 5–9× the plaza's fog and none of this was visible.**
`MIST_FLOOR` is the plaza and σ grew below it without bound; the pools are the
lowest ground in the world by construction. Measured at noon from the mere's
own bank: **95 % fog at twenty metres of water, against 4 % on the plaza.**
`poolSpill` refuses to raise them (+0.80 m for the mere, **0.00** for the tarn
and the shallows), so the curve gives: `MIST_THICKEST` = 2 stops the layer
thickening below the floor. Twenty metres of water is 28 % fog now, the far
bank of the mere is still gone, and the horde's cloak is measured rather than
assumed — 100 % at 92 m at every hour, 94–100 % at 60 m, and the one number
that moves is a body's FEET at 40 m at noon, 97 % → 73 %.

**Two artifacts, both verified live.** Under `ashfall` every pool wore a
hexagonal lattice of identical rings — the rain rings fired on `Look.fall`
(the only mood that had ever fallen was ash) and TSL's `hash()` opens with
`seed.toUint()`, which WGSL does not define usefully for the negative cell ids
every pool in this world has. `Look.fall` is split into `fall`, `fallSize` and
`wet`; the ids are biased positive; and a **`downpour`** mood exists so the
rings have a look that fires them. And at a low sun the key's shadow box drew
a hard parallelogram across the mere: the water fades its own tap out in the
shadow map's own space now. **It is still on the LAND** — the ground takes its
shadow through `MeshToonNodeMaterial`, where three's own `frustumTest` is a
hard step nothing content-side can reach. A cascade is the fix; it is in PLAN.

**Seen after (HIGH, nvidia/ampere):** the mere from the air and from its east
bank at noon, at dusk, under `bloodmoon` and `ashfall`, and the new `downpour`
from the reed bed, plus `neon` and `blackout` — the last two were on the owed
list from ADR 0121 and neither turns out to be a water problem (`blackout`'s
mere is a near-black plate with a faint sheen, which is that mood's whole
point; `neon`'s is the black mirror `waterTint` was added to get, under an AIR
that swamps the frame — the mood's to answer). Stills only. **Nothing has been
seen MOVING** — the wind lanes, the scum drifting, the rain in motion, the
pads bobbing. No milliseconds were taken.

## The frame is CPU-bound, and it was not the zombies

**The report was "even with the graphics on low we get a low fps, and it is
worse around zombies."** True, and no preset was ever going to help: measured
at LOW on `desktop/3 — nvidia/ampere` with the cap off, **the GPU never passes
4 ms of a 26 ms frame**, and every lever a preset owns buys GPU time.

| world (LOW, spawn) | frame | sim | rig | avatars | render submit | GPU |
|---|---|---|---|---|---|---|
| `horde=0` | 9.9 ms (96 fps) | 0.6 | 0.2 | — | **8.0** | 2.3 |
| `horde=100` | 17–20 ms (45–56) | 3.3–6.6 | 1.4–2.2 | 0.8–1.5 | **9.7–10.7** | 2.4–4.0 |
| `horde=400` | 26 ms (39) | 7.5 | 4.8 | prims | **9.6** | 3.9 |

**The world with no zombies in it already cost 9.9 ms, 8 of them in the
submit.** [ADR 0126](docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md)
is the record; three things came out of it, and they were one loop:

- **The scenery was 821 render objects.** 682 of them fold into three
  `BatchedMesh`es with `perObjectFrustumCulled`, which keeps the per-placement
  culling instancing lost (three drives it from `onBeforeShadow` too). Hiding
  the scenery — the bound on the prize — was worth 3.1–4.2 ms of submit.
  The scene graph goes **4,211 nodes → 1,493** with it. The 139 tree-leaf
  meshes stay loose: their material's `positionNode` reads `positionLocal`,
  which batching redefines. **It ships OFF, behind `?batch=on`** — see "The
  rocks" below.
- **The load governor was reading a cost it cannot shed.** At a 60 Hz sim
  `ticks >= 2` is very nearly "the frame rate is under 60", so a machine held
  under 60 by its *renderer* shed pose quality for ever: level 2 for 287
  consecutive frames while the sheddable work ran at 5.8 ms of its 15 ms
  allowance.
- **…and the shed then made the far field dearer.** The far band's glide was
  gated on `loadShed === 0`, so it switched on exactly when the machine was
  behind: 359 calls a frame for 2.79 ms at `horde=400`, against `pose`'s 35
  and 2.03. The rule now is that the shed stretches how often a far body is
  POSED, never how often it MOVES. Measured after, driving `rig.frame` at 400:
  **glide is 27% of the rig where it was 79%**, and the shed's ladder now runs
  the right way (rig 9.04 → 8.11 → 5.55 ms at shed 0 → 1 → 2). Ratios, not
  milliseconds — the machine drifted ~2× between the two sittings, which the
  sim's own tick shows (4.31 ms/tick for the same 400 in the morning, 7.9–10.2
  in the afternoon).

Same-sitting A/Bs at `horde=400` before the work: far-glide off took 38.6 →
42.9 fps; that plus the scenery hidden took it to **57.6 fps (16.9 ms)**.

**What is NOT verified, and it is the important part.** Nobody has looked at
any of this on a real screen: not the batched wood, not the far field's motion
at a quarter of the glide it had. The live before/after fps was not re-taken
either — the browser window could not be brought forward from the CLI at the
end of the sitting, and a number from a hidden tab is not a number
(`docs/performance.md` §3). The counts, the tests and the three gates are what
stands behind this today.

## A swept `?horde=` no longer sticks

**"We don't see the zombies in sandbox."** Twice, and the second time from my
own measurement sweeps. `?horde=` was written through to the remembered count
so a link and the Settings → Gameplay row could not disagree — and that row
went with ADR 0119, which turned the agreement into a one-way trapdoor: `0` is
a legal, blessed value ("an empty map is how you look at the landscape"), and
one `?horde=0` made every later bare URL an empty world, in survival too, where
the number is the Director's ceiling. Nothing in the game could undo it.

A swept `?horde=` now belongs to its tab, the rule `?solver=` already follows.
The key is still READ, so the day the count returns to the title's Play list
(PLAN §2.5) its row persists as it always would have — and a remembered `0`
warns at boot, because an empty world has to be able to explain itself.
`site/test/modes.test.ts` reads the boot's source and pins the door shut.

## The rocks — reproduced, and fixed

**"With `?batch=on` the rocks flip to different types constantly, and parts of
trees do too."** The first cut of the scenery batching was the cause, and the
fix was to remove the mechanism rather than patch it
([ADR 0126](docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md)).

Every CPU-side check was clean. **The fault was WHEN the mapping reached the
GPU:** three builds the compacted draw list in `onBeforeRender`, but the
instance→matrix mapping rides `_indirectTexture`, whose upload is gated by
`NodeMaterialObserver` — which judges "changed" from the world matrix, the
material and the geometry, and a batch whose indirect texture changed looks
unchanged by all three. Draw list from this frame, mapping from an older one,
every instance wearing a neighbour's transform. A stable cull set hid it
entirely; walking is what showed it.

**The mapping only exists because the list is compacted**, so per-instance
culling is off and the culling moved up to a **48 m map cell**: one batch per
(material, cell), culled whole on its own bounds. Swept over the shipped
scatter, every cell size beats the loose scene on both passes — a cell can
never drag the far side of the map into the ±45 m shadow box. At 48 m:
**821 render objects → 317**, opaque-pass median **172 → 108**, shadow pass 12
→ 10, and the depth pass's triangles 13 k → 20 k, which is the GPU's half.

The two-frame test that caught it now reads a pixel-exact zero, and
`scenery-batches.test.ts` pins the absence directly: from any camera,
`indirectArray[i] === i`. **Still owed: somebody walking the wood** — a still
cannot prove the absence of a motion artefact.

## The water's hitch — the warm now compiles second views

**"A hitch when the water comes into view, and the draw calls jump a couple of
hundred."** The jump is the planar reflector rendering the reflect layer a
second time (+127…+194 draws, by design). The stall was its pipelines: a
pipeline's cache key holds the target's formats, so a pass that draws the same
scene into a different target compiles its own set — and ADR 0124's warm only
ever bound the scene pass.

`warmScene` now takes `WarmView`s and compiles each as a COMPLETE, SEQUENTIAL
cycle — bind, compile, restore, **await**, next. The first cut chained the
promises inside one visibility window, which finished each view's pipelines
against the NEXT view's attachments: on a real adapter every pipeline in the
warm failed and the watchdog gave up on a warm that compiled nothing. Verified
after: at `?gfx=high`, `faults` 0/0, 482 draws over 27 passes, and no pipeline
or validation errors in the console. Content declares the views
(`Environment.warmViews`, delegated to the water) and the framework warms them,
so the framework still does not learn what water is; an unsized target is
skipped rather than bound.
**Owed: the live confirmation of the hitch itself** — `?hitch` on a first
approach to water should now show no `pipelines +N` on the frame that stalled.

## The hitches, named and mostly removed

**The report was "random frame drops that come back", plus a reliable one
crossing the water surface.** Nothing in the tree could see either — every
timing the panel shows is smoothed, so the frame that stalled was never in
evidence. There are now two things:
`packages/client/src/hitch.ts`, which keeps the frame that stalled with the
counters that name it (`?hitch`, `__schizo.hitches.all()`, and `p99` +
a hitch count on the panel), and `render/warm.ts`, which compiles every
pipeline the scene can need during the loading beat instead of one first-draw
at a time during play. **[ADR 0124](docs/decisions/0124-a-pipeline-is-compiled-before-anyone-is-playing.md)
is the record**, with the measured table and the traps.

The headline: **the camera crossing the water creates no pipelines at all**,
and a def nobody has met yet (`zombie-super`) has its avatar group built
before a wave brings one. What is left is named, and it is NOT one-time: the
planar reflector compiles ~11 on a first approach to water and goes on
compiling whatever newly enters the reflection (PLAN §2.10, and below).

The panel also carries a **`faults` row** now (ADR 0124's addendum): frames
dropped to a throw plus GPU device errors, both of which present a black frame
and then go quiet. It draws only when the count is not zero — and it is what
caught the second of the two bugs below.

## The black frames, both of them, found and fixed

**"On medium the screen flickers black all the time."** Two separate causes,
neither a throw, both measured on the real adapter by reading every frame's
canvas back and keeping its mean luma beside its interval
([ADR 0125](docs/decisions/0125-a-frame-is-never-one-bad-pixel-from-black.md)).

1. **The fog's optical depth overflowed to `+Inf`** on a fragment far below
   the floor, and the colour mix that weighs the layer against the haze —
   `τ²/(τ² + aerial²)` — evaluated Inf/Inf and produced **one NaN pixel**. The
   bloom's five mip levels spread that one pixel over the whole picture: at
   three headings out of ninety, 48 of 50 frames were black, and the heading
   0.07 rad away was clean. The curve now saturates (`MIST_EXP_CLAMP`,
   `MIST_TAU_MAX`, both far outside anything the picture shows and both pinned
   against an unclamped recomputation), and `finiteOnly` in the post chain
   makes sure the next NaN is a black speck rather than a black screen.
2. **The warm's watchdog released the frame into a bound renderer.** The
   compile holds the scene pass's target AND its MRT for its whole duration;
   letting the frame go then builds the post chain's one-output quad against
   two colour attachments, WebGPU refuses the pipeline, and the command buffer
   is invalid — every frame dropped black until the compile settles. It fired
   on five of twelve boots here, because a fresh browser profile has no shader
   cache and the compile overran twenty seconds. The wait now ends on a STALL
   (eight seconds with no new pipeline) rather than a clock, so a slow compile
   is never interrupted; the deadline covers only the settle and the prewarm
   and is cancelled when the compile starts; and if it fires it abandons the
   warm instead of letting it bind afterwards.

Verified live at MEDIUM: the same pinned headings that gave 48/50 black give
0/50, the scene pass scans clean, and the warm still reports
`108 pipelines over 5029 objects` after the bind moved out of three's
`PassNode` — the check that it did not become the no-op ADR 0124 warns about.

**Owed: milliseconds, from a PLAYER.** ADR 0124's own numbers came from forced
frames and rest on pipeline counts alone. The frame times quoted below and in
PLAN §2.10 are real — a headed browser with the tab in front, driven over the
debug protocol — but they are a harness holding the camera, not somebody
playing. The five-minute reading is still owed, and is in PLAN §2.10.

**Also measured, 2026-09-08:** the frame's DRAW COUNT swings 3.3× with view
direction (303 to 997 at HIGH across the five stations, 247 to 802 at MEDIUM),
and HIGH runs six more passes than MEDIUM. That swing, not compilation, is
what remains of "it hitches when I turn fast" — a full 360° turn now compiles
zero pipelines. PLAN §2.10 has the levers.

**And the HIGH hitch is still open, with two named suspects** (both measured
at 2560×1440, HIGH, crossing the water; PLAN §2.10 carries the detail):
bursts of `pipelines +7`/`+8` on 83 ms frames minutes into a session, which
are the PLANAR REFLECTOR's own render context compiling whatever newly enters
the reflection — a context the warm reaches only for what was in view when it
ran, and one MEDIUM does not have at all; and ten separate full-resolution
`DepthTexture` allocations in thirty seconds from the soft-particle depth
copy, with `info.memory.textures` climbing and never falling. Both are
first-draw costs the warm does not cover. Neither is changed yet: the second
one did not reproduce on four later boots, and a fix aimed at a mechanism that
cannot be re-triggered on demand is worse than the report.

## The fog, reshaped

**Seen first from the north rim** (`{pos:[0,10,175], yaw:0, pitch:-0.22}`,
the vantage the whole pass was judged at): at golden hour, dusk and noon the
bowl was a flat bright slab with a razor top at 3.5 m — and `?gfx=low`
showed the same slab, so it was the analytic curve, not the volume. Three
faults in the curve, none a tuning: a height CLIP (`max(H − y, 0)`), a
fragment-height evaluation instead of the ray's, and one constant colour.

**What is true now** (`content/world/mist.view.ts`, one definition for the
post's fog node and the froxel's inject): the layer is a scale height
integrated along the ray, still squared so the plaza stays clear and the
curtain still closes; the distance haze fades to the sky's horizon and the
ground mist to the look's air, shaded darker in the hollows and glowing
toward the luminary through a normalised HG whose width is `fogAnisotropy`;
the two mix by their shares of the optical depth. The froxel reaches 160 m
with 80 slices (finer per slice than 64 over 64 m), colours its ambient per
cell the same way, breaks its shafts under the meadow's cloud shade, and
raises wisps off the pools from the terrain's own pool uniforms. Dawn's and
nightfall's fog tints were brighter than their horizons and are not now;
ashfall's air is the ash's colour, not the hour's tint (pinned). And the
layer now has a BOTTOM as well as a top (`MIST_THICKEST`, ADR 0127): it stops
thickening at twice the floor's density, because below the floor the same
exponential ran away and erased the pools — see "The water is a biome's".

**Looked at on real hardware, HIGH:** golden hour and dusk from the rim — the
slab is gone, the fog follows the field's relief, the far bowl grades into
the sky; no compile errors. Not yet framed: night from the rim and the field,
the pools' wisps, the cloud-cut shafts, noon, and MEDIUM/LOW at the rim (the
same curve through the analytic path alone). The Chrome extension dropped
twice during the sweep.

**The guarantee held, and the SHAPE was corrected the same day.** A plain
exponential is fatter through the body band than the clipped curve was, which
put a tenth more fog on every head at 30-50 m and read as a thinner horde.
`MIST_SHAPE` makes the profile pass through the clipped curve's own value at
head height: feet at 40 m and the ring at 92 m unchanged, head back to 0.52
from 0.64, top still soft. `post.test.ts` pins the head now too.

## The interface, reviewed at every size — and then stripped

**Looked at first** at 1891×887, 863×440 and 490×844 (the two phone frames
with `isHandheld` forced from the console — a real phone is still owed). The
desktop menu was an invisible sheet with a 6 % margin that read as waste and a
right third that read as empty; the corner button floated 70 px off the header
it belonged to; a portrait phone was broken outright — the rail|content split
left ~150 px for the column, labels truncated to one letter, five tab labels
printed through each other, and the footer named keyboard keys on a device
without a keyboard.

**The pass answered all of that with layout AND with a material, and the
material lasted one commit.** Every panel got a body of the night thickening
toward the rim, a lit rim and a hairline at the boundary. It did exactly what
it was built to do — the curve read as shading rather than as bent type — and
it was reverted on being looked at, because a body inside a rim is a WINDOW.
The menu read as a sheet pasted on the picture with a band of untouched world
past every edge, the character well as a second box cut inside the first, and
the eight readouts as tiles. Dropping the coverages would only have made a
fainter window; the rim draws the boundary and the boundary was the fault.

**What is in the tree now:** the surface is bare — marks on the world, nothing
painted behind them, `panelMaterial`'s no-spec path (one shader branch cheaper
than the glass one). An open menu DIMS the world rather than covering it. The
LAYOUT is untouched and it is most of the pass: the menu is the frame less the
corner mark's own margin inside the safe area, so the mark is the header's
leading square and the way out — the HUD's button hides while the shell is up
and the shell paints the same icon in the same box. Under 600 design px the
same lists STACK: mark and wordmark, a tab band, a category strip, full-width
rows, the Home well as a band; strip cells are sized to their words, choice
rows too narrow for a strip show one value with a segmented position track and
step on tap, every touch target is 44 px, and the prompt strip is gone on a
thumb unless a pad is connected. One `promptStrip` paints both footers; the
title's row ids use the menu's parser.

**The rule is a gate, because a body returns one panel at a time** — which is
how this one arrived. `site/test/ui-tokens.test.ts` reads the four panel views
and fails on a `glass:` key, fails if the tokens come back, and pins `CONTOUR`
to the two files that draw centre marks. `GlassSpec` and the material's glass
path stay in `@schizo/ui`, unused and deliberately so.

**Seen after, on the production build at 1568×735 and 490×757, golden hour:**
Home and Settings full-bleed with no boundary anywhere, the title's list bare
over a lit meadow, the portrait stack with its four tabs, and the corner mark
against the sky.

**Known and recorded:** the four shipped tabs fit a portrait phone's strip in
full; a fifth (Multiplayer, parked) would clip its label there. The one thing
the material was buying that nothing now buys is the CORNER MARK against a
bright sky — bare, its three ranked bars lose two (`INK` survives golden hour,
`INK_DIM` is faint, `INK_FAINT` is gone). That is the state it was in before
this pass, so it is a restoration rather than a regression, and the remedy if
it is wanted is `CONTOUR` and not a body (PLAN). The frosted blur that was the
last unbuilt glass cue is moot. Not seen: a real phone, a pad, the dark moods
over a bare surface, motion.

## The water's machinery, which the biome pass did not change

**Three graphs, one worn per tier**: CHEAP (OFF/LOW), FULL (MEDIUM), PLANAR
(HIGH — `Quality.waterReflect`, a `reflector()` at a quarter of the buffer
seeing `REFLECT_LAYER`: the ground and the trees). The reflected ray is lifted
to the sky's band before it samples the dome; foam is a lace that dissolves
outward; sparkles live over the whole surface by day; ripples are
wind-stretched and drift with `windPhase`; the sheet fades in from EXACTLY the
scene over the first 0.18 m of depth, the ground's bed↔wet step is a wobbled
±0.2 m with a silt mottle, and the basin's rim is 0.12 m over 3 m — nothing
crisp is left to trace the polygon with. Fish shadows cruise each pool's shelf
under the sheet; leaves drift down the wind on it; lily pads take the water's
normal; dragonflies and mayflies gate on the water's own level.

**The swim was set from BONES, not arithmetic** (docs/water.md §7):
`boneWorldOf` put the prone body 0.16 m clear of the surface, so `SWIM_SINK`
went 0.35 → 0.62 and the rig's prone `SWIM_LIFT` 0.42 → 0.53. Treading is
shoulders-at-the-line; the crawl's back breaks the surface. The rig has a bob
and the crawl's roll, and neither has been watched in motion.

**One thing §7 left open is still open**: the mere's far half pales where the
planar term leans into the fog (`PLANAR_FOG` was cut 0.6 → 0.25 on one frame
and not re-looked), and the planar pass has never been given a millisecond on
a healthy adapter.

## The rocks

**The collider is the drawn stone.** `PrimGeom` gained `convex` (a hull over a
point cloud, ADR 0120); the rock's shape is grown ONCE in the sim domain
(`content/scenery/rock/shape.ts`: its own icosphere, two octaves of the kit's
noise, `dSin`/`dCos`, bedded) and `entity.ts` hulls each stone while `view.ts`
draws the same triangles — `scenery-models.test.ts` holds every drawn vertex
within 1e-4 m of a hull point. The old sphere put its top half a metre over a
squashed boulder.

**The look**: four stone palettes by tint band, facets lit by how they face up
and by hollow-versus-knob, a noise-gated moss CAP (the first cut was a coat —
seen, fixed, not re-looked), lichen on the sides, a wet foot near a level. 80,
180 or 320 faces a stone by size.

**The count**: 491 rocks where there were 165 — boulders to 3.2 m on slopes and
bare ground with one or two satellites each as their own placements, and a
finer pass of stones worth a collider on dirt, slopes and shores. The pebbles
between them are a grass species (`pebble`, rigid, one indirect draw, no
collider), as the lily pads are a grass species (`lily`, floating).

## The numbers, counted

`npm run probe`, headless, 1280×577, re-taken 2026-09-07 (`docs/performance.md`
has both tables; the `pool` station moved to the mere's east bank and is not
comparable with its old row):

| tier | passes | meadow draws / tris | wood draws / tris | pool draws / tris |
|---|---|---|---|---|
| off | 3 | 353 / 637 k | 580 / 797 k | 136 / 431 k |
| low | 8 | 391 / 873 k | 673 / 1,066 k | 166 / 654 k |
| medium | 21 | 441 / 1,374 k | 780 / 1,601 k | 210 / 1,143 k |
| high | 27 | 568 / 1,711 k | 974 / 2,046 k | 266 / 1,359 k |

**The stones are draw calls** — +150 at `meadow`, +318 at `wood` on MEDIUM
against the baseline before them, every one a CPU submit on a frame whose
render submit was already the CPU's biggest line. The first cut (752 rocks)
read 974 at `wood` on MEDIUM and was cut before it was kept. **The mirror is a
second submission**: two passes and +127…+194 draws on HIGH.

**The table above still stands**, and the scenery batching
([ADR 0126](docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md))
does not move it — the probe boots the default build, which does not batch.
Taken once with `?batch=on` it is unchanged to within a percent anyway, which
is the point worth writing down: three's WebGPU backend loops `draw()` once per
surviving batch instance, so **`drawCalls` cannot see that change**. What moves
is `geometries` (159–228 → a flat 94), `textures` (+20, the batches' own) and
`triangles` (+0.5–1.5%, a batch culling on the geometry's bounding sphere where
a loose mesh used its own). The saving was never the draw calls: it is one
binding and node-graph update instead of 682, and only an in-page timing sees
it.

## What is owed

- **Play it.** Nothing here has been played — the shore underfoot, the boulders
  as cover, the pads under a swimmer, the fish and leaves in motion.
- **Milliseconds.** The planar pass and the stones, at `pool` and `wood`, in
  one sitting on a healthy adapter.
- **A second look** at the moss cap, the mere's far half, and the pads (drawn
  after the base fix; not yet framed).
- **Every mood over the water has now been framed** (`deadlight` at noon, dusk
  and night, `goldenhour` excepted, plus `bloodmoon`, `ashfall`, `downpour`,
  `neon`, `blackout`) — but every one of those frames is a STILL, and the
  three things this pass added that only exist in motion (the wind lanes, the
  drifting scum, the rain rings) have not been watched.
- Everything the previous status owed a phone (below) still stands.

## The front door

**A plain URL opens on the world with nobody in it.** The boot screen in
`index.html` no longer asks for a tap — it dismisses itself the moment the app
is ready, because the title behind it is the press-start and asks for its own
gesture (Play takes the pointer lock on a desktop and fullscreen on a phone,
both from inside that click). What it reveals: the map FULL-BLEED, the hero
standing on the deck, a camera-owned `title` shot circling it slowly and
pushing in, the wordmark top-left, and bottom-right a list of three
— Play, Settings, Account — each with a live value (the last mode played, the
graphics tier, Guest or the name you are wearing). Play unfolds into the
modes from `MODE_IDS` with a blurb each; Settings and Account open the menu
shell on that tab (`MenuShell.openOn`) — no second copy of either screen.

**Play seeds the world in place.** `bootstrap` is `bootstrapGround` +
`seedPopulation`; under a title the site boots the ground, and on the pick
`SchizoApp.seed` hands `seedPopulation` the same sequencer the boot used.
`site/test/title.test.ts` holds the late-seeded spawn list equal to the booted
one per mode. A `?mode=`/`?horde=`/`?match=`/`?play` URL skips the title and
boots exactly as before — the probe golden depends on it and was not moved.

**Two loaders, one idle-time warm, and no gate between them.** The document's
boot covers the fetch, the build, the pipeline compiles and the hero's first
skin, then fades on its own — it waits for six frames in a row inside 34 ms
and for `SchizoApp.wearing(playerId)`, capped at twelve seconds. (Counting sim
TICKS was the first attempt and measured the wrong thing: a machine that
cannot draw cannot tick, so the cap did all the work.) The in-scene beat after
Play covers the skins; the population is seeded once they are warm, so the
Director's first wave starts about a second before control rather than for the
whole of a first visit's download. On the desktop that was looked at, the beat is the 0.9 s hold.

**No cinematic bars, and the layout moved with them** (ADR 0119's addendum).
The title borrowed the death shot's mask at 0.07, and a mask is a DURATION
device: four seconds of a death is a camera, a screen you sit reading is
furniture. The panels had been inset by `bar + margin / 2` to clear it, so the
mask was carrying most of the vertical inset — the inset is a whole
`TITLE_MARGIN` on all four sides now, and a landscape phone's wordmark clears
its 84 px floor where it used to sit on it. The takeover keeps the four cues
that were always doing most of it: the lens opening from `HFOV_AIM − 2` to
play's, the orbit handing to the shoulder over the book's longest blend, the
focus racking off the subject, and the cross-fade. `ShotSpec.letterbox` and
`death`'s 0.11 are untouched — the title declines the device, it is not gone.
**The swoop's feel has not been judged without the bars**; a still cannot
answer 1.4 s of motion, and the lever if it reads flat is a deeper focus rack.

**The pawn stands on the deck instead of dropping onto it.** `spawnPos` was a
flat `y 5` — it had to clear the deck by the tallest body's capsule half, so
the canonical body fell the 1.1 m difference every boot. `deckStandY`
(`site/boot.ts`) asks the body for its own half height. The hub still drops
from 5 and deliberately: it cannot know a client's morph.

**There is no Gameplay settings page.** The mode picker and the horde row both
reloaded to do what the title now does for free, so they went, along with
everything only they read. The horde size is `?horde=` and the device default
until it earns a row on the Play list (PLAN §2.5).

**Seen on a real GPU, on the PRODUCTION build (desktop, nvidia/ampere):** the
cover held until the frames were real and the pawn dressed (`wearing: true`,
`pawnY: 3.874` — deck + capsule half + clearance, standing not falling), the
title, hover focus following the pointer across all three rows, the Play list
opening on the remembered mode, the beat holding an empty world, the swoop
into the shoulder camera with the pointer lock taken from the Play click, the
WAVE readout arriving, and Settings showing four categories with no Gameplay. Not seen: a phone (the layout is held at a landscape and a portrait
phone's size, the picture is not), a pad, and the Account row past Guest.

⚠ **Judge this on `npm run build`, not `npm run dev`.** A cold dev reload
recompiles every TSL pipeline — ~20–30 s at 2–4 fps, with Vite force-reloading
for dependency re-optimisation on top — so clicks land before the title's
first paint and appear dead, and the settle cap fires where production's never
would. The production build reaches the title in a few seconds.

## What is true now

**A machine that has never chosen gets a tier that suits it.**
`packages/client/src/device.ts` classifies the adapter, the screen, the cores,
the memory and WebGPU's compatibility mode into a class (phone / tablet /
laptop / desktop) and a GPU tier (0 software … 3 discrete), once, at the door,
from the adapter the renderer was about to request anyway. The renderer now
also *asks* for the discrete GPU (`powerPreference: 'high-performance'`),
which it never did.

**Detection is a fallback and never writes.** Every boot reader hands
`autoDefaults(view.device)` to `readSettingIndex`, so the order is URL → the
player's pick → detected → shipped. A player's choice outranks any future
classifier forever, and a better classifier reaches every unset machine with
no migration. `?gfx=auto` and the settings row's default both forget rather
than write. `?device=phone&gpu=1` forces a classification for one tab.

**A tier states a pixel budget, not just a ratio cap.** `Quality.maxPixels`,
in megapixels of drawing buffer, so a preset means the same thing everywhere.
The commonest desktop cases are unchanged by construction — 1080p and 1440p at
MEDIUM still render native, 4K at HIGH still renders native — and the cases
the ratio cap handled badly are the ones that moved:

| | before | after |
|---|---|---|
| iPhone at LOW | 0.33 MP on a 3 MP panel | ~1.34 MP |
| MEDIUM on a 4K panel | 8.3 MP of the full filmic stack | 4.2 MP |
| HIGH on a 5K panel at 2× | 14.7 MP | 9.0 MP |

The buffer follows the window now: resize, `orientationchange` and
`visualViewport` all re-derive it, which they did not.

**LOW is the tier a phone boots into, and it looks like the game.** It was a
desktop escape hatch with the shadows switched back on, inheriting `grass: 0`
and `water: 0` from OFF — so a phone got no meadow and no water shading, on a
third of a megapixel. It now carries the grade, local contrast, grain and the
damage fringe (all of which compose into the *same* full-screen node it was
already running for the vignette), the near meadow at `grass: 0.35`, and the
cheap water material. Still off: bloom, ambient occlusion, volumetrics, depth
of field, froxels, dust, MSAA.

**A device can cap a player's own pick.** `capForDevice` drops what
compatibility mode cannot *allocate* — an MSAA-4 half-float MRT for the AO
normals does not run slowly there, it fails — and holds the shadow map and the
froxel down on a phone. It only ever caps down, so the ladder stays monotone.

**The review caught four real bugs and they are fixed.** Worth naming because
three of them were created by this change and one was made reachable by it:
the crowd's row pool could hand an arriving body `undefined` and kill the
frame once the cap was a phone's 32 rather than 256; the resolution governor
took the panel's refresh as its budget, so a 144 Hz display read a healthy 90
fps as permanent overload and halved the picture; a frame-rate cap froze the
governor at whatever rung it had reached, because a capped loop idles to ~100%
of its budget and could never satisfy a 70% recovery threshold; and the settle
window keyed only on the pixel ratio, which MEDIUM→HIGH does not move on a 1×
panel — so the commonest desktop preset change looked like a machine failing.

**Two governors, and the second one is new.** The CPU shed was alone; nothing
degraded when the GPU was behind, which left the lower half of the device
range with one answer to a slow frame: open the menu. Dynamic resolution now
steps the buffer down under sustained overload and gives it back slowly. It
only ever *repairs* — it can never sharpen past what the tier and the player
asked for — and it works without `timestamp-query`, which most phones lack, by
blaming the GPU only when the CPU half is provably clear.

**Boot and memory.** The three ambience beds stream through media elements
instead of decoding: **~282 MB of PCM → ~4 MB**, and nothing is fetched before
the first gesture. Re-encoded at 96 kbps (19.5 MB → 8.7 MB), a byte-identical
13 MB duplicate deleted, `site/dist` **31.4 MB → 20.7 MB**. There is a splash
with one tap that dismisses it, takes a handheld fullscreen and starts the
audio. `_headers` makes hashed assets immutable — production currently serves
`max-age=0, must-revalidate` on all 20 MB.

**The fixed costs a preset could not turn off are gone.** The water built one
graph and multiplied its outputs by the tier, so every machine paid for a
full drawing-buffer copy (16.6 MB at 1080p, ~66 MB at HIGH's ratio) and 19
noise calls per fragment and threw them away below MEDIUM; there are two
prebuilt materials now and the cheap one does not contain the copy node at
all. The press field was owned by the grass, so turning grass off silently
killed the water's wakes; both fields have explicit owners now. The ripple sim
ran once per *frame* at a hard-coded 1/60, so waves were half speed at 30 fps
and double at 144; it runs at 60/s at any frame rate and sleeps after 3 s
unstamped. The spray was 96 sprites each overwriting one shared opacity; it is
one instanced draw.

**The grass rings know which tier wants them.** A ring below the effective
density is not built at all — no window, no record texture, no dispatch, no
draw. LOW·Full is **15 dispatches / 161,040 threads / 5 draws** against 57 /
526,616 / 19 before. MEDIUM·Full and HIGH·Full are unchanged, which is the
point.

**The frame has an instrument.** `npm run probe` drives Chromium over the
DevTools protocol at five named stations, at every tier, and writes
`site/test/probe-baseline.json` with **the milliseconds stripped** — headless
GPU is SwiftShader and lies about time, and does not lie about draws,
triangles, passes or buffer sizes. `probe-golden.test.ts` pins it.

## The numbers, counted

Headless, 1280×577, `?mode=sandbox&horde=0`, 2026-09-06. Counts are exact.

| tier | passes | meadow draws | meadow tris |
|---|---|---|---|
| off | 3 | 238 | 714 k |
| low | 8 | 272 | 1,058 k |
| medium | 20 | 287 | 1,192 k |
| high | 25 | 291 | 1,191 k |

The pass count is the ladder made visible. The draw count rises only ~15%
across it, which says the frame at these stations is dominated by geometry
every tier draws.

## Two findings that overturned their own plan

**Instancing the scatter is a regression, and it was measured before it was
believed.** The 496 loose meshes are the total, not the submission: each has
its own bounding sphere, so three culls them one by one and the median frame
submits **172 opaque draws / 187 k triangles and 12 shadow draws / 13 k
triangles**. Pooling by archetype gives 106 opaque draws — and **88 shadow
draws with 464 k triangles**, a 35× rise, because the ±45 m shadow box culls
~97% of the scatter today and a pool's bounds are the union of placements
spread over a 512 m map. No cell size fixes it. The shape that would win is
`BatchedMesh` with `perObjectFrustumCulled`; that is an ADR's worth of work.
`site/test/scenery-draws.test.ts` pins the ratios so nobody repeats this.

**A render driven from outside the app loop measures nothing.** On the WebGPU
backend a frame the app drew reported 356 draw calls over 21 passes; the same
`view.render()` from a console reported one of each. The probe pins the camera
and waits for the loop's own frames because of it.

## Seen on a real GPU

The review pass of 2026-09-06 put the game on this machine's discrete GPU
(`desktop/3 — nvidia/ampere` by the classifier's own line) in a focused Chrome
window, and looked. The splash reads as deliberate and one click dismisses
it. The classifier is right about this machine. The pixel budget binds where
it should: LOW at `0.976×` on a 1.79 MP window, OFF at `0.748×`, HIGH native.
The four tiers at spawn with 100 bodies, GPU median over twelve samples:

| tier | gpu ms | passes | draws | triangles |
|---|---|---|---|---|
| off | (not comparable — the timestamp brackets only the blit) | 3 | 196 | 0.99 M |
| low | 2.95 | 8 | 262 | 4.28 M |
| medium | 4.46 | 20 | 245 | 5.66 M |
| high | 4.33 | 25 | 249 | 5.66 M |

**HIGH costs no more than MEDIUM here** — the froxel replacing the volumetric
march pays for the DoF and the full-resolution AO — which is the first
measurement behind `quality.view.ts`'s note that the froxel belongs at MEDIUM.
One machine; the bar is still a second.

The looks that were owed, taken at the real LOW·Full a phone boots into
(this profile's own Grass row is Lush, which builds five more rings — the
first pass was fooled by it): the **meadow station** reads as a meadow — near
sward and flower discs, the dirt track, the mist taking the ring's edge — and
not as a mown circle; thinner than MEDIUM, which is what a low tier is for.
The **cheap water** is a flat sheet under the sky's gradient with a foam rim,
and it reads as water; HIGH's full graph beside it is visibly richer, which
is the right relationship. Two of the five stations were not looking at what
their names said — `pool` faced the plaza, `wood` stood in a reed bed — and
both were moved; a station that is not looking at its subject measures
nothing.

## What is owed to a phone

Nobody has run any of this on a handheld. Specifically:

1. **Does LOW read as the game?** The meadow ends hard at 26 m with flowers to
   21 m. The far rings' "the mist hides them anyway" argument is untested at
   that distance, and this is the one judgement call in the whole change.
2. **Does the cheap water read as water?** One noise layer, no caustics, no
   sparkle, no refraction.
3. **Does the splash work?** One tap must dismiss it, go fullscreen landscape
   and start the audio. All three ride the same gesture by design and none has
   been exercised — and what the tap now reveals is the title (ADR 0119):
   a thumb's margins, a 48 px row, the list under the bar, and the wordmark
   at its 84 px floor are all arithmetic that has been held, not looked at.
4. **Does iOS play a streamed media element?** WebAudio needed the context
   resumed; an element additionally needs its own play permission. This is the
   likeliest way the ambience is silent on an iPhone and nowhere else.
5. **Is the resolution governor's step visible?** A rung on a 1.3 MP buffer is
   a bigger fraction of the picture than the same step on a desktop. If it
   pops rather than softens, the fix is a shorter ladder, not a faster one.
6. **Does the classifier name real hardware?** Every table row is tested
   against a string, not a device. The first real phone will correct some, and
   a correction is one row and one test case.

## What the frame costs, and what was stopped from growing

Measured 2026-09-06 on the desktop, 60 Hz display, HIGH, horde 100, a mob at
10 m ([docs/performance.md](docs/performance.md) §4, "The frame's CPU"):
**CPU-bound at 16–18 ms with the GPU at 4.2 ms.** The render submit is 8–9 ms
of it — three's per-object work across the passes — and it had no panel row,
so the panel's `cpu` line said 6 ms and the rest read as GPU. It has a
`render` row now and the `cpu` total includes it. The rest: sim 3–5 ms
(Rapier, 2,457 bodies), rig 2, avatars 1.5. Every per-object saving on our
side of the seam measured at ~0.04 ms; the levers that are real are in
PLAN §2.9 — the scenery as a `BatchedMesh` (1.3 ms, measured by hiding it),
the solver default (`?solver=8` is 1.1 ms a tick, a feel call), and the sim
off the main thread.

What was leaking or stuck, and is not now:

- **The load governor could not release.** Release needed 240 consecutive
  relaxed frames and any 33 ms hitch reset it to zero, so a machine that
  hitched every few seconds ran at `shedding L2` forever — half the pose
  rate, half the avatars. A hitch now costs the release half a second
  (`GOV_COOL_PENALTY`), pinned in `site/test/governor.test.ts` and again over
  1,800 frames of hitching load in `resolution-governor.test.ts`.
- **The prim pools grew without bound.** A pool was keyed by a capsule's raw
  morph floats, so every distinct body size made a new `InstancedMesh` —
  two render objects each, forever. Keyed to the centimetre now, and the
  `restore` set no longer holds ids the pools never seated.
- **The fx pools had no ceiling** (tracers, wisps, bursts) — capped, oldest
  recycled. **Hidden sprites, static model skins and pool meshes** leave the
  matrix walk (correct, and worth ~0.04 ms — see above).
- **Blood is bounded by design** and was never the leak: drops recycle in
  under a second, splats live 4 minutes in a ring of 768, pools 8 minutes in a
  ring of 40 (ADR 0070; `POOL_CAP`/`POOL_LIFE`/`SPLAT_LIFE` in `blood.ts`).
  Corpses cap at 150 and despawn past 95 m.
- **An expired decal no longer rasterizes.** Every ring draws its whole
  capacity every frame, so a stain at alpha 0 still cost its quad through the
  vertex stage and a texture sample per fragment. Speed lines and blood
  collapse dead instances to a point in the vertex shader off the same life
  clock the fragment reads; tyre marks and bullet holes park the instance
  matrix the frame they run out. Counts are byte-identical at all 20 probe
  stations, as they must be — the saving is fragment work. Not yet watched
  reaching the end of a life on a real screen.

**Zombies no longer fling into the sky when something dies**
([ADR 0118](docs/decisions/0118-a-corpse-may-not-be-teleported-into-a-free-root.md)).
Two doors [ADR 0033](docs/decisions/0033-a-headshot-death-may-not-go-to-zero-tone.md)
left open, both the same free-chain pop it measured: the player's death drain
reached a literal zero tone at tick 55 (every joint freed in one step; a
forearm at 54 m/s), and a far or crowd-hidden zombie's stale doll was re-laid
onto its capsule on the very tick its root went free (whole bodies at 80 to
240 m/s). The drain now lands on a floor and a re-laid crash holds its root
for one tick; headshot deaths went from 8 of 8 seeds launching to 0 of 8, the
goldens did not move, and `site/test/corpse-launch.test.ts` pins it. Every
number is headless; nobody has shot a zombie in a browser since. A packed
crowd killed at once still whips one forearm for six ticks without leaving
the ground — measured, unchanged, and left in the ADR.

## What is owed to MEASUREMENT

- **The GPU side is still not current.** The CPU split above is; the preset
  table in docs/performance.md was taken 2026-08-13 in a ring the world no
  longer has, before the landscape and before LOW was retuned. Re-take all
  four at the stations, in one sitting, on a healthy adapter.
- **The unmeasured lines**: the terrain, the grass, the scatter, both depth-of-
  field states, bloom at full resolution.
- **God rays and the froxel** are still waiting at the same bar — a second
  machine — to move down to MEDIUM, which the froxel's own numbers say would
  be cheaper *and* better.
- **MEDIUM·Sparse now falls to 2 grass rings** (effective density 0.36, a hair
  above LOW·Full's 0.35). That follows from the gate and is defensible; it is
  also a visible change at a tier that otherwise did not move, and it wants an
  eye.
