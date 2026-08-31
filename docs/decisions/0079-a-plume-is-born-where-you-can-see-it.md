# 0079 — A plume is born where you can see it, and moves with what made it

**Status:** accepted, 2026-08-31 (branch `dhin`)
**Extends** [0077](0077-fire-is-a-ramp-a-particle-walks.md) (the emitter as a
fire system) and corrects an accepted cost it recorded wrongly.

**Where:** `ParticleEmitter.bone` + `.inherit` (`client/src/def.ts`), the bone
anchor and sub-frame emission (`client/src/render/emitters.ts`), the rig share
(`createApp.ts`), `content/fx/flame.view.ts`, `content/gear/jetpack/view.ts`.

**Pinned by:** `client/test/flame-ramp.test.ts` (the widest-gap and
plume-spread measurements), `site/test/jetpack.test.ts` (both plumes anchor to
distinct bones that actually exist on the pack's rig).

## The problems

Two, reported together: *"we can see each particle spaced apart"* and *"the
flame is too far away from the jetpack."*

### 1. The flame was anchored to a proxy, not to the pack

An emitter anchored in the SIM BODY's frame. ADR 0077 recorded the cost of that
for a worn item as *"a hard lean can slide the flame a few centimetres off the
nozzle mouths"*, and accepted it.

**That estimate was wrong, and wrong in the direction of not looking.** A worn
item's body is pinned to the wearer's rigid capsule at `PLAYER_SLOTS.back`'s
anchor — `[0, 0.05, 0.38]`, 38 cm behind the capsule centre — while the rig
draws the pack on the wearer's CHEST BONE at `boneOffset [0, 0.04, 0.2]`. Those
are not a few centimetres apart at rest, let alone under a lean. The flame hung
visibly off the back of the pack, permanently.

The same gap exists on anything with a static skin, which is every weapon in
this game: the collider is a proxy and the silhouette is bones.

### 2. Particles were born at rest in world space

A particle takes the jet velocity and nothing else, so an emitter that MOVES
leaves each one exactly where it was made. The gap between neighbours is
`speed / rate` — at 14 m/s and 55/s, 25 cm — which reads as a string of dots
rather than a flame.

Compounding it: emission is continuous and frames are not. A 60 Hz frame at
14 m/s stamps every particle it owes into one 23 cm step, so even a high rate
beads at exactly the frame interval.

## The decisions

### `ParticleEmitter.bone` — emit at the DRAWN thing

Named, not indexed, so it reads as what it is (`nozzleL`). The rig has already
posed by the time emitters run, so this is a map lookup through a hook the app
wires — the same share `AimSystem.pairedWeapon` uses, and for the same reason:
recomputing a bone's world transform when the rig just did it is pure waste.

**It falls back to the body anchor** when the rig has no instance yet, the body
is too far to pose, or the bone is unknown. A flame at the proxy beats no
flame, and a first frame should not be a hole.

For the jetpack the offset then goes to ~zero: the pack already models its
nozzles, so the flame starts at the mouth and inherits every lean and bob the
pack does, because it is riding the same transform.

### `ParticleEmitter.inherit` — the plume carries the emitter's motion

0..1 of the emitter's own world velocity, handed to each particle at birth.
This is physical rather than a cheat: exhaust genuinely leaves a nozzle
carrying the vehicle's motion, and drag pulls it apart from there.

Short of 1 for fire (0.75): the gas decouples almost immediately, and full
inheritance makes the plume read as a rigid attachment welded to the pack.

### Sub-frame spawning — a batch is laid ALONG the path

This frame's particles are distributed across the segment the anchor travelled
rather than stamped at its final position. Oldest at the far end, so the batch
reads as a trail laid down over the frame.

Both needed only **last frame's anchor point**, which is why neither asks a
body for its velocity — the bone path has none to give, and a system that
worked only for body-anchored emitters would have missed the case that
prompted it.

## Consequences

- The rate went 55 → 110/s. Sub-frame spawning and inheritance fixed the
  SPACING; density is what fills the plume in, and it is cheap — the pool is
  `rate × life × 1.3`, so a 0.26 s flame is ~37 sprites.
- Anything with a static skin can now put an effect exactly on its silhouette:
  a muzzle flash on the barrel bone, sparks at a wheel, smoke from an exhaust
  pipe that is drawn but not collided.
- The CONTENT stamp does not move — every file here is client or `.view.ts`,
  and neither is in the sim closure.
- **Unwatched**, like every look decision in this run: the inheritance
  fraction, the rate and the bone offsets are reasoned, not seen.

## The lesson worth keeping

ADR 0077 wrote down an accepted cost with a number in it — "a couple of
centimetres" — that had not been measured. The number was off by an order of
magnitude, and because it was written down as accepted, it read as considered
rather than as guessed. **An accepted cost should either carry a measurement or
say that it does not**; a plausible figure is the one nobody re-checks.
