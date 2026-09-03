# 0099 — A drift is one species, not four

**Status:** accepted, 2026-09-03 (branch `dhin`). Content only:
`content/world/plants.view.ts` (new), `grass.view.ts` (the ring table becomes
a species table), `terrain.view.ts` (cracks and moss on the tarmac),
`content/scenery/mushroom/` (a procedural `view.ts`, and a def cut from five
prims to two sensors), `scatter.ts` (a mushroom seed), `manifest.client.ts`.
**A CONTENT re-stamp was needed** — `409132a65c8b545d` — because the mushroom
def and the scatter are sim domain. Goldens untouched: the stage harness
still spawns the flat `ground`. `site/test/plants.test.ts` pins the
vocabulary. Extends [ADR 0098](0098-a-clump-is-a-denser-part-of-a-sward.md);
[docs/landscape.md](../landscape.md) carries the design.

## Context

After ADR 0098 the grass was good and everything else growing in the bowl was
not. Measured and counted:

1. **Three small plant kinds, one shape each**, and two of the three were
   placeholders. The flower was a stem, five flat petals and a centre quad;
   the mushroom was the only scenery folder with no `view.ts` at all — five
   raw prims with a **sphere** for a cap, which is exactly the ball on a stick
   it read as. The tree and the rock got procedural skins in 0094; the
   mushroom did not.

2. **The flower head was built in WORLD axes.** `dirA = vec3(cos, 0, sin)`
   fanned the petals in the horizontal plane whatever the stem was doing, so a
   stem leaning in the wind carried a head still lying flat to the sky.

3. **Every flower rolled its own colour** from four with its own hash. A patch
   of a hundred was a hundred independent coin flips — an even mix, everywhere,
   forever. Real meadows do not mix; they come in DRIFTS.

4. **Flowers were nearly absent anyway.** Sampled over the map off the plaza,
   the `bloom` field is above 0.5 on **half a percent** of the ground, and the
   flower ring was gated on it alone.

5. **"Reeds" were not a plant.** Where `moist > 0.68` a grass blade got 1.1×
   taller, a bit narrower and a different green. The wettest ground in the
   world had recoloured grass on it and nothing else.

6. **The tarmac ended at a crisp three-metre kerb**, as though somebody had
   mowed it last week — on a plaza the whole game is premised on people having
   abandoned.

## Decision

### A drift is one species

The variety problem was never count, it was distribution — the clump field's
argument from 0098, one level up, for KINDS instead of blades. Two fractal
noises: `driftKind` at 17 m picks which species owns a patch, `driftLot` at
11 m picks its colour. The four meadow archetypes are four RINGS, each gated
to its own band of the kind field, so in any given drift three of the four
produce almost nothing and the draw is nearly free. The compute is the cost,
and a 128² lattice is 16k threads.

Only rings that partition a habitat pay for it: `Ring.drift` is a flag, and
the three big sward rings never build the noises at all.

**Bands are soft-edged**, so at a boundary neither species is fully on — which
is what a real drift edge looks like. And adjacency in the field IS adjacency
on the ground, so the band order is an artistic choice rather than an
arbitrary one.

### One stem, and four rules for building on it

`plants.view.ts` is the vocabulary. Every species is the grass field's own
stem — which already bends, presses flat and blows about — plus parts hung on
it IN THE STEM'S FRAME, which is finding 2's fix. A vertex says which rule
places it (`position.z`) and carries an angle, an attach point and a
parameter (`aPart`). Four rules cover everything built so far: STEM, SWEEP (a
cantilevered leaf or petal), DISC (a floret) and TUBE (a surface of
revolution). The tag test is built in JS, so a fern's compiled shader contains
no floret code.

Eight species: **blade** (three ring LODs), **disc**, **umbel**, **spike** and
**globe** for the meadow, **fern** for the wood, **cattail** for the wet, and
**thistle** for worn ground. Each is about twenty lines and one geometry call,
40–80 vertices.

### Colour: foliage from the ground, flowers from a drift, light from the key

The 0098 discipline extended. A stem, a leaf and a bract are `groundAlbedo`
deepened and pulled toward leaf green, so a plant sits in the field it grows
in and follows every mood without being told. A petal is the one legitimate
constant — a buttercup is yellow on any soil — but it is a constant chosen by
the DRIFT. The palette is chalky on purpose: a saturated primary reads as
plastic under a cel ramp and is the one thing on a plant that cannot follow a
mood.

`bloom` now says where flowers are THICK and `BLOOM_FLOOR` says how thinly
they are scattered everywhere else, which is also the truer statement: a
meadow is not flowerless between its drifts.

### The plaza is losing

`crackAt` is `1 − |noise|` thresholded — the standard way to draw a winding
line rather than a blob — and both the ground and the grass read it. Moss
follows the joints because that is where the water sits, grass comes up
through the splits at `CRACK_GRASS` and stays short, and one ring of
willowherb is gated on the paved SDF's own FADE BAND, which is a place no
other plant in the table can be told about. It draws a soft green line round
the lot.

One fractal noise for the cracks, deliberately: it is evaluated per fragment
across the whole screen and most of those fragments are nowhere near the lot.

### A mushroom is a cluster

The third procedural skin. Three things make a mushroom read as one, and a
sphere has none of them: an **inrolled rim** (a cap is a dome whose edge
curls back UNDER itself, and that undercut is the whole silhouette),
**gills** (visible far more often than you would think, because a mushroom is
knee-high and a camera is not), and a **swollen leaning base**. Three to
seven caps from one seed with a size hierarchy and one shared lean — fungi
fruit in groups off one mycelium, and a single specimen reads as a prop.

The def drops from five sensor prims to two. Five colliders standing in for
two drawn caps was a mismatch before the drawn cluster grew to seven.

## Consequences

**Measured on hardware**, eye height over open meadow at `deadlight`, read
back off the indirect buffers:

| | after 0098 | after this |
|---|---|---|
| species in the field | 1 | **8** |
| rings (indirect draws) | 4 | **11** |
| plants drawn | 29,787 | **30,647** |
| vertices / frame | 311,512 | **336,546** |
| compute threads | 386,660 | ~463,000 |

**Seven new species for 8% more vertices**, because they are gated to
habitats: the fern ring produces nothing outside a wood, the cattail nothing
outside the lowland, and three of the four meadow archetypes nothing outside
their drift. The frame is still a third of the 917k the field cost before
0098.

### What was found by LOOKING, and could not have been found otherwise

Five, and every one of them passed the type-checker first:

- **A part scaled by its plant's height is a bug waiting for a tall plant.**
  The field multiplies height by a zone noise, a clump lot, a swell and
  moisture; an umbel that drew the long straw came out 2.5 m tall carrying a
  floret the size of a dinner plate. Parts are METRES now, with `rel: true`
  for the few that genuinely scale, and `vigour` caps how much of the field's
  opinion a non-grass species takes.
- **`r3` is the aliveness roll.** Every plant that exists drew an r3 below its
  own `want`, so using it for anything else samples a heavily biased number —
  it read as "four flowers in five have gone over", and the whole meadow came
  up bleached. There is an `r5` now.
- **A quad cannot be tapered into a lozenge.** All four of its vertices are at
  its ends, so pinching the ends pinches the whole thing: the spike's florets
  came out as flat horizontal bars, and a spike of them reads as a signpost. A
  floret is a four-vertex DIAMOND.
- **A cap profile of `sin(u·1.62)^0.8` out and `1 − u^1.8` up is a drum** — it
  reaches full width two fifths of the way out and then falls off a cliff.
  Sine out and cosine up is a dome by construction.
- **Bracken with five long pinnae reads as reeds.** The read is the fringed
  outline, not the count; six pairs of short ones read as bracken.

And two things fixed because a frame showed them: ferns standing in the mud of
the plaza's worn skirt (the forest field is high beside it — the gate takes
`bare` off now), and a thistle brush at `LILAC` reading as a white asterisk
from above, which is the angle a player mostly sees one from.

### Found in the review pass, by reading rather than by looking

- **A threshold was standing in for a rule.** Back-scatter was gated on
  `tilt > 0.4` — a proxy for "is this foliage or a petal" that happened to
  deny the FERN its glow, which is the one species on the list most obviously
  made of thin translucent leaves. It is an explicit `Plant.glow` now, and a
  test pins which species have it.
- **A floret's size wobbled with its tilt.** `mix(dir, up, tilt)` between two
  orthogonal unit vectors is up to 30% short in the middle, so `size` stopped
  meaning metres. Normalised.
- **Five of the twenty context fields were dead** — `flat`, `right`, `r1`,
  `r2` and `r3`, computed and handed to every species for nothing. Removing
  `r3` is also a guard: it is the aliveness roll, and offering it invites the
  bug it already caused once.
- The three blade LODs, the spent-flower mix and the habitat context were each
  written out more than once; the attach frame was rebuilt by every rule that
  hangs off it (twice on a daisy, four times on a thistle) and is now built
  once per species. The mushroom's stem dropped from a cap's fourteen sides to
  eight, which is a rock's worth of triangles back on a clump of four.

### Not done, with reasons

- **Shelf fungus on trunks and dead wood.** Named in the options as free
  variety and still true; it wants an understanding of the grown tree's trunk
  geometry that this change did not need.
- **The rim.** Beyond every grass ring at 128–236 m, so it is an albedo
  question, and a separate one.
- **Bluebell drifts, rush tussocks, iris, plantain rosettes, dead stalks.**
  The vocabulary now makes each of these about twenty lines. They were left
  out to keep this landable, not because they are hard.

### And it has not been PLAYED

Everything above is a still or a number. Eight species blowing in one wind,
the trail a runner leaves through a drift of clover, a horde coming through
bracken, and whether a meadow with flowers in it still reads as somewhere
dangerous are all open.
