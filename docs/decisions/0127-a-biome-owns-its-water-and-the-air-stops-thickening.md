# 0127 — A biome owns its water, and the air stops thickening

**Status:** accepted, 2026-09-09. Branch `dhin`. The third pass over
[ADR 0105](0105-the-water-is-a-level-not-a-mesh.md)'s surface, after
[ADR 0121](0121-the-water-mirrors-the-sky-and-the-shore-is-a-gradient.md); the
frames that prompted it and the full findings are
[docs/water.md §8](../water.md).
**Where:** `content/world/palette.view.ts` (new — the biome as data),
`terrain.view.ts` and `water.view.ts` (which read it), `mist.view.ts`
(`MIST_THICKEST`), `mood.view.ts` (`waterTint`/`waterMix`, `wet`, `fallSize`,
the `downpour` mood), `environment.view.ts` (the new handles and the shadow
matrix), `dust.view.ts` (`setFall`'s second argument).
**Pinned by:** `site/test/palette.test.ts` (new), `mood.test.ts` (the wet/dry
split, the moods that state a water), `water.test.ts` (the rain cell ids, the
handles), `post.test.ts` (the layer's new bottom, and the horde still cloaked).
**No CONTENT re-stamp** — every file here is view-side, which is why the
palette is `palette.view.ts` and not `palette.ts`.

## Context

The water was reported as reading like "a beach", and the frames agreed
immediately: from the air at noon the mere is a Caribbean atoll dropped in an
English meadow — a saturated cyan ring round a sapphire middle. Four things
turned out to be behind it, and only the first is the one that was reported.

**1. The palette was a lagoon's, and it was welded shut.** `SHALLOW 0x3ec4b4`
over `DEEP 0x1a4f95` at `ABSORB` 0.95/m. The hexes are the smaller half of
that: at 0.95/m a two-metre shelf still shows its floor, so the bright shallow
survives all the way out to the drop and paints the ring. Hyrule's lakes are
that clear because Hyrule is a fantasy-tropical place. And none of it could be
changed from outside `water.view.ts` — the whole surface palette of this world
(the greens, the rock, the bed, the water) was module constants in the two
shaders that draw them, so "what does a marsh look like" had no answer that
was not an edit to a shader.

**2. A mood could not reach the water.** Everything else in the world has read
`keyColor` and `shadeTint` since [ADR 0098](0098-a-clump-is-a-denser-part-of-a-sward.md);
the water took `setLight(keyI, fillI)` — two **scalars**. Under `bloodmoon`
the mere stayed grey-cyan while every other surface went red; under `ashfall`
its shelf was the one saturated thing left in a fully desaturated frame.

**3. The pools sit in five to nine times the plaza's fog, so none of this was
visible anyway.** `MIST_FLOOR` is the plaza (y = 0) and `σ` grows exponentially
below it with no bound. The pools are the lowest ground in the world *by
construction* — water collects in hollows — so the mere's surface at −4.2 m
carries `e^(4.2/1.9)` = 9.1× the plaza's extinction at noon, and under
`e^(−τ²)` that is not "foggier", it is gone: **95 % fog at twenty metres of
water, against 4 % at the same distance on the plaza.** Measured, and
`poolSpill` says the pools cannot be raised out of it — the mere has 0.8 m of
bank over it and the tarn and the shallows have none.

**4. Two artifacts the frames found on the way.** Under `ashfall` every pool
was covered in a perfect hexagonal lattice of identical rings: the rain rings
fire on `Look.fall`, the only mood that has ever fallen is ASH, and `hash()`
in TSL opens with `seed.toUint()` — which WGSL does not define usefully for a
negative float, so every cell at a pool (all of them are at negative
coordinates) hashed to the same seed, centre and phase. And at a low sun a
hard-edged parallelogram lay across the mere: the key's shadow box has an
edge, and a lake is the one big flat untextured surface in the game for it to
land on. Both verified live — the second by widening the box until it vanished.

## Decision

**The biome is data (`content/world/palette.view.ts`).** A `Palette` is a
`ground` block and a `water` block, in the shape `mood.view.ts` already argues
for at length: a look written as literals at the point of use is fine while
there is one and becomes a diff nobody can read the moment there are two. The
rule for what belongs in it — a field is in the palette if a different biome
would answer it differently, and stays in the shader if it is about how the
thing is drawn. So `absorb` is in it and the ripple's scale is not, because
**"what colour is this water" is not the question**: a lagoon and a peat pool
differ far more in how many metres you can see through them than in any hex.
It is a module constant, the way `TERRAIN` is, and it is `.view.ts` so a
colour is not sim state.

**The meadow's water is eutrophic.** `absorb` 1.9/m, `deepFrom` 0.15, a dull
olive shelf over a near-black green deep, a yellow-green cast on the bed seen
through it, a dirty-cream wrack line instead of surf. The depth ramp's JOB is
inverted: it used to add saturation and swing the hue from cyan to blue, which
is an *ocean's* behaviour and comes from pure water's absorption spectrum over
tens of metres a 3.4 m pond never accumulates. It now takes saturation and
value away — so the picture is carried by the MIRROR (`reflectMax` 0.6,
`reflectTint` 0.3), which is what a pond actually looks like: you do not see
water, you see the sky lying on it.

**The mood lights the water like everything else**, off the `LookUniforms` it
already had, plus a `waterTint`/`waterMix` pair for the looks that are not a
time of day — the third such pair in the file and, on the argument the other
two make, the last one it should need.

**The layer stops thickening below the floor (`MIST_THICKEST` = 2).** The
exponent already saturated ABOVE the floor as a tripwire; below it, it now
saturates as a *look decision*, at twice the floor's density. It is one clamp
bound and no new branch, because `mistTau` already saturates the two HEIGHTS
and takes Δ from the saturated pair — a ray with both ends under the cap falls
through its own level branch to the constant-σ answer.

**`Look.fall` splits into `fall` + `fallSize` + `wet`**, which its own comment
named as the right moment ("driving rain is fast and THIN"), and a `downpour`
mood makes all three live — including the rain rings, which had been built in
ADR 0105 and never had a look that could fire them.

## Consequences

- **A second environment is a second literal.** Not a shader edit, not a fork
  — and the ground came with the water, because the ground was equally stuck
  and a second biome needs both. A world with two *different* waters in it (a
  mere and a peat bog) is the next step and wants the water block on a
  per-pool uniform, which is `TerrainStamp.lilies`' shape; deliberately not
  paid for until something needs it.
- **The valley is thinner at the clear hours, and that is the bill.** The cap
  sits `ln(2)·MIST_SHAPE` = 0.51 of `mistHeight` below the floor, so 1.3 m
  down at noon and 3.5 m under `blackout` — it bites hardest exactly where the
  air is thinnest, which is the right way round. Every guarantee holds:
  `mistFactor` at the five pinned distances does not move a digit (they are
  quoted at the plaza, where no cap applies), a body on the field at 92 m is
  100 % fog at every hour and at 60 m is 94–100 %, and the ONE number that
  moves is a body's feet at 40 m at noon, 97 % → 73 %. Legs you can half see
  at forty metres on the clearest hour of the day is a better picture than a
  body dissolving at the ankle.
- **The shadow box's edge is fixed on the water and not on the land.** The
  water fades its own tap out in the map's own space
  (`light.shadow.matrix`, the transform `froxel.view.ts` already marches with
  and the one three's `ShadowNode` frustum-tests). The ground receives its
  shadow through `MeshToonNodeMaterial`'s built-in lighting, where three does
  `frustumTest.select(shadowNode, 1)` — a hard step nothing content-side can
  reach. So a low sun still draws that parallelogram on the *grass*, where it
  is masked by texture and by the fog, and no longer on the lake, where it was
  not. The real fix is a cascade; it is in PLAN.
- **A seventh mood, and it goes on the END.** The settings strip already
  degrades to the narrow value-plus-dots shape when the cells get tight
  (ADR 0122), so nothing in the UI had to change — but the row stores the
  player's choice as an INDEX into `MOOD_IDS`, so inserting `downpour` beside
  `ashfall` where it belongs by subject turned a stored `bloodmoon` into a
  rainstorm. Caught on a real profile, and `mood.test.ts` pins the prefix now.
- **`setFall` takes two arguments.** The only caller is `applyLook`.

## Alternatives considered

**Raise the pools instead of capping the air.** Measured first, because it is
the cheaper change and it is pure data: the highest non-spilling level is
+0.80 m for the mere, +0.40 for the pond, and **0.00** for the tarn and the
shallows. They are already at the top of what their banks hold. Even the
mere's 0.8 m would have left it at 6× the plaza.

**Lower `MIST_FLOOR` to the field's own base (−3) and re-author the
densities.** Keeps the valley exactly as thick as it is and gives the pools
five times less fog — but it makes the plaza five times CLEARER than it is
today, and the plaza is where every mood in the file was tuned and where the
game is played. A cap moves one end of the curve; this moves the whole world's
reference.

**A per-pool water palette now.** Costs a `MAX_POOLS` walk per fragment for
the colour, or a material per palette (three graphs each, all warmed). Nothing
in this world has two kinds of water in it, and the seam takes it later
unchanged.

**Widen the shadow box so its edge leaves the frame.** ±45 m on a 4096 map is
2.2 cm/texel and `normalBias` is 4 cm; ±90 would be 4.4 cm/texel, past the
bias, and the comment in `defaultLights` records that coarse texels on the cel
bands' flat backdrop read as stripes. Trading shadow quality everywhere to
hide a seam is the wrong direction, and it is a framework file.

**Duckweed as a floating species on the grass pipeline**, the way the lily
pads are. A mat of duckweed is 3 cm across: it is a thousand instances nobody
can resolve, where one noise on a surface that is already being shaded says
the same thing for nothing. The pads earn their geometry because a pad has a
NOTCH and a bloom; scum has neither.
