# 0094 — The camera comes home behind the vehicle

**Status:** accepted, 2026-09-02 (branch `akuma`). Client render/input only —
outside the determinism domain, CONTENT stamp unmoved, no golden scenario
drives a vehicle. Pinned by `packages/client/test/chase-cam.test.ts`.
**Not felt yet** — see "What is owed" below.

**Where:** `packages/client/src/render/chase.ts` (the arithmetic),
`InputController.lookIdle` in `packages/client/src/input/input.ts` (the
timer), and the drive branch of the camera block in
`packages/client/src/createApp.ts` (the one call site).

## The ask

*"The vehicles we drive in game, camera should auto correct to behind after a
few seconds. It should still allow full orbit control around the vehicle but
after we stop, like a second or so, it should auto go behind."*

## Why driving is different from walking

On foot the camera IS the aim: the orbit's centre ray is the shot ray, so the
look angle is a verb and moving it for the player would be taking the gun off
them. Nothing about that reasoning survives into a vehicle. The `vehicle`
context is exclusive (ADR 0021) and binds no trigger at all — throttle, brake,
steer, handbrake, boost, horn, lights, exit, flip. There is no aim to protect,
so the look is pure sightseeing, and the cost of leaving it exactly where the
player last dropped it is that a glance sideways leaves them driving blind
until they manually wind it back.

Steering is buttons, never the camera, so nothing about the recenter can
change where the truck goes. That is what makes this safe to do at all.

## The decision

**The recenter is a nudge to the player's look, not an override of the rig.**

The tempting shape is to give `OrbitCamera` a recentred yaw of its own and let
it draw from that. It is wrong in a way that only shows up on dismount: the
angle the orbit renders from is `InputController.yaw`, and a rig holding a
private copy means two owners for one number. Step out of the truck and the
look snaps back to wherever the player last left it — metres of view, instantly,
with no input.

So `chaseRecenter` is a pure function returning `dYaw`/`dPitch`, and the app
feeds them to `InputController.addLook` — the same sanctioned path recoil and
the aim assist already use. The look angle keeps one owner, you dismount facing
where the camera was, and a world that swaps in its own `CameraRig` (the
`world/camera.ts` seam) inherits the behaviour without knowing it exists.

That also settles the altitude question. This could not have been content:
`CameraFrame` carries no vehicle heading, and a rig has no write path back to
the look accumulator. The mechanism has to exist before a rig could use it.

## What counts as "the player stopped"

`lookIdle` is seconds since the PLAYER last moved the look — deliberately not
seconds since `yaw` last changed. Recoil, the assist's pull and this swing all
move the look through `addLook`; a timer watching the ANGLE would read the
swing's own first nudge as fresh input, reset itself, and the camera would
creep one frame's worth per second forever. So the three player devices
(mouse, thumb, stick) zero it where they read their own deltas, and nothing
else touches it. `chase-cam.test.ts` drives the shipped `InputController` to
pin exactly that: a real drag zeroes it, an `addLook` does not.

## Three things the arithmetic has to get right

- **The short way round.** Yaw is wrapped to [−π, π], so a look just past +π
  and a hull heading just past −π are a few hundredths apart across the seam
  and a plain subtraction sends the camera most of the way round the compass.
- **A start that is a drift, not a whip.** An exponential ease is fastest where
  the error is largest, so switching it on at full rate with the player looking
  dead backwards yanks ~8° on the first frame. The rate fades in over
  `CHASE_RAMP`, which makes the start of the swing gentle regardless of how far
  it has to travel.
- **Not chasing a tumbling vehicle.** A hull standing on its nose projects
  almost nothing onto the ground plane, so its heading is noise that swings
  hard frame to frame. Below `HEADING_MIN` the look holds still and the player
  watches the crash. The same reasoning excludes the crash/death ragdoll: a
  body double sets `drivingId` too, and a corpse's "heading" is not a direction
  the camera has any business chasing.

## What is owed

Every number here — the 1 s delay, the 2.6/s rate, the 0.6 s ramp, the −0.09
rad chase pitch — is a feel call made against reasoning and pinned by tests
that check shape, not feel. Tests do not feel and neither does a still
(RULES C2/C3). Recentring PITCH at all is the most arguable of them: "behind"
is a yaw statement, and a player who deliberately pitches down to see over the
bonnet will be corrected out of it after a second. Drive it before trusting any
of it.
