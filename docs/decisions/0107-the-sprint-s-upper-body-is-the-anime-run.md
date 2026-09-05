# 0107 — The sprint's upper body is the anime run

**Status:** accepted, 2026-09-04 (branch `dhin`). Content only:
`content/pawn/gait-clips.view.ts` (a third gait layer), `RunAnime` baked.
**A CONTENT re-stamp was needed** (the bake). Goldens untouched — the frozen
pack has no pose clips.

## The report

*"Our full speed sprint could potentially learn from the runAnime 1 clip."*

## What the sprint was

The authored share of the gait fades out between 8 and 11 m/s (`FADE_IN`,
`FADE_OUT`) because `sprintLoop`, authored at 2.9 m/s, plays at 1.95× by
`SPRINT_REF` and reads as a sped-up run. It handed over to nothing: a full
sprint was the procedural gait alone — a symmetric sine arm pump on a
constant lean. Measured in rig space, `sprintLoop`'s arms barely move
anyway: 14° of swing, 19° of sweep, elbows locked at 78–93°, head 18° up.

`runAnime` had been rejected twice, correctly, for its FEET: lowest at
p 0.33 and 0.67, so the foot IK has no honest footfall to plant on. Measured
above the hips it is a different clip: 60° of arm swing, 95° of sweep, elbows
working 50–128°, a level head, 19° of spine — and its thighs peak forward at
p 0.83 and 0.33, exactly half a cycle apart.

## The decision

A third gait layer, `legW: 0`. The near pawn's legs are the IK's regardless
(the file's own header measures this), so the footfall objection has no
purchase on a layer that never writes a leg. It is locked on the THIGH rather
than the heel (`strikeP` 0.83 against the rig's own left-thigh peak at
`RIG_STRIKE_P`), because the thighs are what the arms counter and the arms
are what this layer is for. It bands in from 7.5 to 10.5 m/s at 0.7 authority
— higher than `GAIT_MAX`, since this clip IS the look of the sprint and the
procedural drive reads through the remaining third — crossing the run clip's
fade-out, so the authored share never dips on the way.

The three ground layers now go through `blendWeights`: the walk/run pair had
been two nested calls, leaving the generated pose reading at 25% halfway
through their crossfade rather than the 45% meant. A small feel change on
the crossfade, and the trap the helper exists for.

## Not verified

The sprint has not been watched at full speed — `walk → run → sprint` in the
studio, then play it. Knobs: `SPRINT_IN`/`SPRINT_FULL`/`SPRINT_MAX`, and the
`strikeP` if the arms ever read as fighting the legs.
