# 0101 — An insect is a flight path, not a model

**Status:** accepted, 2026-09-04 (branch `dhin`). Content only:
`content/world/lattice.view.ts` (new — the GPU-driven field, extracted from
the grass), `bugs.view.ts` (new), `grass.view.ts` and `terrain.view.ts`
(refactored onto the shared pieces), `environment.view.ts` (the wiring). No
framework edit, no CONTENT re-stamp — all view domain. `site/test/bugs.test.ts`
pins the bestiary. Builds on [ADR 0098](0098-a-clump-is-a-denser-part-of-a-sward.md)
and [0099](0099-a-drift-is-one-species-not-four.md).

## Context

The world had a meadow with flower drifts, a wood with bracken, a wet lowland
with bulrushes, weather and a day. Nothing in it moved on its own. The only
things alive were the ones trying to kill you.

## Decision

### An insect is a flight path

A butterfly two metres away is forty pixels; at six it is ten; past fifteen it
is one, and one pixel has no wings. What survives every one of those distances
is the TRACE — the shape the thing draws in the air over a second. So the
budget goes there and a body is four vertices facing the camera.

Six traces cover the bestiary: **flutter** (a wandering line with a hard
vertical beat), **hover-dart** (long stationary holds then a straight dash —
the HOLD is what reads), **column** (tiny orbits stacked into a pillar that
does not go anywhere), **patrol** (a beat back and forth along one heading),
**orbit** (tight circles that precess) and **rise** (up fast, down slow).

Every one is an open-loop function of time and a per-bug lot: no state, no
buffers, no ordering between frames. The literature agrees — flying-insect
animation converges on curl noise and motion noise rather than flocking,
because boids is for animals with COHESION and most insects have none. They
share a place, not a heading.

And one sine does more than any of it: **the flap**. A body whose WIDTH
breathes while its height holds reads as wings.

### They ride the plants' lattice, which is now a module

`lattice.view.ts` is the machinery ADR 0098 built inside `grass.view.ts` —
the camera-relative fold, the cone cull, the three atomic passes, the record
texture, the indirect draw. It was never about grass: it is about placing MANY
SMALL THINGS cheaply, and the insects needed every line. What differs between
a fern and a dragonfly is the gate and the shader, which are the two things a
caller passes in.

Extracting it also fixed something that was about to break: the CONE is four
corner rays and an `acos` a frame, and two fields computing it separately
could disagree by a frame and cull each other's edges differently. There is
one now. The same was true of the ground sampler — `TerrainView.onRebind` was
a single SLOT, so a second field registering would have silently unhooked the
first and left one of them floating a storey in the air. It is a list.

The refactor is behaviour-preserving to the instance: 30,647 plants and
336,546 vertices before and after.

### Where and when

Two gates, both already driven: the land map says where, and `look.night` —
a new uniform off the mood's own starfield weight — says when. `night` and not
`day`, because `day` saturates by mid-morning and cannot tell noon from dusk;
`4n(1−n)` peaks exactly where the stars are half up, which is dawn and dusk
and nowhere else.

Eight species: **midges** and **gnats** (columns, dusk and the wood),
**blowflies** over worn ground, **fireflies** at night, **butterflies** over
the bloom drifts, **dragonflies** over the wet, **hoverflies** anywhere open,
**mayflies** at dusk over water.

### And they flee

The press field is already a map of where every body is, stamped each frame
and read by the grass in one tap to lie flat. The same tap tells an insect to
GO: press says how alarmed, the gradient says which way, and it goes UP first
because everything that flees a footstep does. A butterfly that ignores you is
scenery; one that lifts off as you arrive is a world, and the difference is a
texture read.

### Flies on the dead

The one insect here that is about this game rather than about a nice meadow,
and the one thing that could not be a ring — everything on the lattice is
anchored to the ground and a body walks. So it is ONE instanced draw whose 168
flies are dealt out among the twelve nearest bodies, exactly the way the press
field deals out its stamps. At three hundred zombies a per-entity emitter
would have been three hundred draws.

## Consequences

**Measured on hardware**, sandbox at 12 zombies, night, HIGH: **3.01 ms GPU,
89 fps, 240 draws** with the whole stack on — nineteen lattice rings, the
carrion flies, the plants and the weather.

### What was found by LOOKING

- **A billboard carries no `normal` attribute**, and the toon ramp dots one
  unconditionally. Left to itself it read whatever was in that slot and every
  insect came out flat white.
- **A rectangle is a rectangle at twenty pixels**, and a wingbeat that pinches
  its width turns it into a vertical slab for most of the cycle. A body is a
  four-vertex DIAMOND — the same finding the flowers' florets produced, for
  the same reason and at the same vertex count.
- **The cone keeps what is at the lens.** A 1.5 cm insect a hand's breadth
  away is thirty pixels of flat colour. It fades out instead, which is also
  what Breath of the Wild's ambient insects do: the illusion is a thing
  glimpsed and it does not survive inspection.
- **Fireflies at 2.6 were specks.** The body is a dot and the PULSE is the
  animal; it took 5.5 and a bigger sprite before they read as lights rather
  than as pale grit.

### Not done, with reasons

- **Sound.** There are no insect sounds in the world and the soundscape is two
  crossfading beds. Crickets, cicadas, a bee's hum. It needs source audio this
  repo does not have and a mood-aware soundscape PLAN already wants; on value
  it might have been first.
- **Birds, webs, circling carrion birds.** Named in the options and left; the
  bird FLUSH in particular would use the same press tap the insects now do.
- **Nothing is catchable.** Breath of the Wild's split is deliberate —
  catchable insects are items, ambient ones cannot be grabbed. Nothing here
  assumes catchable, because nothing in this game picks anything up.

### And it has not been PLAYED

Every judgement is a still, and a still is blind to the one thing this system
is: motion. The traces are verified as code and as counts, and the carrion
flies are verified as a live mesh with 168 instances in the draw list — but
nobody has yet watched a butterfly lift out of the grass ahead of them, which
is the entire point.
