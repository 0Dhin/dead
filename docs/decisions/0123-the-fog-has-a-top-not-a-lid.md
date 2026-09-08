# 0123 — The fog has a top, not a lid

**Status:** accepted, 2026-09-08 (branch `dhin`). Content: `content/world/mist.view.ts`
(new — the curve and the colour, one definition), `post.view.ts` (the fog
node), `froxel.view.ts` (the volume), `environment.view.ts` (the wiring),
`mood.view.ts` (two tints, the ashen air). Tests: `post.test.ts`,
`froxel.test.ts`, `mood.test.ts`. Render domain throughout: no CONTENT
re-stamp, no golden moved. Supersedes the curve in ADR 0084's phase 2 and
the `MIST_*` block that had lived in `post.view.ts` since the first night.

## Context

The fog is this game's one non-negotiable image — feet gone by 40 m, the
horde ring at 92 m arriving out of nothing — and it was built to be looked
at from the plaza. Looked at from anywhere else it fell apart. From ten
metres over the north rim, at golden hour, dusk and noon, the bowl was a
flat, uniformly bright slab with a razor-straight top at exactly 3.5 m and
the buildings standing in it like a flood; at ground level the same edge
printed as a horizontal line across the whole frame. Night and ashfall
survived only because there the fog and the sky were one colour.

`?gfx=low` — the analytic mist alone, no box march, no froxel — showed the
identical slab, which settled where the fault was. Three things in the
curve, none of them a tuning:

1. **The height term was a clip.** `b = max(H − y, 0)`: density strictly
   below 3.5 m, exactly zero above it. A plane.
2. **It was evaluated at the fragment, not along the ray.** A valley floor
   seen from the rim was fogged as if the camera stood in the valley; the
   skirt a metre above the lid was fogged as if there were no valley. The
   froxel integrated properly in range, and its range was 64 m — every
   vista was beyond it.
3. **One constant colour.** The horizon band, at every distance and every
   height, with a `dot⁴` glow. Fog took no gradient from depth or from the
   hollow, and at a hot horizon the tint that was meant to cool it was
   brighter than the band it came from, so the valley read as a lit plate.

## Decision

**The layer is a scale height, integrated along the ray, and still squared.**
`σ(y) = ρ·H·exp(−(y − floor)/(H·MIST_SHAPE))`, never zero; the optical depth from camera
to fragment is the closed-form integral of that along the ray; the
transmittance is `exp(−τ²)` with a second squared term for the distance
haze. The square is deliberate and unphysical: Beer-Lambert would fog the
plaza to hold the ring, and every mood's numbers were authored against the
curtain. `mistHeight` keeps its name and its numbers and changes its
meaning: the scale height, with the ground density the product `ρ·H`, so
the two pinned distances did not move (`post.test.ts`: 0.60 at 25 m, 0.91 at
40 m at the plaza). The head is held at the clipped curve's own value by
`MIST_SHAPE` — see the addendum, which is why that constant exists. The same
test now looks down from the rim: the hollow deep in fog, the knoll half in it, the
skirt nearly clear.

**One definition for both readers.** `mist.view.ts` holds the constants,
the plain-JS curve the tests pin, and the TSL pieces — the ray integral,
the bank field with its erosion octave, the hollow's shading, the glow's
phase — and the post's fog node and the froxel's inject both import them.
The froxel's extinction is the derivative of that curve along the cell's
own ray, so `froxel.test.ts`'s pin (level rays land on `mistFactor` within
2 %) still holds, now at heights above the old lid and out to 159 m.

**Two colours, mixed by share.** The distance haze fades to the sky's
horizon band, untinted, so the far rim meets the dome. The ground mist
takes the look's air (`fogColor`, the horizon toward `fogTint`), darkens
toward the dome's shade a scale height below the floor, and glows toward
the luminary through a normalised Henyey-Greenstein whose width is the
look's own `fogAnisotropy`. A fragment mixes the two by their shares of the
squared optical depth. The froxel colours its ambient per cell the same
way, at albedo 1, so the two halves meet at the far wall with no step.
`mood.test.ts` pins that no look's tint is brighter than its horizon; dawn
and nightfall's were, and ashfall now states `fogMix: 0` rather than
inheriting the hour's tint under an ash band.

**The volume reaches 160 m, with 80 slices.** The range grew 2.5× and the
slice count 1.25×, so the per-slice ratio is finer than it was: the near
air lost nothing and the bowl, the pools and the rim's lower slopes are
inside the volume — banks hang in the valley when it is looked down into.
Cost is froxel count, ~1.25× the 0.2 ms measured for ADR 0084; the new
number is owed.

**What the map already knew, the air now uses.** The key scatters under
the same cloud shade the meadow wears, cut twice as hard (`CLOUD_SHAFT`),
so shafts break as clouds cross. The pools' surfaces breathe wisps: a band
above each water level from the terrain's own pool uniforms, ragged by
their own noise, absorbing and scattering, driven by the hour (the mist
rises off water at night). This is phase 3's "local fog volumes" in the
form the map already had; an authored volume is the same registry with a
line in it.

**Under water, the product lerps.** The drown override used to raise the
lid to the camera; with a scale height it lerps `ρ·H` and `H` separately
and derives `ρ`, because lerping each toward its target sends their product
through a spike of fog at the waterline. The haze fades to the pool's
colour there too, not to the sky.

## Addendum, same day: the shape, and the horde that thinned out

The first cut used a plain `exp(-y/H)`, and it cost visibility where the game
can least afford it. The clipped curve fell LINEARLY to nothing at H, so at
head height it was 0.514 of the ground density; a plain exponential is 0.615
there. A zombie at 30-50 m is read by its head and shoulders against the sky,
and a tenth more fog across that band reads as fewer zombies — which is how it
was reported ("we only see like 2"), and the measurement agreed:

| body part at 40 m | shipped | first cut | now |
|---|---|---|---|
| feet | 0.92 | 0.80 | 0.75 |
| chest | 0.70 | 0.70 | 0.60 |
| head | **0.51** | **0.64** | **0.52** |

`MIST_SHAPE` (0.73) is the fix: the scale height is that fraction of the
authored `mistHeight`, which is the exponential passing through the clipped
curve's own value at head height. The ground density is untouched, both pinned
distances hold, and the top still has no lid — a quarter of the ground density
survives at H where the old curve was exactly zero. The feet and chest come out
a little CLEARER than shipped, which is the honest ray integral: from a
standing eye the sight-line to a body's feet crosses thinner air than the
old fragment-height model charged it for.

`post.test.ts` now pins the HEAD at 40 m rather than treating it as free.

## Consequences

- `mistHeight` means scale height everywhere it is read; a look that
  wants the old "waist-deep, nothing above" cannot have it, and should not.
- `MIST_FLOOR` (0, the plaza) is the layer's datum and a uniform. A bigger
  map with a different base sets it once; a map with regions wants a
  painted floor, which is named in PLAN and not built.
- The moods were NOT retuned beyond the two tints and the ashen air. Looked
  at from the rim and the field at golden hour and dusk on real hardware,
  the slab is gone and the fog follows the relief; the low-sun looks are
  still owed the hand-tuning PLAN already lists, now against a curve that
  has a top.
- Still owed: the froxel's compute time at the new grid; the pools' wisps
  and the cloud-cut shafts judged live at night; MEDIUM and LOW, which run
  the same curve through the analytic path alone, judged at the rim.
