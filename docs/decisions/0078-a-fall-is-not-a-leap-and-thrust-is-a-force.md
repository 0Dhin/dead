# 0078 — A fall is not a leap, and thrust is a force

**Status:** accepted, 2026-08-31 (branch `dhin`)
**Extends** [0077](0077-fire-is-a-ramp-a-particle-walks.md) and
[0076](0076-the-studio-is-the-level-editor.md) (the jetpack), and applies
`AnimState.FLY`'s own argument one state over.

**Where:** `AnimState.FALL` (`engine/src/entity/def.ts`), `PlayerState.leapt`
and the thrust branch (`body/src/pawn.ts`, `state.ts`, `tuning.ts`),
`PoseClipCtx.mode` + the rig's `falling` (`client/`),
`content/pawn/pose-clips.view.ts`.

**Pinned by:** `site/test/jetpack.test.ts` (FALL after a thrust cut, NOT
through a jump, back to NORMAL on the ground; momentum through a release,
gravity never off, the plane cap), `site/test/pawn-landing.test.ts` (the torso
budget this change had to leave alone — it refused the first cut).

## The problems

Reported as *"when we let go of the jets and we start to fall it looks weird
where our character splits his legs up, and if we are moving sideways he splits
his legs in that direction."*

### 1. The renderer had one airborne pose, and it was a leap's

`content/pawn/pose-clips.view.ts` documents the behaviour and defends it:
*"A RUNNING jump keeps the stride leap — `airTargets` splits the legs along the
travel direction (a strafe jump reads as a sideways vault)."* That is **right
for a leap**. It is wrong for every descent that never pushed off, and worst
sideways, where a strafing fall reads as a mid-air vault.

The system had no way to tell them apart, because **the physics cannot**: a
jump's descent and a fall are the same downward velocity. This is
`AnimState.FLY`'s problem verbatim, one state over — a driven ascent and a jump
are the same *upward* velocity, and that was solved by DECLARING it.

### 2. Flight was noclip wearing a jetpack

`fly` set velocity outright: `setVelocity(lerp(v, wish, blend))`. Direction
changes are instant, the machine has no weight, and releasing is a switch
rather than an arc. That is exactly what a debug camera should be — and it is
the opposite of what makes an item fun to fly, which is momentum.

## The decisions

### `AnimState.FALL`, and it is free

Published when the body is airborne and did not push off. A whole-body pose, so
a STATE rather than an `AnimFlags` bit — and the flags are full anyway (8 of 8;
a ninth costs a wire-format change and a `PROTOCOL_VERSION` bump). `state` is a
u8 carrying 0–6, so a seventh value costs neither, exactly as FLY's sixth did.
An older client decodes it as unknown and poses NORMAL: a plainer pose, never a
desync.

`PlayerState.leapt` is the latch — set by the jump, cleared on landing. Cleared
**on the ground, not at the apex**, because the whole down-half of a jump is
still the arc you chose and keeps its stride.

**It is also cleared when thrust engages**, and that is not a special case: a
held jump means every takeoff *begins* with an ordinary jump, so without it the
descent afterwards is still flagged as that leap and draws the split this state
exists to stop. Once the pack is holding you up, how you left the ground is
history.

### The fix is legs, so it changes legs — and nothing else

The first cut raised the whole dive's authority and moved its band, and
`site/test/pawn-landing.test.ts` refused it: 7.5° of torso travel through the
middle of a drop against a 4° budget. **The test was right**, and it is the one
`pose-clips.view.ts` exists to satisfy — a clip handed more of the spine swings
it further when the brace hands back near the ground, which is the mid-air rock
that file spends forty lines on.

It was also the wrong fix for the reported defect. Nothing was wrong with the
torso. So the shared dive — band *and* authority — is left byte-identical, and
a declared fall adds a **second layered pass that takes only the legs**, early
(from 0.5 m/s rather than 8) and near-total (0.95). The stride leap underneath
is overwritten rather than blended with.

Layered rather than parameterised because the two answers differ in exactly one
bone group, and because it makes the guarantee structural: the shared call is
not reachable from anything this ADR added.

### Thrust is a force

For `fly: 'granted'` only — `'always'` keeps the noclip, because a debug camera
should be instant and weightless.

- **Gravity never stops.** Thrust out-pulls it rather than replacing it, which
  is what makes an empty tank a fall instead of a stop.
- **Lift nets ~9 m/s²** over `GRAVITY` 13. You leave in a hurry and still feel
  the weight being lifted.
- **Steering is a third of the lift.** You fly by leaning into a direction and
  waiting; that is the skill, and it is what makes momentum something to manage
  rather than something to cancel.
- **Drag gives a terminal speed** and settles a drift without making the air
  feel like syrup.
- **Speed is capped on the PLANE, not per axis.** A per-axis clamp makes a
  diagonal 1.41× faster — the oldest bug in movement code, and one every player
  finds within a minute. Pinned.
- **A kick on engage**, once. A jetpack that ramps from zero reads as a lift.

## Consequences

- Falling off anything — a ledge, a roof, the car park — now draws a fall
  rather than a leap. That is a general fix the jetpack merely exposed.
- The goldens do NOT move: `packages/stage` drives the engine's own fixture
  pawn, which has no `leapt` and publishes no FALL, so every pinned scenario
  poses exactly as before.
- A creature that never publishes FALL keeps the ordinary air pose, which is
  every creature in the game today.
- **Unwatched.** Every thrust constant and both fall-dive constants are
  reasoned, not seen — and this is a FEEL change, which is the category tests
  are worst at.
