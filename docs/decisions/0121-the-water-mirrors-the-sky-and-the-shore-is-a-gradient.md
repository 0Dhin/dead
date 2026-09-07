# 0121 — The water mirrors the sky, and the shore is a gradient

**Status:** accepted, 2026-09-07. Branch `dhin`. The second pass over
[ADR 0105](0105-the-water-is-a-level-not-a-mesh.md)'s surface; the frames that
prompted it and the full list of findings are [docs/water.md §6](../water.md).
**Where:** `content/world/water.view.ts` (the three graphs), `quality.view.ts`
(`waterReflect`), `terrain.view.ts` (the line on the ground, `REFLECT_LAYER`),
`content/terrain/kit.ts` (`POOL_BANK`/`POOL_SHORE`), `content/scenery/kit.view.ts`
(`REFLECT_LAYER`) and the tree and rock skins that join it, `environment.view.ts`
(the key light and the mood's intensities handed to the water), `probe.view.ts`
(the `pool` station).
**Pinned by:** `site/test/water-tiers.test.ts` (three graphs; the copy only in the
two that refract, the reflector only in the one that reflects; every sheet
depth-writes), `quality.test.ts` (the new boolean, monotone, capped on a phone),
`terrain.test.ts` (the pinned sample moved with the shore). **A CONTENT re-stamp was
needed** — the basin profile is sim code.

## Context

Looked at on a real GPU at noon, dusk and under `bloodmoon`, the water read as the
mist's colour from every bank: grey milk at noon, a pink plane at dusk from above,
indistinguishable from the ground under a red moon. The one angle that read as
Breath of the Wild's water was looking into a low sun. `docs/water.md §6` has the
table; the causes that matter here:

- The mirror leaned into `fogColor` for any reflected ray under ~19° — and from a
  bank every reflected ray grazes the horizon. Tuned at night, where the fog and
  the sky agree; by day the horizon is haze.
- The body was a constant hex on an unlit material, so `blackout` and noon painted
  the same blue.
- The FULL sheet was opaque at the line, so a flat plane cut a 2 m grid along
  triangle edges and drew the polygon; the ground's bed↔wet step was 13 cm; the
  basin's rim was 0.3 m over 2 m — one cell of the grid — and came out as a jagged
  ring.
- Nothing on the bank was in the water. "Fog reflected in fog" was the argument
  against a planar reflection, and it held at night; at noon the far bank is 30–60 m
  off and crisp.

## Decision

**The reflected ray is lifted before it samples the dome** (`REFLECT_MIN_Y`): the
mirror is the sky's band, never the horizon's haze. The mist's lean is gone from the
mirror; the post mist fogs the sheet like everything else, once. The cap dropped to
0.45 and the tint rose to 0.6 — coloured glass, so a pale sky is never milk.

**The body is lit.** `LIT_FLOOR + LIT_FILL·fill + LIT_KEY·key·day`, capped: noon
lands at 1.14, the shipped night at 0.36, `blackout` at 0.31. The mood's intensities
reach the water through `setLight`, driven from `applyLook` beside the wind. On the
tiers that cast, the key's shadow darkens the body and kills the glint and sparkle
(`shadow(sun)`, one tap).

**Three stops, not two**: the bed seen through the first hand of water, a saturated
shelf, the deep — with the shelf colour actually used on the refracting graph, where
it never was. Foam is a lace that is dense at the line and dissolves outward, lines
across it, flecks beyond, tinted toward the dome and dimmed with the mood. Sparkles
live over the whole surface by day (`SPARKLE_FLOOR`) rather than only in the sun's
lobe, and a broad hardened lobe joins the tight glint. The ripple noise is stretched
along the wind and drifts with `windPhase`; its slope fades with distance.

**The edge is a gradient.** Over `EDGE_FADE` (0.18 m) of depth the sheet fades in
from exactly the scene — the refracting graphs' colour is `mix(scene, surface, edge)`
with the bend cancelled at the line, the alpha graph's alpha is scaled by it. The
ground's bed↔wet step became a wobbled ±0.2 m with a silt mottle. The basin's rim
is 0.12 m over 3 m. None of these makes the grid finer; together they leave nothing
crisp for the eye to trace the polygon with.

**A planar reflection on HIGH, behind its own field.** `Quality.waterReflect` — a
boolean, because it is a PASS (the scene rendered again from under the plane at a
quarter of the buffer) and `water` is documented as fragment cost only; a dial that
quietly bought a second scene render would have been the tier work's own lesson
forgotten. Capped off on a tight machine. One reflector, its plane at the level of
the pool nearest the camera each frame; its virtual camera sees `REFLECT_LAYER` only
— the ground and the trees. Not the rocks (the first probe put seven hundred stones
into the mirrored pass at the `wood` station — 1619 draws against 974 — for a
reflection of pebbles), not the bodies (every instanced pool is `frustumCulled =
false` and would resubmit the whole horde), not the grass, not the sheets. The layer constant lives in `content/scenery/kit.view.ts` because an entity
folder may import that kit and not `content/world` (P1).

**Three materials, one worn.** A node that is built costs whether or not it is read
— the viewport copy copies, a reflector renders — so CHEAP, FULL and PLANAR are three
complete graphs compiled at boot and `setTier` assigns one. The test walks the
ladder and asks each graph what it contains.

**The `pool` station moved** to the mere's east bank at 8 m: the old one stood in a
cattail bed and saw the pond through reeds, and a station that is not looking at
its subject measures nothing (docs/performance.md).

## Consequences

- `Quality` gained a key, so `quality.test.ts`'s key set grew; OFF…MEDIUM say
  `false`, HIGH `true`, `capForDevice` clamps it with the froxel.
- `makeWater` takes the key light as an optional seventh argument; the headless
  rigs pass none and build no shadow node.
- The reflected render carries the scene's fog node but not the post mist, so the
  planar term leans into `fogColor` with the fragment's distance
  (`PLANAR_FOG_*`) — a compromise, named.
- The CONTENT stamp moved with `POOL_BANK`/`POOL_SHORE`, and `terrain.test.ts`'s
  sample at (0, −110) with it, as it did when the shallows were dug.
- `WIND_DIR` is exported from `grass.view.ts`; the ripples are drawn along the
  grass's wind rather than a second constant that agrees until it does not.
- Still owed: every number here was judged from stills at one hour each and
  nothing was played (RULES C2/C3); the planar pass's cost is unmeasured on a
  healthy adapter; `blackout`, `neon` and `ashfall` over water are still unlooked-at.

## Postscript, same day — the pads and the swimmer, from the frames

Two reports against the first cut, both right, both fixed here rather than in a
new ADR because they are this pass's own loose ends.

**"The lily pads are on the bottom."** Reported twice, and it was TWO faults —
the second only found because the first fix did not satisfy the report.

*The stalks.* The species was built stem-plus-parts like every other plant, so
`PlantMesh.stem()` drew a 1 cm × 1.7 m ribbon from bed to surface, five hundred
to a pond: a green mat on the bed. The lily carries no stem geometry now (a real
pad's stalk is a thread nobody sees), and the pad is a proper `pad` dish — a
notch to the centre, radial veins, a lifted rim, per-plant size, a bloom on one
in five — taking the WATER's normal tilted by the wave field rather than the
bed's.

*And the pads themselves, which really were on the bottom.* `waterLevel` walked
the pool uniforms in a `Loop` whose count is a uniform, with an `If` inside. That
evaluated correctly in a COMPUTE shader (which is why the placement gate agreed
there was water there) and in a FRAGMENT one (which is why the ground's own
waterline was right) — and came back as "no water" in a VERTEX shader, which is
the stage a pad asks how deep the water is. Every pad clamped to its 0.05 m floor
and sat five centimetres off the bed. It is unrolled over `MAX_POOLS` now, with a
mask instead of a branch, so it means the same thing in every stage; `liliesAt`
went the same way for the same reason.

**How it was found, because the route matters more than the answer here.** Four
things were wrong-but-plausible and all four were tested and rejected: the press
field shortening the stem, the wave-field bob sinking the root, alpha-to-coverage
under MSAA, and draw ordering against the sheets (making the pads transparent so
they drew after the water made them vanish outright — which was itself the clue
that they were UNDER it). What settled it was colouring the pad by its own `h`:
a uniform green across a pond whose depth runs 0.2 to 1.7 m says `h` is a
constant, and the only constant it could be was the floor.

Two placement lessons came with it: a floating species must pay none of the
sward's `base` — the slope break and tuft patches are statements about GROUND —
and it must be immune to the press, which is a SHORTENING and would sink a pad
rather than lie it down.

**"The swimmer should be more in the water."** Also right, and measurable:
`boneWorldOf` against the waterline put the treading head 0.09 over and the
PRONE body 0.16 over — a swimmer skating on the surface. `SWIM_SINK` 0.35 → 0.62
and the rig's `SWIM_LIFT` 0.42 → 0.53, both read off bones (the table is
[docs/water.md §7](../water.md)); treading now sits shoulders-at-the-line and
the crawl's back breaks the surface. The two are a PAIR — the sim's float depth
and the rig's prone lift — and `SWIM_HOP` grew with them, because deeper afloat
is further to climb out of. The rig also gained the two beats a fixed-depth
spring cannot have: a bob, strongest treading, and the crawl's roll.
