# The landscape — a world that rises out of the mist

**Status: BUILT, third pass, 2026-09-02** — the terrain, its view, the
grass, the scatter and the studio editor landed on `dhin` in five commits;
a review pass took the meadow from a uniform lawn to tufts, zones, straw,
flowers, a trample field and cloud shade, porting what the snake's grass had
learned; a third pass gave the world a LAND MAP (forest, wet, bare, bloom)
that ground, grass and scatter all read, dirt tracks, reeds, petal flowers,
mushrooms, better trees and rocks, a far grass ring, and a day sky. A FOURTH pass
(2026-09-03) rebuilt the grass onto the GPU and gave it clumps
([ADR 0098](decisions/0098-a-clump-is-a-denser-part-of-a-sward.md)), and a
FIFTH turned the field into a plant VOCABULARY — eight species in drifts,
bracken in the wood, cattails in the wet, thistles on the tracks, a grown
mushroom and a plaza that is losing to its own cracks
([ADR 0099](decisions/0099-a-drift-is-one-species-not-four.md)). The
record is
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
| The land map | `content/terrain/kit.ts` — `landAt`, `landMap` | Four fields over the height grid, a byte each: `forest` (stands and their litter), `moist` (the wet lowland), `bare` (worn ground round the lot, patches, and the tracks a ridged noise draws), `bloom` (flowers). ONE definition: the scatter places by it in the sim; the ground colours by it and the grass grows by it in the view, through an RGBA8 texture |
| The def | `content/terrain/heightfield/entity.ts` | `terrain`: the ground plus the catch net. The recipe arrives as spawn PARAMS — the folder is copy-portable and does not know which world it stands in |
| The palette | `content/world/palette.view.ts` | THE BIOME AS DATA ([ADR 0127](decisions/0127-a-biome-owns-its-water-and-the-air-stops-thickening.md)) — every colour the ground and the water ARE, plus the numbers inseparable from them (a pool's absorption per metre, how far the bed darkens). Read by `terrain.view.ts` and `water.view.ts` and by nobody else, so a second environment is a second literal rather than an edit to two shaders. No `three` in it; `.view.ts` so a colour is not sim state |
| The view | `content/world/terrain.view.ts` | One mesh over the collider's own triangles, smooth grid normals, the cel material; colour is three noises, a slope break to rock, a wet cooler green in the lowest field, sparse straw swathes, an altitude bleach, cloud shadows drifting on the wind, and the plaza painted as the tarmac the slab was. Exposes a height texture and the look's handles (sun, cloud cover, day, wind phase) for the grass |
| The shadow box | `content/world/environment.view.ts` — `followShadow` | The ±45 m box rides 18 m ahead of the camera, snapped to its own texel in light space so nothing crawls. It HAS an edge, and a low sun projects it as a skewed quad: the water fades its own tap out there (ADR 0127), the ground cannot — three's `frustumTest` is a hard step inside `MeshToonNodeMaterial`. A cascade is the fix; PLAN carries it |
| The grass | `content/world/grass.view.ts` | GPU-DRIVEN since [ADR 0098](decisions/0098-a-clump-is-a-denser-part-of-a-sward.md): a compute walks each ring's lattice (360² near at 0.15 m, 360² mid at 0.30, 346² far at 0.55, 88² flowers), decides the blade lives, culls it to the camera's cone, and `atomicAdd`s it a slot in a record texture that drives a `drawIndexedIndirect`. Every blade is still hashed from the ABSOLUTE cell it stands in, planted on the height texture, lit with the terrain's normal and rooted in `groundAlbedo`'s green. CLUMPS at 0.9 m (a jittered Voronoi that pulls roots together and shares height, facing and hue) under the 8–10 m tuft swell, height zones on a 120 m noise, straw swathes, a forward curve, wind as a slow field + flutter + gust swell + a travelling one-way lean, canopy occlusion by depth-in-metres × local cover, back-scatter and sheen in the KEY's colour, flowers with petal heads in patches. `Quality.grass` × the Grass settings row dials it |
| The press field | `content/world/press.view.ts` | Where the grass has been walked on: a 256² storage texture under the camera, snapped to its texels, that bodies stamp into and a compute decays each frame. A blade reads press and push direction in one tap; trails stay down behind a walker. Ported from the snake's `GrassPressField`, flattened onto the ground and moved onto compute |
| The plants | `content/world/plants.view.ts` | WHAT GROWS ([ADR 0099](decisions/0099-a-drift-is-one-species-not-four.md)): eight species as geometry builders and node graphs, each a STEM plus parts hung on it in the stem's own frame. Four placement rules — stem, sweep (a cantilevered leaf or petal), disc (a floret, a four-vertex diamond) and tube (a surface of revolution) — cover a daisy, an umbel, a spike, a clover head, a bracken frond, a cattail and a thistle in 40–80 vertices each — and, since ADRs 0120/0121, a PEBBLE (a rigid lump on bare ground and the shore, thousands with no collider) and a LILY (a species OF the water: its stem the depth, its pad at the level, bobbing on the wave field, a flower on one pad in four, on the pools whose stamp says `lilies`). Foliage is the ground's colour; petals are a constant the DRIFT picks; light is the key's |
| The scatter | `content/world/scatter.ts`, `content/scenery/{tree,rock,mushroom}/` | One hash per grid cell, kept by what the land map wants there: a stand keeps most cells as trees and grows them bigger, with mushrooms (a clump of two, red/brown/pale, sensors) in its litter and bushes at its edge; bare dry ground keeps rocks and the odd dead tree; open meadow keeps few of anything; a rock in a green meadow needs a slope or a four-in-nine reason. Since ADR 0120 a boulder is bigger on a slope or bare ground (to 3.2 m), grows one to three satellites as placements of their own, and a finer STONES pass (`spacing / 2.2`, `ScatterRecipe.stones`) salts dirt, slopes and the strip above a shore with small stones — 752 rocks where there were 165. A tree or rock carries a `seed`; a rock near water carries `wet` |
| The grown tree | `content/scenery/tree/view.ts` over the `ModelSkin.make` seam | Branches by space colonisation (attractors fill the crown, nodes grow toward their mean, a tropism leans growth up), radii by Murray's pipe model from the twigs down, tubes with a joint overrun; leaves as a few hundred rounded cards per tree shaded with the CROWN's surface normal — the foliage trick that turns cards into a lit volume under the cel ramp — lighter at the top, darker inside, each with its own hue lot and sway phase. Four kinds (round, pine, bush, dead), twelve archetypes each, grown once and shared; the sim keeps a trunk and a crown sensor |
| The cragged rock | `content/scenery/rock/shape.ts` (the shape, sim domain), `entity.ts` (one convex hull per stone), `view.ts` (the skin) | Since [ADR 0120](decisions/0120-a-rock-is-stood-on-where-it-is-seen.md) ONE function grows the shape for both halves: its own icosphere pushed by two octaves of the kit's coherent noise (blocky shoulders, fine crag), squashed, turned with `dSin`/`dCos`, cut flat underneath, bedded — and the collider is a hull over exactly the drawn points, so what you stand on is what you see (the old sphere put its top half a metre over a boulder). Four stone palettes by tint band, facets lit by how they face up and by hollow-versus-knob, a noise-gated moss cap, lichen on the sides, a wet foot near a level; 80 faces a stone, 180 over 1.2 m; twelve archetypes per band and detail, shared |
| The procedural skin | `ModelSkin.make` (`packages/client/src/def.ts`, `render/models.ts`) | A model skin built from the spawn params instead of loaded from a file — the same binder, the same hide-the-prims contract. `render/pools.ts` now lets a hidden FIXED prim's zero write land (and its restore): fixed bodies were skipped outright and every tree stood inside its own collider spheres |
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
- **The land map came back transposed.** The height grid is column-major
  (texel x runs along world z), and the height reads index it that way; the
  land texture was laid out the same but sampled by (x, z), so every field
  the view read was the sim's mirrored across the diagonal — flowers grew
  where the sim had put a stand. `landSample` samples (z, x).
- **Three quarters of the field's vertex work was on blades that did not
  exist.** 79,028 instances and 917k vertices a frame put ~19,000 blades on
  the ground, ~8,100 of them ever in front of the camera — a square window
  over a circular ring, a density mask that halves what is left, and no view
  cull on a field that casts no shadow and is therefore drawn for one camera.
  The compute + indirect rebuild draws 29,787 blades for 311k vertices, at
  five times the near-field density. ADR 0098 has the table.
- **Nothing varied the meadow between 0.4 m and 8 m** — the band a clump
  lives in. Tufts are 8–10 m, patches 40 m, the land map 29–91 m, and below
  that only an uncorrelated per-cell hash. That gap IS the "uniform, too
  separated" read.
- **Clumps that fall to zero read as islands on bald earth.** A clump is a
  denser part of a sward, not a plant on its own; the falloff runs to a floor
  and the bare ground comes from bald clumps and the macro patch instead.
- **The mid ring at 7.7 cells/m² read as mown ground behind a meadow.** Screen
  blade density goes as ρ·d², so a ring twice as far out may be four times
  thinner — and the step across a handover is the thing to hold, which
  `grass.test.ts` now does.
- **Blades that taper to a point read as thorns** once the density is high
  enough to see them up close. `TIP_WIDTH` keeps 14% of the base width.
- **`atomicStore` does not compile in r185.** Every atomic is emitted as an
  expression and `atomicStore` is the one WGSL atomic that returns nothing;
  `atomicAnd(…, 0)` does the same job and compiles.
- **A part scaled by its plant's height is a bug waiting for a tall plant.**
  The field multiplies height by four noises; an umbel that drew the long
  straw came out 2.5 m tall carrying a floret the size of a dinner plate.
  Parts are metres, and `vigour` caps how much of the field's opinion a
  non-grass species takes.
- **`r3` is the aliveness roll**, so every plant that exists has drawn a low
  one. Used for anything else it is a heavily biased number — it read as
  "four flowers in five have gone over" and bleached the whole meadow.
- **A quad cannot be tapered into a lozenge**: all four vertices are at its
  ends, so pinching them pinches the whole thing into a bar. A spike of those
  reads as a row of signposts. A floret is a four-vertex DIAMOND.
- **A cap profile that reaches full width two fifths of the way out is a
  drum.** Sine out and cosine up is a dome by construction.
- **Bracken with five long pinnae reads as reeds** — the read is the fringed
  outline, not the count.
- **A ring that shrinks its blades draws a line.** The first cross-fade
  scaled every blade to nothing at a ring's edge, and the eye read the band
  of short grass round the camera as a circle. Rings now hand over by
  dropping blades at random over ten metres with one height distribution
  throughout, and a far ring of single quads carries to the mist.
- **The forest field was a twelfth of the ground.** At the first lift the
  stands covered 8 % and the scatter came out 82 trees to 87 rocks; lifting
  the field's noise a third made a wood.
- **A skin over a fixed prim did not hide it.** `PrimPools.frame` skipped
  fixed bodies before the hidden write, so the trunk and crown spheres stood
  inside every grown tree. The skip now lets a pending hide and a restore
  through — the only two writes a fixed body ever needs after its first.
- **The trees floated.** A model skin is bound to the def's ROOT PART, and a
  trunk collider's body sits at the trunk's CENTRE — half a trunk up. A tree
  grown from its own base at y = 0 therefore hung 2.6 m in the air (2.9 for
  a pine), which shipped and was spotted from a frame. A `make` authors in
  the root part's frame, so both meshes are lowered by `treeRootY`, and the
  unit shapes moved into `entity.ts` for the view to import — a view may
  read its own folder's sim file; only the reverse is forbidden. Pinned by
  `site/test/scenery-models.test.ts`, which measures where the drawn base
  lands relative to the entity's origin.

## 4. What makes it read as BotW, held to

- Blades lit with the **terrain's** normal, never their own — the field is one
  surface under the cel bands.
- The ground colour under the grass **is** the blade's root colour, so blades
  thinning with distance land on the same green.
- One wind: the grass slides on the same accumulated `windPhase` the mist
  banks, the dust and the cloud shadows drift on.
- Nothing uniform: heights vary by blade, by tuft, by zone and by moisture;
  colour by root height, by clump hue, by straw, by the forest floor and by
  cloud; the wood by stand; the ground by dirt track, patch and litter.
- A broken sky at noon. The day had been authored as a flat overcast on the
  argument that a picnic sky makes zombies funny; a meadow under a grey lid
  reads as dead ground, and the dread now lives in the mist and the wood.
  Noon, morning and afternoon got blue overhead, half cover, a warm key and
  the saturation greens need. The mist numbers are untouched.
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
adapter reported `no timestamp-query` throughout. The grass is ~79k
instances (22k near blades of 16 vertices, 32k mid of 8, 16k far of 4, 8k
flowers of 30) — ~720k vertices a frame at HIGH; the press field is a
65k-texel compute with a stamp loop; the scatter is ~380 grown or cragged
skins, ~3–6k triangles a tree and ~150 a rock, each its own draw (two for a
tree) and in the shadow pass too — roughly 1.5 M triangles and 700 draws
before shadows. That is the one to measure first.

**Named, not built.** (The far grass tier and a grass quality row landed in
ADR 0098, and WATER in ADR 0105 — [docs/water.md](water.md); what is left of
that list is here.) Tree LOD (a grown tree is ~3–6k triangles and ~380
of them draw individually, twice with shadows; impostors or a far card past
the mist are the levers); terrain LOD rings (one draw is fine at 512 m; a
kilometre wants clipmap rings); a spawn occlusion test
(STATUS has carried "spawn visibility is a distance, not an occlusion test"
since the horde; hills make it urgent — a body walking down a slope is
visible above the mist at 92 m); cloud shadows on the SCATTER (the pools'
stock cel material has no hook for the mask; the ground and the grass have
it); the canopy term on the GROUND (ADR 0098 names why it was
left); a fat blade record, which would take the per-vertex setup down to
per-blade; more than one biome — the land map is the seam for a second
(a scrub or a marsh is another set of fields and another scatter table);
tree impostors for the far scatter; editing the scatter and land recipes in
the studio; grass in the studio's neutral room; a `surface` per stamp so the
paved lot reports `tarmac` to tyres and bullets rather than the terrain's
`grass`; the other moods (goldenhour, downpour, bloodmoon, ashfall, neon,
blackout) looked at over the meadow, which only deadlight's day,
goldenhour, and — over the water only — bloodmoon, ashfall and downpour
have been.
