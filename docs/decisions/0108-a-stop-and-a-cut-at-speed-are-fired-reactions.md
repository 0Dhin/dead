# 0108 — A stop and a cut at speed are fired reactions

**Status:** accepted, 2026-09-04 (branch `dhin`). Framework: the skid and
pivot detectors in the driver (`RigInst.skid`/`pivot`/`speedPeak`, the
`SKID_*`/`PIVOT_*` group in `rig/tuning.ts`), the path's reversal gate
(`PATH_REVERSE_COS`/`PATH_REVERSE_SPEED`), their lanes on the seam
(`PoseClipCtx.skidT`/`skidSev`/`skidDir`/`pivotT`/`pivotSev`/`pivotDir`/`lead`).
Content: `content/pawn/beats.view.ts`. Studio: `sprint stop`, `sprint pivot`.
Pinned by `site/test/pawn-beats.test.ts`. Goldens byte-identical.

## The ask

*"Let's also do a sprint stop and turn at speed as well; we want our walking
and running mechanics to be next level."*

## What existed

A stop had the momentum overlay's back-rock (14° cap) and a `settle` — a
pelvis dip over 0.34 s. A turn had the bank: yaw rate plus the path lead
(ADR "the smoothed root path"). Both are WEIGHTS, and a weight cannot say
"this happened once, now": a sprint stop in this sim sheds 40% of its speed
per tick, so by the frame a stop is felt the speed is gone, and a reversal
at speed is a plant and a push that a lean cannot describe.

## The decisions

### Two clocks, the landing's shape

The rig fires a **skid** when the felt deceleration exceeds `SKID_DECEL` from
a remembered peak above `SKID_MIN_SPEED` that has dropped to half — graded by
the PEAK (`speedPeak`, decaying at 16 m/s²), since the frame that registers
the stop has no speed left to grade by. It fires a **pivot** when the live
heading swings past `PIVOT_ANGLE` (60°) off the smoothed path at speed, with
a refractory so a curve is one pivot, graded to a full reversal at 150°. A
pivot fired in the same beat stands the skid down: a reversal dips through
zero speed on its way round, and that dip is the plant the pivot draws.
Content states the poses: the skid leans the torso back over the planted
foot (which foot, the gait's phase says), arms forward to brake, eyes level,
held a beat and released with a forward overshoot; the pivot rolls into the
new direction, snaps the head to it and swings the inside arm across. Both
are ADDED over the stance, arms gated by the gun, the torso not.

### The head leads a turn taken by travel

The momentum overlay turns the head by the FACING's rate, which measures
0.00 through a strafed corner. `PoseClipCtx.lead` hands content the path
lead, and the pawn looks into the curve the instant it begins — gated by the
gun, because an aiming body looks down its sights.

### The path could not reverse

Found by the pivot's test: a sprint turned straight round held a lead of π
for as long as it ran, and the pivot re-fired every half second. The
smoothed root path is an EMA of unit vectors renormalised every step, and
such an EMA can never pass through a reversal — the step shrinks the vector
along its own axis and the normalise restores it. Past `PATH_REVERSE_COS`
(~100° between heading and path, at a real pace) the normalise now stands
down and the path shrinks through zero, flips at the crossing and regrows —
the commit a reversal is. A 90° corner sits at cos 0, above the gate, so the
strafe box and every other golden are byte-identical; a walking-speed bump
off a wall is under the pace gate and holds. Measured: the path flips ~10
ticks after a reversal and the pivot fires exactly once.

## Not verified

Both are measured, neither watched: `sprint stop` t 158, `sprint pivot`
t 158 in the studio, then play. The skid's `SKID_LEAN`/`SKID_HOLD`/`SKID_OUT`
and the pivot's `PIVOT_ROLL` are the knobs; `SKID_DECEL` and `PIVOT_ANGLE`
decide what counts.
