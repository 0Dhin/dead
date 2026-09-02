# The landscape — a world that rises out of the mist

**Status: BUILT, second pass, 2026-09-02** — the terrain, its view, the
grass, the scatter and the studio editor landed on `dhin` in five commits;
a review pass then took the meadow from a uniform lawn to tufts, zones,
straw, flowers, a trample field and cloud shade, porting what the snake's
grass had learned. The record is
[ADR 0094](decisions/0094-the-land-rises-out-of-the-mist.md) and STATUS;
this doc is the design and the findings. Looked at in the studio on real
hardware at every stage; **never played** (see "What is owed").

## 1. The thesis

The kit already had the three things a Breath-of-the-Wild landscape needs
and did not know it: a cel material that names BotW in its own header, a
navigation raster derived from geometry with no baked navmesh ("the
proc-gen enabler", [ADR 0013](decisions/0013-flow-over-procedural-ground.md)),
and a GPU with headroom — the sim is the wall, the GPU never passed 8 ms at
800 bodies. So the landscape is built to spend the cheap resource: every
blade and every triangle lives on the GPU, and the sim gains one static
collider and a height query.

The one thing that had to be decided first was the fog. The mist is design
truth — feet gone by 40 m, the horde ring arriving unseen at 92 m — and a
BotW vista is a view to a ridge a kilometre away. The resolution is the
**bowl**: the plaza is a plateau at y = 0, the field falls away into low
rolling ground that sits *inside* the mist (the mist is a height in world
space, so a valley at −3 m is fogged where the plaza is not), and the rim
rises out of the fog beyond the spawn band as vista and wall. The horde walks
in through the mist and up the skirt; the ridgeline is what you see over it.
Nothing about the mist moved.

## 2. What was built, and where

| Piece | Where | What it is |
|---|---|---|
| Deterministic noise | `engine/src/math.ts` — `dHash2`, `dNoise2`, `dFbm2`, `dRidged2` | Integer hashing and polynomial smoothing only; a heightfield built on the hub and on a client is bit-identical. Pinned values in `engine/test/heightfield.test.ts` |
| The heightfield prim | `engine/src/entity/def.ts` — `heightfield`, `heightfieldAt`, `heightfieldMesh` | `PrimGeom`'s sixth kind: an `nx × nz` grid of heights over `sx × sz` m, Rapier's column-major layout. The sampler and the mesh share ONE triangulation |
| The collider | `engine/src/sim/world.ts` — `colliderDescFor` | A **trimesh** with `FIX_INTERNAL_EDGES`. Not a choice: the pinned deterministic Rapier (0.19.3) panics in `rawshape_heightfield` on every input (probed 2×2 through 17×17, with and without flags). The trimesh path is sound |
| The ground query | `ctx.groundAt(x, z)` | The sampled triangle, or 0 on a slab world. Spawners add a capsule half to it |
| The flow raster | `engine/src/sim/flow.ts` | A heightfield among the obstacles is GROUND: each cell keeps its centre height, a cell steeper than `FLOW_MAX_GRADE` (0.7, ~35°) across any edge is blocked, and a prim's walker band is measured from the cell's ground so a boulder on a hill still blocks. Byte-identical to the planar raster when no heightfield exists |
| The recipe | `content/terrain/kit.ts` (types + generator), `content/world/terrain.ts` (the shipped numbers) | Field (fbm roll + a broader hill swell) + rim (ridged ramp, then a climb to the edge) + stamps (`flatten` / `raise`, disc or box, with a skirt). Memoised by JSON; 257² samples build in ~30 ms |
| The def | `content/terrain/heightfield/entity.ts` | `terrain`: the ground plus the catch net. The recipe arrives as spawn PARAMS — the folder is copy-portable and does not know which world it stands in |
| The view | `content/world/terrain.view.ts` | One mesh over the collider's own triangles, smooth grid normals, the cel material; colour is three noises, a slope break to rock, a wet cooler green in the lowest field, sparse straw swathes, an altitude bleach, cloud shadows drifting on the wind, and the plaza painted as the tarmac the slab was. Exposes a height texture and the look's handles (sun, cloud cover, day, wind phase) for the grass |
| The shadow box | `content/world/environment.view.ts` — `followShadow` | The ±45 m box rides 18 m ahead of the camera, snapped to its own texel in light space so nothing crawls |
| The grass | `content/world/grass.view.ts` | Three instanced draws (near 120², mid 132², flowers 88² cells); every blade hashed from the ABSOLUTE lattice cell it stands in, planted on the height texture, lit with the terrain's normal, rooted in `groundAlbedo`'s green. Tufts from a three-wave field (height, density, outward splay), height zones on a 120 m noise, the ground's straw swathes and a 6 m hue drift, a forward curve, wind as a slow field + flutter + gust swell + a travelling one-way lean, sun back-scatter and a gust-coupled tip sheen, flowers with petal heads in patches. `Quality.grass` dials it |
| The press field | `content/world/press.view.ts` | Where the grass has been walked on: a 256² storage texture under the camera, snapped to its texels, that bodies stamp into and a compute decays each frame. A blade reads press and push direction in one tap; trails stay down behind a walker. Ported from the snake's `GrassPressField`, flattened onto the ground and moved onto compute |
| The scatter | `content/world/scatter.ts`, `content/scenery/{tree,rock}/` | One hash per grid cell → a round tree, a pine, a bush or a rock, off the plaza, the shells and the steep. A grove field makes dense stands and open meadow out of one `keep`; trees grow bigger in a stand; rocks favour slopes; canopy tints slide between three greens. Fixed entities drawn by the existing pools |
| The studio | `site/studio/world/terrain-panel.ts`, `terrain-emit.ts`, `layers.ts`, `studio-write.ts` | A Terrain section: dials and stamps, stamps dragged on the gizmo and outlined on the ground, the ground re-spawned on every edit (~190 ms), and a second write target that replaces `terrain.ts` by keyed line |

## 3. Findings — what the screen said that the code could not

- **A drawn terrain that is counted and invisible.** `makeCelMaterial` dissolves
  through a per-instance `aFade` attribute and reads it unconditionally; a
  geometry without one feeds the alpha test zeros and every fragment is
  discarded. The first terrain drew 131k triangles per frame and showed the
  catch net 44 m below. Any geometry given the cel material carries `aFade`.
- **The mist hides the whole map from a studio camera.** From 330 m at noon
  the terrain is a flat fog-coloured square; relief only reads inside ~64 m or
  with `scene.fogNode` lifted (the plan view already does this). Judge shape
  with the fog off, colour with it on.
- **The first rim was a crumpled white wall.** Ridged noise at 50 m features
  with 14 m of amplitude and a 0.45 m/m climb read as spikes, and the altitude
  bleach turned all of it to snow. Half the height, features of 130 m, a
  0.16 climb and a bleach that starts at 34 m gave the soft ridge that ships.
- **The trimesh costs nothing per tick.** Headless, 200 walkers marked on the
  pawn: 1.27 ms/tick on the slab, 1.29 on the terrain (p95 1.76 vs 1.78).
  Boot is +120 ms (generation ~30, the BVH the rest). Rapier's per-tick
  share of the frame is unchanged by the ground's shape.
- **A filterable 32-bit float texture is optional in WebGPU**, so the grass
  reads four exact texels and does its own bilinear.
- **The grass floated.** The height reads were built as
  `textureLoad(node.value, …)`, which bakes the texture object it is handed —
  the 1×1 placeholder — into the shader; a rebind's `.value` swap never
  reached them, so every blade read height 0 and the whole field hung a
  storey over the low ground. Reads go through `node.load(…)`, whose clones
  follow the base node's value. The press field's ping-pong had the same
  flaw and would have read the texture being written every other frame.
- **The WebGPU renderer refuses `THREE.LineLoop`**, loudly, per frame. The
  studio's seed rings had used it since they were written and never showed
  the error because they default off; the stamp outlines default on and did.
  Closed outlines are a `Line` with the first point repeated.
- **Straw swathes read as painted lakes from the air** at gold, 80 % blend
  and a hard rim. Olive tan, 45 % on the ground, a wider rim and a rarer
  threshold made them dry patches.

## 4. What makes it read as BotW, held to

- Blades lit with the **terrain's** normal, never their own — the field is one
  surface under the cel bands.
- The ground colour under the grass **is** the blade's root colour, so blades
  thinning with distance land on the same green.
- One wind: the grass slides on the same accumulated `windPhase` the mist
  banks, the dust and the cloud shadows drift on.
- Nothing uniform: heights vary by blade, by tuft and by zone; colour by
  root height, by clump hue, by straw and by cloud; the wood by grove.
- Big soft forms, few materials, value shifts with altitude. No texture detail.
- The plaza stays the tarmac lot it was; the buildings did not move.

## 5. What is owed

**To eyes and hands.** The whole thing has been LOOKED at in the studio —
wide, at ground level, under `goldenhour` — and never played: the grass's
wind and its gust fronts in motion, the trail a running pawn and a walking
horde leave (pressed discs were seen under standing bodies; a trail decaying
has not been watched), the truck on a slope, a ragdoll on a hill, the wall run against a rock, the
get-up on a grade, the mist over the field at night, the shadow box's snap
while turning, and every mood but one. The day cycle over hills has not been
watched turning.

**To measurement.** No GPU number for the terrain, the grass, the press
compute or the scatter was taken on a healthy adapter — the session's
adapter reported `no timestamp-query` throughout. The grass is ~39k blades
and ~380k vertices a frame at HIGH; the press field is a 65k-texel compute
with a stamp loop; the scatter is a few hundred fixed prims in the shadow
pass. Take the standing readings before quoting any of it.

**Named, not built.** A far grass tier and terrain LOD rings (one draw is
fine at 512 m; a kilometre wants clipmap rings); a spawn occlusion test
(STATUS has carried "spawn visibility is a distance, not an occlusion test"
since the horde; hills make it urgent — a body walking down a slope is
visible above the mist at 92 m); cloud shadows on the SCATTER (the pools'
stock cel material has no hook for the mask; the ground and the grass have
it); water; biomes; tree impostors for the far scatter; editing the scatter
recipe in the studio; grass in the studio's neutral room; a `surface` per
stamp so the paved lot reports `tarmac` to tyres and bullets rather than the
terrain's `grass`.
