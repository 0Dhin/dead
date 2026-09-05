# 0106 — Flight is a pitched body, and a beat has a clock

**Status:** accepted, 2026-09-04 (branch `dhin`). Framework: the rig's
`FLY_MOVE` (`rig/states/fly.ts`, in `STOCK_MOVES`), the STATE CLOCK on
`RigInst` (`curState`/`prevState`/`stateT`/`prevFlags`) and its lane on the
pose-clip seam (`PoseClipCtx.state`/`prevState`/`stateT`/`flags`/`prevFlags`),
`RigRenderer.beatsOf`, `Scenario.wearing` in the stage. Content: the flight
in `content/pawn/gait-clips.view.ts` (two baked clips, `FlyingForward` and
`FlyingForwardSuper`), the ignition and the cut. Studio: `fly forward`, and
`hover` rewritten to wear a pack. **A CONTENT re-stamp was needed** (the
bake). The goldens moved for `hover` alone, deliberately — see below.

## The report

*"When we use the jetpack and going forward, the pose for our body should be
improved; the upper body should bend forward just slightly so that the
jetpack fire shoots us forward a bit."*

## What was actually drawn

Measured before writing anything. The pawn's hover policy already had a
forward tip (`FLY_TIP` 0.4 rad at the fly speed) and an inertia layer (ADR
0081). Neither was ever seen with a gun in hand, because the whole layer
stood down at `wield` — on the sound argument that a held weapon is seated in
the chest and an authored torso swings it — and this pawn holds a weapon most
of the time. What a flier with a gun drew was the framework's own
`HOVER_POSE`: belly +0.22, chest +0.28, head −0.4 — a torso leaning **back**
29° with its head down 23°, legs trailing. A jetpack that reads as being
dragged, which is the report.

Two clips in the bank had never been measured: `FlyingForward` and
`FlyingForwardSuper`. Both are PRONE — the root pitches 91° — with a flat
spine (−1°), the head up 19°, knees at ~28° and feet pointed 55°. `Forward`
holds the arms at the sides; `Super` puts them overhead. The lean lives in
the root channel, which the table keeps apart (ADR 0004): a clip cannot turn
the skeleton.

## The decisions

### The lean is the rig's root, on the swim's precedent

`FLY_MOVE` is a move module that suppresses nothing and owns nothing: the
driver's hover stance and content's clips still pose the body, the wield
keeps its arms. It adds the one thing a clip cannot — a whole-skeleton PITCH
into the travel by horizontal speed (`FLY_PITCH_MAX` 0.55 rad at
`FLY_PITCH_SPEED` 7 m/s, the pack's own level cruise being 8.2), a felt-
acceleration term that dips the nose on a surge and flares it on a release,
and a roll into a turn by yaw rate. With a weapon the pitch gives up a third
(`FLY_ARMED`): the wield IK reaches a level gun from a pitched chest, and past
that the reach reads as a stretch. The thrusters are drawn off the chest, so
a pitched body tips its exhaust back — the push-forward read is free.

### A gun takes the arms, and nothing else

Content's hover layer now gates only `armW` on `wield`. The flight clips'
spine is flat, so the chest the gun rides is barely moved by the clip; the
pitch is the root's, which the wield already solves against. The stance,
the trail, the head counter and the inertia layer pose an armed flier the
same as a free one. `pawn-gait.test.ts` was rewritten from "stands down for
a weapon" to "gives a weapon its arms, and nothing else".

### The two stances, and the climb's arms

`levitateIdle` (holding station) crossfades into `flyingForward` on the same
speeds the rig pitches on — the bands are imported from the fly module, one
definition. `flyingForwardSuper` differs in the arms alone and is driven by
`vy`: a body hauled straight up throws its arms overhead like something
lifted from the back; a cruise holds them at its sides.

### The state clock

Every edge beat — an ignition, a thrust cut, a wall catch, a kick, a peel —
is a quarter-second thing that happens AT a change of state, and the only
honest driver for one is "how long since, and from what". The rig keeps
`stateT` (seconds since the replicated state changed), `prevState` and the
flags of the previous state, and hands them through `PoseClipCtx`. The same
shape as `landT`: a clock the rig keeps, an envelope content states. The
ignition (a yank: arch, arms out, legs swing back over 0.28 s) and the cut
(the sag PLAN called "the missing first beat of the descent": shoulders and
head drop, knees fold, over 0.3 s) are the first two readers; ADR 0109's wall
beats are the next four.

## The scenarios had never flown

The `hover` golden pinned a body standing on the floor. Since ADR 0076 made
this pawn's flight a grant from a worn pack, the toggle key did nothing bare,
and the scenario pressed the toggle. `Scenario.wearing` boots the pawn with a
prop in a gear slot; the flight scenarios wear a jetpack and hold JUMP; and
they ALSO press the toggle with an up-stick, because the frozen golden pawn
predates the grant and flies on the toggle — each body ignores the other's
key. The stage skips a prop its pack does not know (the frozen pack carries
no jetpack), and the hover golden is re-baselined at a frame that is in the
air. The five new scenarios are `studioOnly`; their parity claims are carried
by `site/test/pawn-fly.test.ts` and `wallclimb.test.ts`.

## Measured, headless

`fly forward`: upright (< 1°) thrusting straight up; 25° of pelvis pitch at
5.2 m/s horizontal while still climbing at 10.9; the cut at t 280 declares
FALL on the frame and the pitch eases from 25° to under 3° in 0.9 s.

## Addendum, same day: the arms were watched, and the climb clip is out

*"When we are using the jetpack and moving forwards our arms rotate weird and
point straight forward. We do not like the forward flying arms in front."*

`flyingForwardSuper` is the whole of it, and the defect is a pole. Its
overhead shoulders retarget onto the YXZ euler singularity — measured, z lands
at **+175° on the left and −177° on the right**, values that are only
nominally 175 rather than −185. Blended against the cruise stance's ∓32° that
does not interpolate, it **sweeps**: measured across the climb band, the left
shoulder crossed **−32° → +121° → +175°** as `vy` went 3 → 9. What a player
sees is the arms rotating through the body and ending up in front. It is ADR
0090's lesson one joint further up — an authored pose near a pole cannot be
lerped in eulers — and this file's own crossfades gave it every chance to
show.

So the clip is **unbaked** (nothing reads it, which is the bake list's rule)
and the arms are authored instead: a sweep BACK that grows with the same
speed band the root pitch uses (`FLY_ARM_BACK` 0.5 rad, with a spread and an
easing elbow), over the flight stance's own shoulders, which are a plain hang
with a wide spread and nowhere near a pole. A vertical climb has no forward
travel, so the sweep is nil and the arms simply hang — which is what a body
hauled straight up does anyway, and it costs no second clip.

Measured after: the upper arm goes from **37° behind vertical at a hover to
horizontal at cruise**, monotonically, and never crosses in front at any
speed. The euler delta is only 14° of that; the rest is the root pitch tipping
the shoulder over the same band, which is the two halves agreeing.
`site/test/pawn-gait.test.ts` pins the monotonicity, which is the shape of the
defect rather than the pose.

## Not verified

The pitch amount, and whether an armed flier's reach to its gun reads right at
20°, are still looks: `/studio/anim/?scenario=fly%20forward&t=240`, then the
pack in the game.
