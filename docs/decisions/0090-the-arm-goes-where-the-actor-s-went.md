# 0090 — The arm goes where the actor's went

**Status:** accepted, 2026-09-01 (branch `dhin`). Supersedes the authored
arcs of [ADR 0089](0089-the-edge-is-what-hits.md) (sections 2 and 5); the
rest of 0089 stands. Sim + render, CONTENT re-stamped. Goldens unmoved.
Pinned by `site/test/axe.test.ts` (every strike is a clip segment, the palm
never goes behind the shoulder, the riposte's edge), `axe-swing-pose.test.ts`
(the drawn hand on the haft through the riposte and the hold).

**Where:** `content/weapons/melee.ts` (`MELEE_HEAVY`, `MELEE_COCKED`,
`MELEE_RIPOSTE`, `REACH_MIN`, `Strike.leadRoll`/`offset`),
`content/weapons/axe/{entity,tune}.ts`, `content/pawn/melee-clips.view.ts`,
`packages/client/src/render/rig.ts` (the arm clamps yield for a held melee
weapon).

## The report

*"When we charge the axe attack our arm will bend backwards and then the
attack finishes the backwards circle, which is not how an arm moves and
shouldn't be possible. The block looks good but the block attack animation
is not smooth. Learn from the clips how arms should move."*

## What was wrong

ADR 0089 authored the cocked still and the overhead as lists of keys in the
yaw frame. The still put the fist by the ear, 0.16 m BEHIND the shoulder
plane, and the raise swung the palm around the shoulder through z +0.5. A
target behind the shoulder is one the two-bone solve reaches only by flipping
the elbow, so the drawn arm bent backwards; the spline then carried the head
over the top from there, finishing the circle. The poll bash turned the head
a half-turn in 0.1 s and thrust 0.15 m; it read as a twitch.

None of that can happen to a frame an actor performed. The bank has eleven
one-handed melee clips, every one of them measured before this pass and none
of them with the hand behind the shoulder.

## The decision

**Every strike and every still is a segment of a mocap clip**, and the pin
walks it through `clipArc` exactly as the quick cut always has. The authored
`ArcKey` machinery is deleted.

| | clip | what it is |
|---|---|---|
| quick cut | `SwordRegularARec` 0.30–0.80, 26 ticks | unchanged |
| **cocked still** | `SwordRegularB` at 0.38, held | the actor's wind-up before the set's over-the-top cut: fist across the chest before the left shoulder, elbow 56°, head high over that shoulder and 0.44 m in front. An axe cocked like a bat |
| **overhead** | `SwordRegularARec` 0.25–0.80, 18 ticks | the quick cut's own fall, opened a frame earlier and played half again as fast; the aim of 0089 on top |
| **riposte** | `MeleeHook` 0–0.25, 12 ticks, dropped 0.3 m | the hook's punch out of a chest-high guard, a forehand across the front |

The heavy's blend-in is the THROW: four ticks from the cocked fist to the
raised opening, around the shoulder. The body under each is the same segment
its pin walks, so the drawn hand is where the clip's hand was.

`SwordRegularB`'s own strike was measured and not used: the actor's cut goes
over his head and lands far right at 1.0–1.5 m above the body centre, over
a standing zombie's head, and 0.3–0.5 m out. It is a flourish. Its wind-up is
the still.

## Four things measured on the way

1. **The riposte's edge needs a wrist.** A punch rolls the forearm so the bit
   sits ~63° off its travel (edge · travel 0.45, under the gate: a blunt hit).
   `Strike.leadRoll` turns the weapon about its own haft — the grip sits on
   that axis, so the hand does not move — held through the live window and
   released over the recovery. Swept: −1.0 reads 0.94 on the worst tick,
   −0.8 reads 0.90, +0.4 turns the poll in. Shipped at −0.8: 46° of wrist,
   what a hand does turning a hatchet's bit into a hook.
2. **The riposte is dropped a hand's breadth** (`Strike.offset`, −0.3 m). A
   punch is thrown at a face, and an axe on that fist cut the air over a
   standing zombie's head (1.5–1.7 m). Dropped, the head runs from that
   head's height to its knees. The drop also kept the drawn hand on the
   haft: at the clip's height the wrist hit its cone past 0.18 of the clip
   and the refinement that keeps the hand on a moving haft threw it 0.31 m
   wide; at −0.2 it measured 0.087 and at −0.3, 0.054 all the way.
3. **A held melee weapon frees the arm clamps** (`render/rig.ts`). The
   midline and inward-roll clamps relaxed only through the swing window
   (ADR 0074); the cocked still is not a swing and its fist crosses the
   chest, and measured 0.29 m of hand off the haft. They now yield for the
   whole time a weapon that can swing is held. Guns keep their clamps and
   their bytes.
4. **Blends carry the orientation around the shoulder.** `palmBlend` (0089)
   blended palms about the arm root but nlerped the orientation in place, so
   the weapon turned while the arm swung under it and the wrist conform
   measured 132° through the raise with the hand 0.19 m off. Each end pose
   is now carried rigidly to where the palm is and the blend is between the
   carried poses. The raise measures 0.14 at its worst tick, five ticks of
   the thirty-four.

And one near-side floor: `REACH_MIN` 0.40 beside `REACH_MAX`. The hook opens
with the fist 0.31 m from the shoulder; the drawn arm asked for that put its
hand wide. Nine centimetres of fist-to-chest that nobody can see.

## The numbers

Yaw frame, origin at the body centre, `SHOULDER` at y 0.557. From the arc
probe and the drawn-body trace (`axe swing sweep`):

| | cocked still | overhead (full) | riposte |
|---|---|---|---|
| palm from the shoulder | (−0.40, +0.21, −0.16) | 0.48 throughout | 0.40 → 0.48 |
| head | (−0.64, 0.90, −0.41) | opens (0.07, 0.92, −0.97); window y 0.73 → −0.12 | window y ~0.5 → 0.0, 0.7–0.9 out |
| edge · travel, live, worst | — | 0.99 | 0.90 |
| head step per tick, live, max | — | 0.133 (> the 0.13 ball) | 0.27 |
| drawn hand off the haft, max | 0.14 (mid-raise), 0.06 held | 0.057 | 0.053 |
| drawn wrist, mean / max | — / 138° | 96° / 120° | 73° / 127° |

Every palm of every strike and every step of the raise stays in front of
the shoulder plane (pinned).

## What is NOT verified

Nobody has watched it. The numbers say the arm goes where an actor's went
and the hand stays on the haft; whether the cocked still reads as READY and
the riposte reads as an attack rather than a flinch is a look. The wrist
still touches its cone on the heavy's worst frames and on the cocked still
(138°): the twist the IK chooses is not the actor's, and the elbow that
would follow the hand's roll is still owed (`docs/melee.md`, still open).
