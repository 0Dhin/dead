# 0109 — A run up a wall, and the edges of one

**Status:** accepted, 2026-09-04 (branch `dhin`). Engine: `AnimState.WALLCLIMB`.
Body: `moves/wallclimb.ts`, `PlayerState.wallrun.up` and `fell`, the
`WALLCLIMB_*` group in `tuning.ts`, `engageHang` shared out of `ledge.ts`, the
wall run's kick setting `leapt`. Client: `WALLCLIMB_MOVE` (`rig/states/
wallclimb.ts`), `MoveModule.gaitSpeed`, the footstep gate. Content: the wall
beats in `content/pawn/beats.view.ts`. Studio: four `wallclimb*` scenarios.
**A CONTENT re-stamp was needed.** Pinned by `site/test/wallclimb.test.ts`.
The wallrun golden is byte-identical (the frozen pack has no pose clips).

## The ask

*"Our wall run should be improved; we should also have something for when
we try to run straight up a wall as opposed to sideways on a wall, and this
new wall run that goes straight up should be able to transition into the
sideways wall runs."*

## The climb

The sideways run's own record (`st.wallrun`, with `up`), so every gate that
asks "is this body on a wall" keeps its answer. It engages on the same jump,
HEAD-ON (`WALLCLIMB_ALIGN` 0.8 into the face, where the run's bar is 0.55
along it — the two never both claim a tick), against a face still there
`WALLCLIMB_TALL` above the centre (a shorter wall is a mantle's or a vault's).
The approach speed becomes climb speed (× 0.8, capped 8.5), gravity brings it
down over a few strides, and the body faces the wall. It ends five ways: a
LIP within reach — hands on it, the hang, then the mantle (the ledge catch's
own probe refuses a body rising this fast, so the climb finds the lip itself
and hands over through `engageHang`); JUMP — a kick backwards, a leap; CROUCH
— let go; input ALONG the face — the sideways run, inheriting the approach
speed and whatever climb is left, so it RISES into the run; the speed running
out — a PEEL, pushed a hand's breadth off the face.

Measured: a sprint jump converts to 8.4 m/s of climb and gains 2.7 m in 36
ticks; steered right at t 145 the climb becomes a left-wall run at 9.1 m/s
with 4.2 m/s of lift that carries it 1.7 m higher along the face; against a
3.6 m wall it catches the lip at t 139, hangs, and mantles onto the top.

## The rig

**The first cut borrowed the gait and it did not work.** It was the sideways
wallrun turned ninety degrees: the whole skeleton pitched 49° toward the face
with the ground gait pumping inside it. Reported as *"the arms are doing weird
things and our legs are not even running up the wall"*, and both halves are
geometry.

Pitching the body toward the wall swings its DOWN axis away from the wall, and
the gait's legs hang along that axis — so they end up behind the body with
nothing under them. Measured on the live pawn: **the thighs stayed within 25°
of straight down for the whole climb and swung ±17° about it**, a body
dangling from its hands, while the feet never came within 0.30 m of a face
0.41 m away. The arms were worse: the gait's arm swing at |vy| = 8 is ±50°,
and over a −49° raise (which points an arm up through the BACK, away from the
wall) plus a hand IK'd onto the face, they **crossed 180° in half a second**.

**The shape, instead.** A body running up a wall is nearly UPRIGHT — a
tic-tac, not a Spider-Man crawl. It leans a little into the face (0.22 rad)
so the hands can reach it, the legs drive FORWARD and up into the wall in
alternation, and the arms reach up the face contralaterally. So the legs and
arms are AUTHORED in the module rather than borrowed: it writes both
absolutely, over the gait and over content's ground clips, both of which
describe a body on a floor. The reach goes past 90° — an arm straight up sits
over the shoulder, a body's own radius short of the wall — and stops at 158°,
well clear of the pole that ADR 0106's addendum is about.

What it keeps from the driver is the PHASE, and that is the one thing the
driver had to be told: `MoveModule.gaitSpeed`. The gait advances on horizontal
speed, which is nil on a vertical run; the climb runs it on |vy|, floored so
the legs never freeze mid-stride before the peel. Every existing move leaves
the hook undeclared and is byte-identical.

**The arms were then widened.** The first authored pass reached both arms
up-and-forward within half a radian of each other, which is a body reaching
rather than a body climbing. The swing is 0.9 rad now and the elbow is
correlated with it, so the two arms are visibly doing different jobs: the high
one is nearly straight and slapping the face, the low one is folded and has
just pulled past it. Measured, the reaching forearm points straight up while
the other is horizontal at the wall, and they trade every cycle.

Measured after: **every thigh points at the wall through the whole climb**
(forward component 0.1 minimum, 0.89 at the top of a drive), they alternate at
a running cadence, a sole reaches the face, and **both arms stay in front of
the body** while their lead swaps hand over hand. The tests pin those as
claims rather than as frames. One thing they also caught: the ground clips
write a thigh's full ball rotation, and the leftover TWIST swung a foot 0.48 m
off the face sideways as the climb stalled — the module zeroes it.

The transition needs no code: both modules' root tilts run every frame and
self-gate on their own blends, so the climb's pitch fades (7/s) while the
run's roll comes in (12/s), and the body rolls off the vertical into the
sideways run.

## The edges

Four beats on the state clock (ADR 0106), added over the pose: the CATCH (a
sideways run throws the outer arm up and wide while the inner leg tucks; a
climb throws both arms up the wall), the KICK (off a run: the wall-side leg
has just pushed, the far knee drives, the chest turns away from the wall —
which side, `prevFlags` says; off a climb: a backwards tuck and arch), and
the PEEL (arms up and wide, the back arches, the legs trail).

## Two defects by reading

A kick off a wall never set `leapt`, so the rig drew the jump's ascent for
the coyote window and then the FALL's dive — legs snapping into a plunge a
few ticks after a push-off. A kick is a leap now. And a droop off a run drew
the LEAP's descent for the whole fall, because the jump that started the run
had left `leapt` set: a wall clears it on engage, and leaving one without a
push-off sets `fell`, which publishes FALL from the first tick, coyote window
or not — a droop and a peel are falls, and get the dive and the peel's arms.

## Not verified

The pose is measured, not watched. The lean and the push-off
(`WALLCLIMB_TILT`, `WALLCLIMB_OUT`), the cadence and knee height
(`WALLCLIMB_LEG_*`, `WALLCLIMB_KNEE_*`), whether the reaching hand still
buries in the face for the two ticks of the catch where it measures 0.1 m
past it, and whether the roll into the sideways run reads as a roll —
`/studio/anim/?scenario=wallclimb`,
`wallclimb%20→%20wallrun`, `wallclimb%20kick`, `wallclimb%20→%20ledge`.
The sideways run itself is still owed the look ADR 0091 asked for.
