# 0081 — Velocity says how fast; acceleration says what is being done to you

**Status:** accepted, 2026-08-31 (branch `dhin`)
**Extends** [0078](0078-a-fall-is-not-a-leap-and-thrust-is-a-force.md) (thrust
became a force) and the hover stance's flight response
(`content/pawn/gait-clips.view.ts`).

**Where:** `RigInst.accelY` + its ease (`client/src/render/rig/types.ts`,
`rig.ts`), `PoseClipCtx.accel`/`.accelY` (`client/src/def.ts`), the inertia
layer in `applyHoverClip` (`content/pawn/gait-clips.view.ts`).

**Pinned by:** `site/test/pawn-gait.test.ts` — zero acceleration poses
identically to before, limbs lag a lift and float a cut, a surge tips the
chest, and a wielder is untouched.

## The problem

The hover already had a flight response: torso tip, head stabilise, legs trail,
arms sweep. Every driver was VELOCITY — `speed` and `vy`.

That is frozen at cruise. Hold a steady climb and speed is constant, vy is
constant, and the pose does not move for as long as you fly — **exactly while
the machine is working hardest**. Worse, the two moments a jetpack is most
physical carry no pose change at all: thrust lighting, and thrust cutting. Both
are pure acceleration events at constant velocity through the instant.

What a viewer reads as weight is not how fast a body is going. It is what is
being done to it.

## The decision

**Give the pose layer the acceleration the rig already felt.**

`RigInst.accel` has existed for a long time — an eased, clamped felt
acceleration that leans the torso into a start and rocks it back on a stop. Two
things were missing:

1. **It is horizontal only.** `accel` is the change in horizontal SPEED, which
   says nothing about a thruster: the whole event is on the other axis.
   `accelY` is its twin, same clamp and same ease so the two read as one sense.
   Its "last frame" is the landing detector's `prevVy`, shared rather than
   copied — that field is written at the END of the frame, so it still holds
   last frame's value where this reads it.
2. **Neither reached content.** `PoseClipCtx` carried `vy` but no derivative.

### The rule is INERTIA, and the signs are the opposite of the lean

A limb LAGS the body it hangs off. Lifted hard, the arms and legs trail further
behind; on a cut they float up ahead. That is the opposite direction to the
velocity lean above it — a lean is where you are GOING, a lag is where your
limbs have not got to yet — and getting that backwards is the easy mistake,
which is why the test asserts both directions separately.

Legs carry more than arms: heavier, and hanging from a joint with less to hold
them. The chest takes a small share, face-down, because a pack on your back is
where the push comes from.

### Small numbers, and a byte-identical floor

This layer reads best when you cannot see it working — a pose that visibly
pumps on every throttle blip is worse than a stiff one.

More important, at zero acceleration it contributes **nothing**, and the test
pins that: a steady hover poses exactly as it did before this ADR, so none of
the by-eye tuning underneath moved. Every other pose in the game is untouched
because nothing else reads the new fields.

## Consequences

- Goldens do not move: `packages/stage` drives the engine's fixture pawn, which
  has no `poseClip`, so no pinned scenario reaches `applyHoverClip`.
- `PoseClipCtx` gained two fields, which every fixture that builds one had to
  fill. That is by design — those fixtures are typed as the real contract
  precisely so a new field fails once per file rather than at every call.
- **Verified live, not reasoned**: dropping the pawn nine metres in the running
  game swings `accelY` from 0 to −14 m/s² and back, against an `ACC_REF` of 10
  and a clamp of 40. The signal reaches the pose layer and saturates where it
  was designed to.
- **NOT verified: how it looks in flight.** The plumbing is measured and the
  response is unit-tested in both directions; the amount is a first pass.

## What this is NOT, and why

Two richer options were considered and deferred, both recorded because the
reasons are structural rather than effort:

**Secondary motion (spring-damped limbs).** Limbs that overshoot and settle,
rather than tracking acceleration instantly. It is the natural next step and it
wants per-bone spring state in the rig — which is on the golden-pinned path, so
it has to prove identity at rest before it can be trusted anywhere.

**The active ragdoll.** This game HAS one, with per-region `tone` where
`1 − tone` is already the physical blend weight, and `RigDef.doll` tracks
already blend drawn bones toward physical parts. Dropping arm tone in flight
would make the limbs genuinely drag. It is rejected for now on netcode rather
than looks: tone is replicated sim state, and [ADR 0032](0032-the-doll-is-not-on-the-wire.md)
trims the doll off the wire precisely when it is unread — so a permanently
slack arm in flight un-trims it and puts the doll back on the wire for the
whole flight. That is a bandwidth decision, not an animation one, and it should
be taken as one.
