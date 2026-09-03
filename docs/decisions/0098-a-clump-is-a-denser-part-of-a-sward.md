# 0098 — A clump is a denser part of a sward

**Status:** accepted, 2026-09-03 (branch `dhin`). Content only:
`content/world/grass.view.ts` (rebuilt), `terrain.view.ts` (two look
uniforms), `quality.view.ts` (the Grass row), `environment.view.ts` (the
wiring). No framework edit, no CONTENT re-stamp — the whole change is view
domain — and the goldens are untouched, because the stage harness still
spawns the flat `ground`. `site/test/grass.test.ts` pins the structural
half. Extends [ADR 0094](0094-the-land-rises-out-of-the-mist.md);
[docs/landscape.md](../landscape.md) carries the design.

## Context

The meadow ADR 0094 shipped read as **separated and uniform**, and measuring
it said why. Numbers from reading the code, then confirmed on hardware:

1. **The field drew 79,028 instances and 917k vertices a frame to put ~19,000
   blades on the ground, of which ~8,100 were ever in front of the camera** —
   24% instance utilisation. Three leaks, stacked: a square lattice window
   over a circular ring (a quarter of every ring's instances stand outside it
   and can never live), a density mask that kills about half of what is left,
   and no view culling at all. A dead blade still paid its whole vertex
   shader — `h = base.mul(alive)` collapses it to a point, which is a
   degenerate triangle, not a skipped one.

2. **Near-field density was 4.3 blades/m², a mean spacing of 0.48 m.** That
   is the "too separated" complaint, and it is a count rather than a look.

3. **Nothing varied the field between 0.4 m and 8 m.** The tuft waves are
   8.4–10.1 m, the macro patch 40 m, straw 55 m, height zones 120 m, and the
   land map 29–91 m on a 2 m grid. Below all of that the only variation was
   an uncorrelated per-cell hash. A clump lives at 0.3–1.5 m, and the field
   had no term there at all. Sucker Punch's Ghost of Tsushima talk names the
   same failure from the other side: their first grass "looked like a golf
   course", more randomness made it messy rather than natural, and the fix
   was structural — **real fields are not random, they are clumpy.**

4. **Open meadow could never be bare.** Both density fields were written as a
   `mix` from a floor (`PATCH_FLOOR = 0.5`, `TUFT_GAP_DENSITY = 0.45`), whose
   product bottoms out at 0.225 — so anywhere the land map did not paint dirt
   still grew ~1.7 blades/m².

5. **The root darkening was a fraction of the blade, not a depth in a
   canopy.** `mix(groundCol × 0.6, groundCol, smoothstep(0.02, 0.3, v))`
   scaled with the blade, so it was 6 cm of dark on a short blade and 37 cm on
   a tall one, and it ignored density — an isolated blade with nothing above
   it took the full 40% cut. Which made the artefact **worst exactly where the
   field was sparsest**, which findings 2–4 guarantee is most of the meadow.

6. **At the tip a blade was 78% constant and 22% world**, and the two LIGHT
   terms were constants too: a fixed cream specular and a fixed green
   back-scatter. The architecture's best idea is that a blade's root IS
   `groundAlbedo`, so blades thinning into the distance land on the same green
   the bare ground carries on with — and that contract was spent by the tip.
   Under `bloodmoon` a red moon put summer glints on the meadow; under `neon`
   the field argued with a magenta key.

## Decision

### The GPU decides how many

A **compute** walks each ring's lattice. Per cell it evaluates the density
fields, decides the blade exists, and tests it against the camera's cone;
survivors `atomicAdd` themselves a slot, write their local cell into a record
texture, and bump the `instanceCount` of an `IndirectStorageBufferAttribute`.
The vertex shader reads its cell out of that texture and shapes a blade that
is certainly alive and certainly in view. Three passes a frame (arm, scatter,
cap), four dispatches each; the draw is `drawIndexedIndirect` and the CPU
never learns the count.

**The cone cull is legal because the field casts no shadow.** `castShadow`
has been false since 0094, so there is no second pass that needs the blades
this one throws away. `grass.test.ts` asserts it, because a shadow-casting
grass mesh would not be a cost regression — it would be a correctness bug.

**The record is thin on purpose.** It holds the blade's LOCAL lattice cell and
nothing else (two halves of an RGBA16F), and the vertex shader rebuilds
everything from it through the same `bladeAt` the compute called. That leaves
the per-vertex setup redundant sixteen times over on the near ring — a fat
record carrying the ground albedo and normal would kill most of that — but
compaction and culling alone move the frame from 917k vertices to ~310k, and
a thin record is a change three lines wide at the call site instead of a
rewrite. Fattening it is a contained follow-up if a GPU measurement ever asks
for one.

### A clump is a denser part of a sward, not a plant on its own

`clumpAt` is a jittered Voronoi at 0.9 m, F1 over the 3×3 neighbourhood — nine
hashes, which is cheaper than one of the five fractal noises the field was
already paying for per vertex. The nearest centre **pulls the blade's root
toward it** (the lattice decides which cells fire, so coverage stays uniform
in the statistical sense; the pull decides where they land, which is what puts
blades shoulder to shoulder without adding any), sets a shared height and
facing, and hands out the colour lot the 6 m hue noise used to.

**The falloff runs to a FLOOR, and that was found by looking.** The first cut
went to zero and turned a uniform lawn into islands of grass on bald earth —
a different failure and not a smaller one. Genuinely bare ground now comes
from the two places that should own it: a bald clump (~1 m, one in ten) and
the macro patch field, whose floor is gone so it reaches zero on its low tail.
"Sometimes no grass at all" means sometimes, not between every tuft.

### Density, and what pays for it

The near ring went from 0.36 m cells to 0.15 m — 5.75× the lattice — and the
ladder is 44 : 11 : 3.3 cells/m², about **21, 5.3 and 1.6 blades/m²** once the
masks are through. How sparse a ring MAY be has a rule now: a patch of ground
at distance *d* subtends screen area ∝ 1/d², so blades per screen pixel go as
ρ·d², and a ring twice as far out may be four times thinner and look the same.
`grass.test.ts` holds the ladder to it. That test caught the second cut of
this ladder still dropping 4.5× of screen density across the mid→far handover
while the other steps were under 1.5 — a mown band the eye had already found.

### Occlusion is a depth, and light is the light's colour

The canopy term is a falloff over the first 11 cm **above the ground**, scaled
by how much grass is actually standing there, faded out by 24 m (dark shading
on sub-pixel geometry is an aliasing generator, and nothing at that range can
read it). It mixes toward the hemisphere fill's HUE at unit value rather than
multiplying toward black — the cel material's own header makes the point that
BotW shadows read as colour, not darkness.

The tip is the root's colour lifted, warmed and paled — derived, not a
constant to mix toward. The specular sheen is the key's colour, because a
highlight is the light's colour by definition, and the back-scatter is that
key transmitted through the leaf (the green bias stays a constant; that much
is chlorophyll). Two uniforms carry it: `LookUniforms.keyColor` and
`shadeTint`, driven beside the four `applyLook` already writes.

## Consequences

**Measured on hardware**, eye height over open meadow at `deadlight`, read
back off the indirect buffers:

| | before (0094) | after |
|---|---|---|
| instances dispatched | 79,028 | 386,660 compute threads |
| blades DRAWN | ~8,100 visible | **29,787** |
| vertices / frame | 917,004 | **311,512** |
| near-field density | 4.3 blades/m² | **21 blades/m²** |
| record + indirect memory | — | ~1.05 MB |

**3.7× the blades at 34% of the vertex cost.** The compute threads are the new
cost and they are cheap: the two gating tests (in the ring, in the cone) are a
length and a dot, and about seventy per cent of threads exit on them.

**No GPU millisecond was taken.** [docs/performance.md](../performance.md)'s
reading procedure needs a healthy adapter, and STATUS still records every GPU
number since the froxel as void. The vertex and blade counts above are exact —
they are read off the buffers — and the millisecond is owed.

### Costs, and one workaround

- **The blade set is camera-rotation dependent.** Mitigated by culling the
  ROOT with a 20° margin (a blade may lean 0.85 of its height into view) and
  by keeping everything within 4 m, where an azimuth is unstable and the
  saving is nil. A camera with no meaningful azimuth — the studio's plan view
  — turns the test off rather than guessing.
- **`atomicStore` does not compile.** r185 emits every `AtomicFunctionNode` as
  an expression (`let x = atomicStore(&p, 0u)`), and `atomicStore` is the one
  atomic builtin in WGSL that returns nothing. The arm pass zeroes the counter
  with `atomicAnd(…, 0)` instead, which returns the old value and compiles.
  `grass.test.ts` pins the workaround so the day three fixes it is a failing
  test rather than a silent one.
- **The clump Voronoi runs per vertex**, not per blade — see the thin record
  above.

### Not done, with reasons

- **The canopy term on the GROUND.** Darkening the ground under its own
  canopy would make a dense clump read as deep rather than as a lot of blades,
  and it is the natural other half of the occlusion fix. It is not here
  because the ground is one full-screen-ish mesh shaded per fragment, a 0.9 m
  Voronoi is sub-pixel at any distance and aliases, and the honest cheap
  version (darkening by the 8–10 m tuft field alone) answers a different
  question. Named rather than guessed at.
- **A fat blade record.** See above: measure first.
- **Grass in the studio's neutral room.** Still missing
  ([landscape.md §5](../landscape.md)), and this change is the strongest
  argument yet for it — every judgement below came from `/studio/world/` with
  the camera flown to a spot on the map by hand.

## What was found by LOOKING, and could not have been found otherwise

Three of the decisions above are corrections to a version that passed every
test:

- Clumps falling to zero read as **islands on bald earth**. The floor exists
  because of one frame.
- The mid ring at 7.7 cells/m² read as **mown ground behind a meadow**. That
  is what turned the ρ·d² rule from an idea into a test.
- Blades tapering to a POINT read as **thorns** once there were enough of them
  to see up close — which this is the first version of the field to put in
  front of a camera. `TIP_WIDTH` keeps 14% of the base width at the tip.

**And it has not been PLAYED.** Everything above is a still or a number. The
wind through a clumped field, the trail a run leaves in it, a horde walking
through, and whether 21 blades/m² feels like a meadow when you are moving are
all open.
