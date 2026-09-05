# 0111 — A flier leans into its travel, not its facing

**Status:** accepted, 2026-09-04 (branch `dhin`). Extends
[0106](0106-flight-is-a-pitched-body-and-a-beat-has-a-clock.md).
Framework: the two-axis lean in `rig/states/fly.ts` (`FLY_ROLL_MAX`, the
body-frame decomposition), `RigInst.faceX/faceZ`, and
`PoseClipCtx.fwdFrac`/`latFrac` on the pose-clip seam. Content: the
directional trail, the clip's forward-only band and the head in
`content/pawn/gait-clips.view.ts`. Studio: `fly drift`. Pinned by
`site/test/pawn-fly.test.ts`. Render only — the CONTENT stamp does not move,
and the goldens are byte-identical (the frozen pawn never declares `FLY`).

## The report

*"When we are using the jetpack and going forwards our head gets tilted back
and it looks weird. Can we improve it so that when we are flying back with the
jetpack or sideways the animations will work with those movements? Currently
our animation only works if it is going forward."*

## Why only forward worked

**The pawn flies where it LOOKS.** Thrust steering is look-relative
([ADR 0078](0078-a-fall-is-not-a-leap-and-thrust-is-a-force.md)) and the body's
yaw is set from the player's look every tick (`pawn.ts`, `body.setRotation(yawQ)`),
so a flier's TRAVEL and its FACING are independent — and this is the only
state in the game where they come that far apart. On the ground the body walks
where it faces; in a vault or a wall run the sim turns it to the move; only a
jetpack lets you face north and go south.

ADR 0106 leaned the body by scalar `speed`, always forward. That is right for
one of the four directions and wrong for three: a backward burn nodded forward
while travelling backward, a drift pitched forward while travelling sideways,
and the authored `flyingForward` — a body laid out ALONG the direction it is
going — was worn for all of them, so its legs trailed off the front of a
reverse burn.

## What was considered

1. **A clip per direction**, crossfaded four ways. The bank has one flight
   pose and its overhead sibling, and ADR 0106's addendum is the record of
   what four-way blending of authored poses does near a pole. Rejected: no
   assets, and the blend is the known hazard.
2. **A pose plus a directional LEAN** — decompose the travel in the body's own
   frame and lean in two axes, with the one authored clip banded on the share
   of the travel it actually describes. **Taken.**
3. **Yaw the drawn body toward its travel**, like a wingsuit flier turning
   into a drift. It reads well and it is the one that swings a seated weapon
   (ADR 0024) and fights aiming, so it is a bigger decision than this one.
   Not rejected — deferred, and it would sit on top of this rather than
   replace it.

Option 2 is also the house idiom rather than a new one: the gait has banded
its lean, its swing and its glance on `fwdFrac`/`latFrac` since it was
written (a backpedal is careful, a strafe swings its legs sideways), and the
air pose splits the stride leap along travel. This is that, one state over.

## The decision

**The rig leans in two axes.** `updateFly` decomposes the smoothed velocity
against the body's facing and pitches by the SIGNED forward fraction — so a
reverse burn arches back rather than leaning a little less forward — and rolls
by the lateral one, over the bank a turn already gives. The felt-acceleration
surge is a change in a scalar and says how hard rather than which way, so it
is pointed along the travel too. The facing is published on `RigInst` because
a move's `update` runs before the root frame is composed.

**Content trails the limbs the other way, and bands the clip on the forward
share alone.** A drift or a reverse burn hangs in the upright hover stance
with the legs and arms streaming out the opposite side; only a genuinely
forward flight wears the laid-out pose. `PoseClipCtx` carries `fwdFrac` and
`latFrac` for it — two numbers the driver already had, published rather than
re-derived, and useful to any content posing a body that can move in a
direction it does not face.

## The head

Three owners, and two of them were wrong. The clip's head is authored **19°
up** because the clip's body is PRONE — on a body pitched 91° that is a level
gaze, and on ours pitched 31° it is 19° of craning. The climb term added
another 17°, and thrust is a HELD jump, so a flier is climbing for most of
any flight and it saturated for most of it. On top of a counter whose whole
job is to hold the gaze level, that is **24° of genuine neck extension at
cruise**.

The counter is the only owner now: the clip's head is not read (`headW: 0`),
the counter is raised to 0.85 of the lean it is cancelling and follows it
through zero, so a body arched back tips its head FORWARD; and the climb term
is a glance (0.15 rad, referenced above the pack's own vertical cap) rather
than a saturated tilt. Measured, the crane at cruise is **4°**.

## Measured, headless

`fly drift`, one look, four directions:

| leg | travel | pelvis pitch | pelvis roll | left thigh |
|---|---|---|---|---|
| forward | fwd 1.00 | +15° | 0° | trailing back |
| drift right | lat 0.98 | +5° | +14° | trailing left |
| reverse | fwd −0.99 | −18° | +3° | streaming forward |
| drift left | lat −0.97 | −6° | −11° | trailing right |

## Not verified

Not watched. The lean amounts (`FLY_PITCH_MAX`, `FLY_ROLL_MAX`), whether a
pure drift reads as a bank or as a stumble, and whether the reverse burn's
arch reads as braking are looks: `/studio/anim/?scenario=fly%20drift`, then
fly it. The body-yaw option above is the thing to reach for if a drift still
reads as a body being dragged sideways rather than flying sideways.
