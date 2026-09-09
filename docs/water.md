# The water — a level the land is dug to

**Status: BUILT, four passes, 2026-09-09** — four pools in the field's
hollows with wobbled shorelines and rough beds, a sim that floats you and
routes the horde around the deep middle, a pawn that wades and swims the
bank's own tread and crawl, a wave field the bodies push, and a surface
shaded the way Breath of the Wild shades a lake — a LOWLAND one: murky,
weeded, carried by its mirror, with the bed seen through its first hand only.

The record is [ADR 0105](decisions/0105-the-water-is-a-level-not-a-mesh.md);
for the surface's second pass [ADR 0121](decisions/0121-the-water-mirrors-the-sky-and-the-shore-is-a-gradient.md);
and for the third [ADR 0127](decisions/0127-a-biome-owns-its-water-and-the-air-stops-thickening.md),
which moved the water's colour out of the shader into a BIOME palette and made
this world's pool a lowland one rather than a lagoon.

This doc is the research, the design and the findings — §6 is what the first
real frames said, §7 what was built from it, and §8 the pass that took the
beach out. Looked at in the studio and in the game on real hardware; the swim
was driven from the sim and watched in stills; **nothing has been played**
(see §5).

## 1. What BotW's water is, and what of it we wanted

Breath of the Wild's water is a handful of painterly claims, each of which
happens to be physically shaped. Read off the game and the analyses of it
(the foam material keys to the distance between the surface and the floor;
reflections are screen captures, delayed and spread over frames; nothing is
simulated):

| Claim | What it is on screen | What it is here |
|---|---|---|
| Depth is colour | The shelf is clear and teal, the middle a saturated blue you cannot see into | `absorb = 1 − e^(−depth·0.95)` on colour AND alpha, depth taken vertically off the height texture |
| The sky is in it | A soft mirror of the dome, stronger at a glance than a stare | Fresnel-weighted dome at the reflected direction, capped at 0.62, tinted 45% by the deep colour, leaning into the fog colour near the horizon |
| The sun sits on it | A broad glint and a scatter of twinkling points | `pow(R·sun, 260)` in the luminary's colour, and a thresholded fine noise inside `pow(R·sun, 6)` — both over the bloom threshold on purpose |
| The surface moves a little | Slow painterly ripples, no swell | Two 3D noises with time as the third axis, differenced into a normal, slope 0.075 — plus the WAVE FIELD's gradient (`ripple.view.ts`: the two-buffer wave equation on a 256² texture under the camera, pushed down where bodies move) |
| Foam says where the edge is | A broken white rim, lines moving inward, foam round anything in the water | A depth band under 0.16 m broken by noise, inward lines on `fract(depth·3 − t)`; a RING off the press field's gradient at a body's edge; a streaky trail from the press a body LEFT; a whitening on the wave field's crests |
| The bed shows through | Legs and stones bend under the surface, the deep swallows them | `viewportTexture` of the scene through a half-float framebuffer of our own, sampled through the rippled normal, bent by depth, absorbed toward the deep; opaque on that path, alpha-blended on the tier that skips the copy |
| Light on the bed | Bright cells in the shallows | Two ridged noises multiplied, cubed, fading with depth, by day, in the key's colour |
| Rain rings | Expanding circles when it rains | One per hashed cell, on `Look.wet` — `fall` is how fast the air comes down and ash falls too (§8) |
| Splash, wake, sound | A body throws spray, leaves a trail, plops | World-owned spray sprites and synthesized plop/swish off every root body at the surface |

Not wanted, and why: a planar reflection of the scene (the mist ends the
world at 40 m — it would reflect fog), vertex waves (a lake has none),
refraction distortion of the framebuffer (a copy per frame for an effect the
ripple normal already suggests), diving (BotW's camera never goes under and
neither does its player; ours can dip the camera, which the air answers).

## 2. The design — one line, six readers

A pool is one stamp line in `content/world/terrain.ts`:

```
{ kind: 'pool', shape: 'disc', x: -100, z: -62, r: 34, h: -4.2, depth: 3.4, skirt: 14, note: '…' }
```

`h` is the surface. `depth` is how far the basin is dug under it at the
centre. `wobble` (a fraction of the radius) warps the edge by a noise of the
position so the shore grows bays and points, and gives the bed a rougher
copy (`POOL_ROUGH`); the pool's FOOTPRINT — its liquid volume, its sheet,
what `waterLevelAt` reports — is the bounding disc, and the bank the warp
leaves above the level is dry by construction. The basin's profile (`poolFloorAt`): a rim `POOL_BANK` (0.3 m) above
the water at the stamp's edge, a `POOL_SHORE` (2 m) slope down to the
waterline, then a smoothstep bowl — whose flat start is the broad shallow
shelf that a body wades, the foam sits on and the horde can still cross.
Outside the edge the skirt blends the rim into the natural ground. A pool
must be held by its banks: `poolSpill` measures the worst height of the
surface over the ground past the skirt, and the recipe's test refuses any
positive number.

Six things read that line and nothing else:

1. **The sim** — `content/terrain/heightfield/entity.ts` makes one liquid
   volume per pool (`PartDef.liquid`, a fixed sensor cylinder or box whose
   top is `h`). The engine indexes them: `waterAt(x, z)`, buoyancy and drag
   on every solver-owned body, the flow raster's wade gate, the `liquids`
   ray option.
2. **The pawn** (`packages/body/src/pawn.ts`) — reads `ctx.waterAt` each
   tick: wading slows the walk and shortens the jump; past `SWIM_DEPTH` the
   swim branch holds the body at the surface and sets `AnimState.SWIM`. The
   POSE is the bank's `swimIdleLoop` and `swimFwdLoop`, crossfaded on speed
   through the pose-clip seam's `mode: 'swim'` (`pawn/swim-clips.view.ts`);
   the rig's swim move pitches the whole skeleton from a tread toward prone
   and lifts the root clear of the surface (`rig/states/swim.ts`), and the
   avatar's leg-length correction stands down while afloat.
3. **The walkers** (`zombie-brain.ts`) — wade at a trudge, never swim.
4. **The ground** (`terrain.view.ts`) — the pools ride to the shader as
   uniforms: the bed darkens with depth under the line, a wet band darkens
   the ground above it; the land map's `landAt` carries the reeds (moist)
   and the mud (bare) in its bytes.
5. **The grass** (`grass.view.ts`) — no blade under the surface, except a
   species that WADES: cattails stand in half a metre of water
   (`Ring.wades`), which is where a reed bed is.
6. **The surface** (`water.view.ts`) — a sheet per pool, the shading above.

And the placement rules: the scatter plants nothing under `h + 0.5`, the
Director and the sandbox place no body where the water is over 0.35 m deep.

## 3. Findings — what the screen said

- **The first foam ring was the whole shelf.** `FOAM_DEPTH` 0.42 over a
  smoothstep bowl whose first metres are all under 0.4 m deep painted a solid
  white band round every pool — a bathtub. At 0.16 m and a higher noise
  threshold the rim breaks into the lace BotW draws.
- **A pale sky mirrored straight is milk.** At a grazing angle the fresnel
  went to 0.85 of a noon horizon and the mere read as a white disc from the
  studio. Two changes: the cap dropped to 0.62, and the mirror is TINTED by
  the deep colour at 45% — BotW's lakes stay blue from every angle because
  their mirror is coloured glass.
- **The mud bank was a crater.** A 0.5 m mud strip plus a 3 m dry shore plus
  a 0.9 m wet band painted a grey ring four metres wide round the pond. The
  mud strip is 0.25 m and 0.6 rather than 0.7 bare, the shore 2 m; the grass
  now comes within a stride of the water.
- **Caustics at full strength on the shelf are white.** 0.5 of the key added
  to a shelf that is already pale through 0.3 alpha washed the near shore
  out; 0.28 keeps the cells readable and the bed a colour.
- **The band's grade bar bit.** The pond as first placed put a 0.39 m/m edge
  on its north skirt where the field already climbed; `terrain.test.ts`
  holds the horde band under 0.35. A search over the west field for a
  placement with no spill and no grade over 0.3 found (−76, 6) — nearer the
  lot than the basin the eye picked, and better for it: it is the first
  water you see from the plaza's edge.
- **Three pools spilled on the first numbers.** The natural ground past a
  skirt is lower than the mean under a pool more often than not; every level
  went down 0.5–1.1 m, and `poolSpill` is now a readout in the studio and a
  refusal in the test.
- **The sim only ticks while the tab is visible** (the standing trap): the
  swim was verified by stepping the world from the page — 240 steps put the
  pawn at `h − SWIM_SINK` exactly, `animState` 9, vertical velocity 1e-6 —
  and the frame was captured after.
- **The first wake was a white disc with rings moving the wrong way.** It was
  painted off the press field — a body's footprint turned to foam, rings as
  a sine of the press — and a press value has no physics in it. The wave
  field replaces the rings; the press keeps the ring at the body's edge (its
  gradient) and the trail behind (the press it left; the plateau under a
  resting body stays clear). The wave sources are movement-only: a push under
  a resting body integrated into a 0.4 m standing dent that the refraction
  read as a white disc.
- **The crawl showed as a head.** Measured on the rig at a 0.28 m lift: pelvis
  6 cm under the surface, chest at the line, head 4 cm over. 0.42 m puts the
  hips a hand over. And the avatar sat 0.19 m lower still: its leg-length
  correction (feet where the prim's are) assumes a body standing on its legs,
  and had been carved out for ragdoll, seated and hanging but not for afloat.
- **The bank's clips were measured before they were wired.** The tread's root
  pitches 1° (an upright body, legs bicycling, arms sculling 58–76° wide);
  the crawl's 85–89°, with a slight back-arch and the head up ~50°. So the
  lean is the rig's, by speed, and the clips carry everything above it.
- **A pool near the lot sinks the lot.** A later stamp wins inside a flatten's
  skirt, and the pond as first placed lowered the tarmac's west edge 0.44 m.
  A pool now stays clear of the plaza's skirt, and `poolSpill` plus the
  band's grade bar are searched together before a placement is written.
- **A stepped sim defeats the rig's velocity.** Driving the swim by stepping
  the world from the page leaves the rig's smoothed velocity near zero, so
  the prone blend never rises in a captured frame; the crawl's lay-out was
  verified by pinning the blend for a frame and reading the bone heights.
- **Streams are the next stamp, not this one.** A channel is a polyline with
  a level per point, a ribbon sheet, a flow direction along its tangent and
  one liquid box per segment; every seam here (the recipe line, the liquid
  volume, `waterLevelAt`, the sheet) takes it without changing shape.

## 4. Numbers

| What | Value | Why |
|---|---|---|
| `LIQUID_BUOYANCY` | 1.15 × weight | a floater settles with 87% of its bound sphere under; nothing rockets out |
| `LIQUID_DRAG` / spin | 2.2 / 3 per s | a plunge stops in half a second, a bob dies out |
| `FLOW_MAX_WADE` | 1.2 m | chest-deep on the canonical body: shallows open, middle closed |
| `SWIM_DEPTH` / `SWIM_SINK` | 1.15 / 0.62 m | a hair under the gate; 0.62 measured off drawn BONES against the waterline (ADR 0121) — at 0.35 half a metre of body stood out of the water |
| `SWIM_SPEED` / sprint | 2.6 / 4 m/s | under a walk, under a run — water is the slow way round |
| `WADE_SLOW` / `WADE_JUMP_CUT` | 0.55 / 0.5 | at swim depth, half the walk and half the jump are gone |
| `ABSORB` | 0.95 /m | 0.35 m keeps 70% of the bed, 2.5 m a tenth |
| `ALPHA_SHALLOW` / deep | 0.3 / 0.94 | glass-clear water reads as no water |
| `REFLECT_MAX` / `REFLECT_TINT` | 0.62 / 0.45 | see §3 |
| `RIPPLE_GAIN` / wave `SPEED` / `DAMP` | 2.2 / 1.4 m/s / 0.988 per step | rings die over ~2 s; the normal's clamp is ±0.35 |
| `PUSH_PER_MS` / `PLUNGE_PER_MS` | 0.0014 / 0.004 m per step | movement-only sources; see §3 |
| `SWIM_PITCH_TREAD` / `PRONE` / `SWIM_LIFT` | 0.1 / 1.42 rad / 0.53 m | the measured clips' lean, a hair short of flat; the lift is `SWIM_SINK`'s PAIR and was measured with it |
| `Ring.wades` (cattail) | 0.5 m | a reed bed stands in water |
| GPU at HIGH, mere and swimmer in frame | 3.3–4.0 ms vs 3.2 turned away | the water costs about half a millisecond |
| pools | mere r32 w0.24 h−4.2 d3.4 · pond r11 w0.15 h−2 d1.7 · tarn r20 w0.26 h−3.65 d2.3 · shallows r22 w0.3 h−3.5 d1.3 | the mere swims, the shallows ford, the pond is seen from the lot |

## 5. What is owed

**To hands.** Nobody has walked into a pool, felt the slowdown, hopped out
onto a bank, or driven the truck into the mere. The swim's spring and blend
were judged from a stepped sim and stills. The wake behind a real wader, the
spray's rate and the plop's level are unheard.

**To eyes.** The underwater air (`drown` in `environment.view.ts`) has been
read, never seen — the camera has not dipped under. Rain rings have been
built and not watched (no rain mood was up). The night sparkle by moonlight,
`bloodmoon`, `neon`, `ashfall` and `blackout` over water: unlooked-at. The
crawl was seen with its blend pinned, from behind and low; the tread-to-crawl
transition, the wave field's rings behind a real runner and the foam trail
have not been watched in motion.

**Named, not built.** Streams and waterfalls (§3); lily pads on the surface
(a lattice ring planted at the level rather than the ground); a planar
reflection on HIGH (`reflector()` at a third of the resolution, if the mist
ever thins); a weapon held out of the water while swimming (BotW sheathes;
we drop the wield flag); the camera's grade underwater beyond the mist
override; a `water` surface tag for tyres (the truck rolls on the bed
today); wading sounds for the horde at scale (one voice per body would be
too many; a shared near-field loop is the shape).

## 6. Second look, 2026-09-07 — what the frames said

Looked at on a real GPU (nvidia/ampere, HIGH and LOW) at noon, dusk and
`bloodmoon`, from the mere's east bank at 8 m, the pond's shore at 1.4 m,
and the mere's west bank looking into the dusk sun. Stills only; nothing
played, no milliseconds. The dusk frame looking INTO the sun already reads
as Breath of the Wild's water — a scattered glint path, purple-shadowed
ripples, sparkles, reeds in silhouette. Every other angle and hour did not,
and the causes are in the shader, not the idea:

| Seen | Cause |
|---|---|
| The lake is the MIST's colour, not the sky's — grey milk at noon, a pink plane at dusk from above, indistinguishable from the ground under `bloodmoon` | `REFLECT_MIST_Y` (0.32) leans the mirror into `fogColor` for any reflected ray under ~19°, and from a bank every reflected ray is that low; `REFLECT_MAX` 0.62 then makes that 60 % of the pixel at grazing angles; the post mist fogs it again because every pool sits in the lowest ground, under `mistHeight`. Tuned at night, where fog and sky agree. |
| No shelf→deep gradient: the 2 m shelf and the middle are one blue | On the FULL graph the shallow body is `scene × SEEN_TINT` — the olive bed through a teal cast — which after a 50 % pale mirror equals `DEEP`. `SHALLOW` is unused on that path. BotW's shelf is a SATURATED emerald band. |
| The shore foam is a solid white ribbon with hard edges | `band` is 1 at the line, `FOAM_FROM` 0.42 passes most of the noise, and `opacity = max(alpha, foam·0.95)` makes it opaque white; the inward lines are buried under it. |
| Glint and sparkle exist only inside the sun's lobe; at noon from a bank, nothing | `GLINT_POW` 260 and `SPARKLE_LOBE` 6 are physically honest. BotW's day water carries a broad glitter field regardless of where the sun is. |
| Ripples read as isotropic noise blobs | Time is the noise's third axis; no wind direction in the shape. |
| The body ignores the light level (inferred, not framed: `blackout` will glow) | `MeshBasicNodeMaterial`, unlit; the body is a constant hex leaning 30 % into `sky`. `keyI`/`fillI` never reach it. |
| Nothing on the bank is in the water | No scene reflection — "fog reflected in fog" was true at night; at noon the far bank is 30–60 m off and crisp in every frame. |
| No shadows on the surface | `receiveShadow` false, unlit. |
| LOW and HIGH look the same from 8 m | The FULL spend (the drawing-buffer copy, 13 more noises) buys refraction and fine ripple detail that do not read at distance; everything that WOULD read there is ALU. |
| A hard horizontal mist band cuts every lake's far shore | Not the water's: `mistHeight` against a basin. Named because it dominates the lake frames. |
| Harsh polygons and hard lines where water meets land | The grid is `cell: 2`; the basin's rim is `POOL_BANK` 0.3 m over `POOL_SHORE` 2 m — ONE cell, at the grid's Nyquist, so the rim is a jagged ring of triangles. The FULL sheet is opaque with `SEEN_TINT` at depth 0, so the sheet–terrain intersection is an aliased line along triangle edges; the ground's bed↔wet step is 13 cm (`smoothstep(−0.08, 0.05)`), a second hard line. |

What to do, in order (all in `content/`, no framework edits):

1. **Tuning pass, free.** Mirror the SKY, not the fog: clamp the reflected
   ray to ≥ ~12° elevation before `skyAt`, `REFLECT_MIST_Y` → ~0.08,
   `REFLECT_MAX` → ~0.45, `REFLECT_TINT` → ~0.6. A three-stop body
   (bed-through → `SHALLOW` → `DEEP`, scene dominant only in the first
   ~0.3 m). Foam dissolved by depth (`noise − depth/FOAM_DEPTH`),
   `FOAM_FROM` → ~0.6, alpha → ~0.8, a sparse wider second band, tinted
   toward the fill not the key. `SPARKLE_LOBE` → ~2 with a `day × keyI`
   floor, plus a broad smoothstep-hardened spec lobe. Ripple noise
   stretched ~2.5× along the wind and advected by `windPhase`; ripple
   strength falling with distance.
2. **A lit body.** `body × (fill + key·day)` off the same `LookUniforms`
   the grass reads — what makes the lake dark at `blackout`, red-lit under
   `bloodmoon`, gold at `goldenhour`.
3. **The edge.** Fade the sheet to exactly the scene over the first
   ~0.15 m of depth (tint → white, mirror → 0), so the intersection is a
   gradient rather than a line; widen and noise the ground's bed↔wet step to
   ~0.4 m; widen `POOL_SHORE` to 4–6 m and lower `POOL_BANK` so the rim
   spans two or three cells (a recipe change: CONTENT re-stamp and the
   `terrain.test.ts` pins move with it).
4. **Shadows on the surface**, MEDIUM+: one `shadow(keyLight)` tap,
   darkening the body and killing the sparkle.
5. **A planar reflection on HIGH**: `reflector()` at ¼ resolution with the
   virtual camera's `layers` set to terrain + scatter + sky (no bodies, no
   grass), normal-distorted, behind a NEW `Quality` field — `water` is
   documented as fragment cost only and this is a pass. Measure it at a
   station in one sitting before it stays.
6. Smaller: cancel the refracted offset where the height sampler at the
   offset UV is above the level (the depth-free version of the reference's
   check); caustics multiplied into the shelf band, not only the refracted
   scene; a one-time press-field stamp for static rocks at the waterline.
7. **Move the `pool` station.** It stands inside a cattail bed and sees the
   pond through reeds. The mere from its east bank at 8 m
   (`[-54, 4, -62]`, yaw π/2, pitch −0.42, absolute) fills the frame.

The reference studied for this pass is norio/three-stylized-water (r185,
TSL; a port of Uber Stylized Water). Take: the composition discipline (base
→ caustics → intersection → shoreline → foam, THEN refraction by the layered
alpha, THEN reflection by fresnel, THEN specular, THEN shadow), the
intersection foam's dissolve, the hardened stylised specular, normals fading
with distance, reflection distortion, the refraction depth check. Leave: its
depth-buffer shoreline (impossible under MSAA here and worse than the height
texture), `depthWrite: false` (ours writes depth for the mist and the DoF),
Gerstner waves, texture assets.

## 7. Third pass, 2026-09-07 — what §6 became

Built the same day as the look, as [ADR 0121](decisions/0121-the-water-mirrors-the-sky-and-the-shore-is-a-gradient.md)
(the surface, the shore, the tier field) and [ADR 0120](decisions/0120-a-rock-is-stood-on-where-it-is-seen.md)
(the rocks, which the same frames indicted). What changed, against §6's list:

| §6 said | What is in the tree |
|---|---|
| The lake mirrors the fog | The reflected ray is lifted to `REFLECT_MIN_Y` before it samples the dome; the mist lean is gone from the mirror; `REFLECT_MAX` 0.45, `REFLECT_TINT` 0.6 |
| No shelf→deep gradient | Three stops: the bed through the first hand, `SHALLOW` over the shelf (now actually used on the refracting graphs), `DEEP` past `DEEP_FROM` |
| A foam ribbon | Lace: the noise's pass mark rises with depth, lines under it, flecks beyond, tinted toward the dome, dimmed with the mood |
| Glint only in the sun's lobe | `SPARKLE_FLOOR` puts a share of the sparkle over the whole surface by day; a broad hardened lobe joins the tight glint; both scale with the key |
| Isotropic ripples | Stretched ×2.4 along `WIND_DIR`, drifting with `windPhase`; slope fades to a third past 60 m |
| The body ignores the mood | `setLight(keyI, fillI)` from `applyLook`; the body is an albedo under `LIT_*`; the key's shadow darkens it on MEDIUM+ |
| Nothing on the bank is in the water | `Quality.waterReflect` on HIGH: a `reflector()` at a quarter of the buffer seeing `REFLECT_LAYER` (ground, trees, rocks), mixed into the mirror at 0.7 and bent by the ripple normal |
| No shadows on the surface | `shadow(sun)` on the FULL and PLANAR graphs |
| Harsh polygons at the line | The sheet fades in from exactly the scene over `EDGE_FADE`; the ground's bed↔wet step is a wobbled ±0.2 m with a silt mottle; `POOL_BANK` 0.12 over `POOL_SHORE` 3 |
| Cheap and full look alike from 8 m | The cheap graph took every ALU change (the ramp, the lift, the lace, the lit body, the wind); what it still lacks is the copy, the caustics, the sparkle and the shadow |
| The `pool` station stood in reeds | It stands on the mere's east bank at 8 m, absolute |

And what §6 did not ask for but the same frames did: **lily pads** on the pools
whose stamp says `lilies` (the pond, the tarn, the mere; never the ford), a
species OF the surface on the grass pipeline — its stem the depth, its pad at
the level, bobbing on the wave field, a flower on one pad in four; **fish
shadows** cruising each pool's shelf, drawn before the sheets so the copy bends
them; **leaves** drifting down the wind and returning upwind when they beach;
and the **dragonflies and mayflies** now gated on the water's own level rather
than the land map's guess at it.

**Owed, still.** Everything in §5 (nothing has been played), plus: the planar
pass's cost on a healthy adapter; whether `PLANAR_MIX` 0.7 reads as a
reflection or as a second picture; the lily pads' bob and the fish in motion
(both built, neither watched moving); the pebbles' density against a real
meadow; `blackout`, `neon` and `ashfall` over the new surface.

### The same day, from the frames: the pads and the swim

**The pads were on the bottom — because their STEMS were.** The lily was built
on the plant vocabulary's stem-plus-parts shape, and `PlantMesh.stem()` draws
the stalk: a 1 cm ribbon from the bed to the surface, five hundred of them in a
pond, which from any angle reads as a green mat ON THE BED. The pads themselves
were at the surface the whole time. The lily has NO stem geometry now — a real
pad's stalk is a thread nobody sees — and the pad is a `pad` dish built on
`tube`'s (azimuth, radius) grid: a notch cut to the centre (the one feature that
tells a pad from a coin), five radial veins, a rim that lifts, a size that
varies per plant, one pad in eight bronzed, and a five-petal bloom on one in
five that collapses into the pad's centre on the rest. It takes the WATER's
normal rather than the bed's, tilted by the wave field's gradient.

Two other things the frames said about it: a floating species must pay none of
the sward's base (the slope break, the tuft patches, the clump weight) or a pool
gets four pads; and what keeps a pond from being paved is the DRIFT, not the
depth — a lily grows in up to about two metres.

**The swimmer was ON the water rather than in it.** Measured with `boneWorldOf`
against the waterline in the mere, at the shipped `SWIM_SINK` 0.35: the capsule
top stood half a metre proud and the rig's prone lift put the drawn body 16 cm
clear of the surface. `SWIM_SINK` is 0.62 now and `SWIM_LIFT` 0.53, and the pair
was set from bones rather than arithmetic:

| | treading | prone (crawl) |
|---|---|---|
| pelvis | −0.55 | −0.11 |
| chest | −0.21 | −0.07 |
| neck | +0.02 | −0.07 |
| head | +0.09 | −0.06 |
| foot | −1.37 | +0.01 |

Treading: shoulders at the line, neck and head clear. Prone: the back breaks
the surface, the hips ride just under, a foot breaks behind. The rig also adds
what a spring at a fixed depth cannot — a slow BOB, strongest treading, and the
crawl's ROLL about the swimming axis, because a body that does not roll reads
as a plank being towed. Neither is in the sim: the sim's height is what the
camera and the collider ride.

**Not verified:** none of this has been played. The bob and the roll were built
and never watched in motion; the crawl was read with its prone blend pinned, as
ADR 0105's own findings had to be.

### The pads, again — and the real reason

The stem fix above was right and did not finish the job: the pads themselves
were on the bed. `waterLevel` walked the pool uniforms in a `Loop` whose count
is a uniform with an `If` inside, and that construct answered correctly in the
COMPUTE stage (the placement gate) and in the FRAGMENT stage (the ground's
waterline) but returned "no water" in the VERTEX stage — where a floating plant
asks how deep the water is. Every pad clamped to its 0.05 m floor and sat five
centimetres off the bottom, under a surface the same function was drawing
correctly ten metres away. `waterLevel` and `liliesAt` are unrolled over
`MAX_POOLS` now, masked rather than branched, so one function means one thing in
every stage.

Worth keeping for the next time something is placed from a vertex shader: four
plausible causes were tested and rejected first (the press field, the wave-field
bob, alpha-to-coverage under MSAA, draw order against the sheets). The test that
actually settled it was colouring the pad by its own height — a pond whose depth
runs 0.2 to 1.7 m came out one flat colour, which can only mean the height is a
constant.

## 8. Third look, 2026-09-09 — the water belongs to a biome

Reported as reading like "a beach", and it does. Looked at on a real GPU
(nvidia/ampere, HIGH) at noon, dusk, night, `bloodmoon` and `ashfall`, from
the air over the mere, from its east bank at eye height, and from the pond's
reed bed. The record is [ADR 0127](decisions/0127-a-biome-owns-its-water-and-the-air-stops-thickening.md);
this section is what the frames said and what was built from it the same day.

### What the frames said

| Seen | Cause |
|---|---|
| From the air at noon the mere is a **Caribbean atoll in an English meadow** — a saturated cyan ring round a sapphire middle | Not the hexes, the ABSORPTION. `ABSORB` 0.95/m still shows a two-metre shelf's floor, so the bright `SHALLOW 0x3ec4b4` survived all the way out to the drop and painted the ring. `DEEP 0x1a4f95` is an OCEAN blue — a colour that comes from pure water's absorption spectrum over tens of metres, which a 3.4 m pond never accumulates |
| Nothing outside `water.view.ts` could change it | Every colour the water and the GROUND are was a module constant in the shader that draws it. "What does a marsh look like" had no answer that was not an edit to a shader |
| Under `bloodmoon` the lake is **grey-cyan under a red moon**; under `ashfall` its shelf is the one saturated thing in a dead frame | The body took `setLight(keyI, fillI)` — two scalars. The ground and the grass have read `keyColor`/`shadeTint` since ADR 0098; the water never did, and `shadeTint` was not read at all |
| At dusk from a mid vantage the mere is a **pale lavender plate** | §7's `REFLECT_MIN_Y` lifts every reflected ray into the hot dome band, and `REFLECT_TINT` 0.6 tints it by the deep normalised — which at dusk is already violet from its own `sky` lean, so the tint stopped holding the water blue |
| **95 % fog at twenty metres of water** at noon, standing on the mere's own bank — against 4 % at the same distance on the plaza | `MIST_FLOOR` is the plaza and σ grows exponentially below it with no bound. The pools are the lowest ground in the world by construction, so the mere's surface carries 9.1× the plaza's extinction at noon; under `e^(−τ²)` that is not "foggier", it is gone. Every colour decision about the water was being made about a surface the air had already erased |
| Under `ashfall`, a perfect **hexagonal lattice of identical rings** over every pool | The rain rings fire on `Look.fall`; the only mood that had ever fallen was ASH. And `hash()` in TSL opens with `seed.toUint()`, which WGSL does not define usefully for a negative float — every cell at a pool (all four are at negative coordinates) hashed to the same seed, so every ring got the same centre and the same phase |
| At a low sun a **hard-edged parallelogram** lies across the mere | The key's shadow box is ±45 m in LIGHT space, so its boundary projects as a skewed quad, and a lake is the one big flat untextured surface in the game for it to land on. Verified by widening the box live, at which point it vanished |
| The near shelf reads as a bathtub floor and the surface has no wind in it | No scum, no weed, and the ripple noise is stretched along the wind but the SURFACE has no direction — every real pond has slicks where the bank shelters it and streaks where it does not |

### What was built

- **`content/world/palette.view.ts`** — the biome as data, `ground` and
  `water`, in `mood.view.ts`'s shape. The rule: a field is in the palette if a
  different biome would answer it differently, and stays in the shader if it is
  about how the thing is drawn. **`absorb` is the identity and the hex is the
  residue** — a lagoon and a peat pool differ far more in how many metres you
  can see through them than in any colour.
- **The meadow's water is eutrophic**: 1.9/m, a dull olive shelf over a
  near-black green deep, the depth ramp taking saturation and value AWAY
  instead of adding them, and the picture carried by the mirror
  (`reflectMax` 0.6, `reflectTint` 0.3) — which is what a pond is. You do not
  see water, you see the sky lying on it.
- **`skyLean` is a palette field.** At the old 0.3 a saturated turquoise stays
  turquoise; a near-neutral dark body has no hue to defend, and the first cut
  of this palette came out slate BLUE from the air because 30 % of a noon sky
  WAS its hue. 0.1 here.
- **A mood lights and may tint it**: `tint()` off the `LookUniforms` the water
  already had (the key's hue where the key is winning, the shade's where it is
  not), plus `Look.waterTint`/`waterMix` for the four looks that are not a
  time of day.
- **`MIST_THICKEST` = 2** in `mist.view.ts` — the layer stops thickening below
  the floor. One clamp bound, no new branch. Twenty metres of water at noon
  goes 95 % → 28 % fog; the far bank of the mere stays gone, which is what a
  misty valley looks like. Measured first: raising the pools was the cheaper
  fix and `poolSpill` refuses it (+0.80 m for the mere, **0.00** for the tarn
  and the shallows).
- **The rain rings ring, and only under rain**: `Look.fall` splits into
  `fall` (speed), `fallSize` (how much a mote grows with it) and `wet` (is it
  water), the cell id is biased positive, half the cells are dropped so the
  lattice cannot re-form, and a **`downpour`** mood exists to fire them.
- **The shadow tap fades at the map's edge**, measured in the map's own space
  through `light.shadow.matrix`. A world-space radius from the focus was the
  first cut and never fired — the box is ±half in LIGHT space about a focus at
  the CAMERA's height, so a low sun spends most of the budget on the vertical
  offset.
- **Scum, weed and wind lanes.** An algal film on the shallows (one noise, ON
  the surface so it does not reflect — that is what makes it a mat); dark
  ragged weed beds drawn as the BED going dark rather than as geometry; and
  bands of ripple and calm along the wind, modulating the ripple's SLOPE
  because a slick is flat, not still.

### Owed, still

Everything in §5 — **nothing has been played.** Plus, specific to this pass:

- **The shadow box's edge is still on the LAND.** The ground receives its
  shadow through `MeshToonNodeMaterial`'s built-in lighting, where three does
  `frustumTest.select(shadowNode, 1)` — a hard step no content-side node can
  reach. A cascade is the real fix and is in PLAN.
- `neon` and `blackout` were looked at and neither is a water problem.
  `blackout`'s mere is a near-black plate with a faint sheen, which is what
  that mood is for; `neon`'s is the black mirror with magenta lying on it that
  `waterTint` was added to get — but the mood's own AIR swamps the frame
  (`mistGlow` toward a horizon that is already the brightest thing in the
  file), and that is the mood's to answer, not the water's.
- The `downpour` mood has been framed and never played, and it is the only
  look in the file whose whole point is motion.
- Milliseconds: nothing was measured. The surface gained two noises on the
  cheap graph (the lane, the scum) and three on the full one.
- The scum's colour and coverage were set from two frames at noon; the wind
  lanes have not been seen moving.
