# 0091 — A move that keeps the bob keeps the ground gait

**Status:** accepted, 2026-09-01 (branch `dhin`). Render only; the goldens
are byte-identical (the frozen pack has no pose clips, and with no `poseClip`
the driver's order is unchanged). Pinned by `site/test/wallrun-legs.test.ts`
on the LIVE pawn.

**Where:** `RigRenderer.pose` in `packages/client/src/render/rig.ts` — the
`poseClipCtx` calls and the `overGait` dispatch.

## The report

*"The wall run stopped working a while ago when we changed how our jump
works. The legs are no longer running along the wall, they just sort of
freeze and don't move while we glide across the wall."*

## What happened

The wallrun composes OVER the gait on purpose (`MoveModule.overGait`): the
driver writes the run's leg pump, the move presses the legs into the face,
everts the feet and tilts the whole skeleton, and the stride keeps going
inside the tilt. That still held for the frozen golden pack, which is why no
golden moved.

The shipping pawn has pose clips (ADR 0082: the air belongs to the clips).
A body on a wall is airborne, so `PoseClipCtx.mode` read `'air'`, and
`applyAir` laid the jump's leg arc over the gait at 0.9 authority — the leap's
tuck easing into the fall hold, driven by `vy`. Measured on the live pawn
through the `wallrun R` scenario: the thighs made one slow move from the
tuck (L 0.40, R 0.69 rad) into the hold (L 0.39, R −0.08) across the whole
run, one reversal, no stride. At constant height they would not have moved
at all.

## The decision

The driver already knows which moves run while airborne: `Keep.BOB` — "the
gait bob keeps running even though the body is airborne (wallrun)". A move
that keeps the bob keeps the ground gait, so content is told it is on the
ground: `poseClipCtx` receives `airborne && !mv.keepsBob`. The pawn's clips
then paint the run at the body's speed along the face, and the driver names
no state to do it.

And the move's own shaping now runs AFTER the authored gait: its press-in and
eversion are offsets on the stride, and a clip lerping the legs toward its
own frame scaled them away when they were written first. With no `poseClip`
the order is what it was.

After: the thigh scissor reverses every ~12 ticks by ~2 rad across the run
(−0.69 → +1.05 → −1.00 → +1.05), a run's cadence. The test counts reversals
with a real swing behind them, not the range: the frozen legs had a range of
0.5 rad from their one drift, and a range alone passed.

## Not verified

The stride on the wall is measured, not watched: whether the everted feet
still read as pressing the face under the clip's legs, and whether the
15 Hz-limb glide (ADR 0088) is visible on a wall at shed level, are looks.
