# 0105 — The water is a level, not a mesh

**Status:** accepted, 2026-09-04 (branch `dhin`). Framework: `PartDef.liquid`
(a fixed sensor is a LIQUID VOLUME), `SimWorld.waterAt` + `ctx.waterAt`, the
buoyancy pass (`floatBodies`), the flow raster's wade gate (`FLOW_MAX_WADE`),
a `liquids` option on rays, `AnimState.SWIM`, the rig's `SWIM_MOVE`
(`rig/states/swim.ts`), the pawn's wade and swim (`packages/body`), the
`splash` impact kind, and `pools.ts` skipping liquid prims. Content: the
`pool` stamp and `waterLevelAt` in `content/terrain/kit.ts`, one liquid part
per pool on the `terrain` def, four pools in `content/world/terrain.ts`,
`content/world/water.view.ts`, the waterline in `terrain.view.ts`, the
grass's dry gate, `Quality.water`, the Director's, the scatter's and the
sandbox's water checks, the walkers' wading. Studio: `+ pool`, a depth field,
a spill readout. **A CONTENT re-stamp was needed** — `bfa56fdc30887de7`. The
goldens are byte-identical. [docs/water.md](../water.md) is the design and
the findings.

## Context

The landscape (ADR 0094) named water first among the things it did not
build, and its own land map already had a "wet lowland" with nothing wet in
it. The game wanted water that reads as Breath of the Wild's: a saturated
sheet you can see the shelf through, the sky in it, foam where it meets the
land, something that happens when a body goes in. Three facts shaped the
answer:

1. **The ground is a recipe** (ADR 0094). Every replica builds the same
   floats from a seed and a list of stamps, and the studio writes those
   stamps back one per line. Whatever the water is, it has to be one more
   line of that, or it is a second world-authoring path.
2. **The sim is the wall.** Rapier is two thirds of a horde tick. Water may
   cost the engine an index lookup per body per tick and nothing that
   scales with surface area.
3. **The engine never learns a def name**, and a pawn and a horde walker
   both integrate their own gravity (`gravityScale: 0`), so no single
   physical rule can move every body — the solver-owned bodies need one
   answer and the script-driven bodies need another.

And one fact about the renderer that decided the surface: under MSAA the
scene pass's depth cannot be copied mid-pass (`copyTextureToTexture` refuses
a multisampled source), so a depth-buffer shoreline — the standard stylised
water recipe — was not on the table at MEDIUM and above.

## Decision

**A pool is a stamp.** `kind: 'pool'` digs a basin — a bank `POOL_BANK`
above the water at the stamp's edge, a `POOL_SHORE`-metre slope to the
waterline, then a smoothstep bowl to `h − depth` — and names its surface
`h`. `waterLevelAt(recipe, x, z)` is the highest pool surface whose stamp
holds the point, or `−∞`. That one line is what everything downstream reads.
A pool must be held by its banks: `poolSpill` measures how far the surface
stands over the natural ground past the skirt, the studio warns on it, and
`site/test/water.test.ts` refuses the shipped recipe if any pool spills.

**The engine has liquid volumes, not water.** `PartDef.liquid` marks a
fixed sensor whose TOP is a surface. The heightfield def makes one per pool
in the pool's own footprint (a vertical cylinder for a disc, a box for a
box), so the def stays copy-portable and the recipe stays the only source.
The engine reads the flag four ways, all generic:

- `waterAt(x, z)` — the highest top over the point; `ctx.waterAt` for scripts.
- `floatBodies()` — before every step, each awake dynamic body whose bound
  sphere dips under a top gets an impulse of `LIQUID_BUOYANCY` (1.15) times
  its weight at full submersion, plus velocity- and spin-proportional drag.
  A multiple of WEIGHT, deliberately: a volume estimate floats a truck like a
  cork and sinks a doll part like a stone, and the look wanted is that
  everything floats, gently. Bodies with `selfGravity` (gravityScale 0) are
  left alone — they integrate their own water.
- The flow raster blocks a cell where a liquid's top stands more than
  `FLOW_MAX_WADE` (1.2 m) over the cell's ground. The shelf is walked, the
  middle is routed around: a pool is a moat with a ford.
- A ray with `excludeSensors` passes liquids unless it asks `liquids: true`.
  Probes never do (nobody stands on water); shots do, so a bullet stops at
  the surface with `surface: 'water'` and splashes.

**The pawn wades and swims by its own numbers.** Water over the feet slows
the walk toward `WADE_SLOW` and shortens the jump; past `SWIM_DEPTH`
(1.15 m, a hair under the raster's gate so a body still touching bottom is
one the horde may follow) the swim branch owns the tick: a spring holds the
capsule's centre `SWIM_SINK` under the surface, sideways motion blends
slowly at swim pace, JUMP is a hop for a low bank, and the branch sets
`AnimState.SWIM` and returns like the traversal moves do — no wield, no
interact, no vault out of a lake. The walkers wade at a trudge and never
swim; the field has already sent them round.

**The surface is a sheet, and depth is vertical.** One alpha-blended,
depth-writing plane per pool at its level, shaded from the ground's height
texture: `depth = level − ground` at the fragment, the same four texels the
grass plants on. That is what makes the shoreline stable under the camera
and free of the depth buffer. Colour and alpha follow `1 − e^(−depth·k)`;
the dome is reflected through a fresnel and TINTED by the water's own deep
colour, because a pale sky mirrored straight reads as milk at a grazing
angle; the luminary's glint and its sparkles ride the reflection lobe;
foam sits where the water is shallower than `FOAM_DEPTH`, and WAKES are read
off the press field the grass already keeps — the tap that flattens a blade
under a foot foams the surface behind a wader, and decays with it. Caustics
light the bed through the shelf by day; rain rings arrive with `Look.fall`.
No planar reflection of the scene: the mist ends the world at 40 m and the
render would buy fog reflected in fog.

**The waterline is painted by the ground.** The pools travel to the ground
shader as uniforms (`WaterUniforms`, eight at most), so the bed under a
surface darkens with depth, a wet band above the line darkens the ground,
and the grass's compute kills every blade under water — the land map's
bytes carry the shore's reeds and mud, but a byte is a fraction, not a
waterline.

**Spray and sound belong to the world, not the def.** Every frame the water
view tests the root bodies near the camera against the level: a body moving
at the surface throws spray by its speed, one arriving fast throws a burst
and a synthesized plop, a wader swishes. The pawn, a walker, a truck and a
tumbling doll all splash by one rule and none of them know it.

## Second pass, the same day — shape, wake, swim, refraction

Looked at and revised within hours of the first cut, against four findings:

**A pool's edge WOBBLES.** `TerrainStamp.wobble` (a fraction of the radius)
warps the stamp's distance field by a two-octave noise of the position,
seeded off the stamp's own place, so a shoreline grows bays and points and
the bed under it takes a rougher copy (`POOL_ROUGH`). The pool's FOOTPRINT
— its liquid volume, its sheet, what `waterLevelAt` reports — is the
BOUNDING disc (`poolBound`): water is where the ground is under the level,
and the bank the warp leaves above it is dry by construction, so the sim
and the recipe still agree everywhere. The studio's outline traces the
warped zero by bisection rather than drawing the circle. A pool near the
lot moves off the lot's own skirt: the pond as first placed was later
found to sink the tarmac's west edge 0.44 m (a later stamp wins inside a
flatten's skirt), so it sits west of the skirt now.

**The wake is a WAVE, not a pattern.** `ripple.view.ts` is the two-buffer
wave equation on a 256² storage texture riding under the camera, stepped
once a frame, with bodies at the surface pushing it down where they MOVE
(a push under a resting body integrates against the damping into a
standing dent, and the first cut's did — 0.4 m under a treading swimmer,
which the refraction read as a white disc). The surface reads the field's
gradient as a normal and its steepness as a whitening. The press field
keeps two jobs: its GRADIENT peaks in a ring round a body's edge, which is
the foam that hugs a swimmer, and the press a body has LEFT is a streaky
trail behind it — its own plateau stays clear.

**The swim is the bank's clips.** `swimIdleLoop` and `swimFwdLoop` are
baked (measured: the tread's root pitches 1°, the crawl's 85–89°, with the
head lifted 50° to look ahead), crossfaded on speed over the wall clock in
`pawn/swim-clips.view.ts`, through the pose-clip seam's new `mode: 'swim'`.
That needed the swim MOVE to stop owning the body: the driver hands a body
to content's clips only when no move does, so `SWIM_MOVE` now suppresses the
hover and the arms and pitches the whole skeleton from a tread toward prone
by speed (the clips' root — the lean — is the sim's to own), lifting the
root 0.42 m at full prone. Measured on the rig: at 0.28 the pelvis sat 6 cm
under, the chest at the line and the head 4 cm over, a head and nothing
else. And the AVATAR's leg-length correction had to stand down for a
swimmer as it does for a hang (`rig.swimBlendOf`): left on, the stock VRM's
hips sat 0.19 m under the prim pelvis.

**The bed is SEEN THROUGH the surface.** `viewportTexture` with a
half-float framebuffer texture of our own (the pass's type, or the copy is
refused for a format mismatch) samples the scene through the rippled normal,
bent by depth so the shore is never dragged, and absorbed toward the deep;
the sheet is opaque on that path and blends by alpha on the tier that skips
the copy. Cattails stand in half a metre of water (`Ring.wades`), where a
reed bed is.

Measured at HIGH on the machine this was built on: the frame with the mere
and the swimmer in view 3.3–4.0 ms of GPU, the same view turned away from
the water 3.2 — the water, its wave field, its copy and its sheets cost
about half a millisecond.

## Consequences

- `BodyRec` grew `liquid` and `selfGravity`; the two test fixtures that build
  a record by hand carry them. `ImpactKind` grew `splash`, so every kind
  table gained an entry.
- The CONTENT stamp moved (`bfa56fdc30887de7`), twice during the build as the
  shore fields were tuned. The goldens did not: the stage harness spawns the
  flat `ground`, and the swim module's every hook returns before touching a
  bone when its blend is zero.
- `terrain.test.ts`'s pinned sample at (0, −110) moved from −2.589 to −3.017:
  the shallows' skirt reaches it. Re-pinned, and said so beside the number.
- A liquid part is a sensor; `BodyRec.sensor` is true for it, which is what
  keeps every existing `excludeSensors` probe off the water without a new
  flag at each site.
- The mode contract (`GameMode.seed`) grew a sixth argument, `waterAt`;
  survival ignores it, sandbox gates every BODY by it (ADR 0102's own lesson
  about sites versus packs).
- The stamp moved again with the second pass (`c1be87ad5857d363`): the
  wobble, the shore fields, the pond's place. `terrain.test.ts`'s pinned
  sample moved with the shallows and is re-pinned.
- `PoseClipCtx.mode` gained `'swim'`; a `poseClip` that switches on the
  mode and has no case for it falls through to its ground lanes, which is
  the plainer pose the older values promise.
- Named and not built: streams and waterfalls (the stamp is a point; a
  channel is a polyline with a level per point, a ribbon sheet and one liquid
  box per segment), lily pads, a planar reflection on the top tier, the
  camera's underwater grade beyond the mist override, weapons while swimming
  — [docs/water.md §5](../water.md).
