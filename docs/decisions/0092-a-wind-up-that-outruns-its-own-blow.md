# 0092 — A wind-up that outruns its own blow

**Status:** accepted, 2026-09-02 (branch `dhin`). Content only —
`content/weapons/melee.ts`, `content/weapons/axe/entity.ts`,
`content/pawn/melee-clips.view.ts`, plus one slider in the studio's Pose
board. The goldens are byte-identical (no golden scenario swings the axe).
Pinned by `site/test/axe.test.ts` and measured at the drawn body by
`site/test/axe-swing-pose.test.ts`.

## The report

*"Our quick attack is using the backside of the axe head to attack instead
of the sharper blade front of the axe head. Also our charge attack is
raising our arm wrong, we seem to be bending the arm wrong and it is
raising in the wrong direction."*

Two reports, two different faults, and the first one is not what it sounds
like.

## The first: the fastest thing on screen was the poll going up

The edge gate says the quick cut is fine. Every live tick of it scores
0.93–0.97 on `sweepEdge`'s own dot, every hit it lands is recorded as a cut,
and `axe.test.ts` has asserted exactly that since ADR 0089. The bit really
is what touches the target.

What the gate does not look at is the **wind-up**, and the wind-up was the
attack as far as an eye was concerned:

|                         | head travels | peak speed | bit·travel |
|-------------------------|--------------|-----------:|-----------:|
| the raise (`blendIn` 7)  | 1.72 m       | 32.3 m/s   | −0.50      |
| the cut (12 live ticks)  | 0.88 m       |  5.0 m/s   | +0.95      |

**The wind-up was 6.4× the speed of the strike**, over twice the distance,
and a rising stroke on a single-bitted axe leads with the POLL by
construction — that is `MELEE_ROLL`'s deliberate trade, and it is still the
right half to keep. So the fast, big, poll-first motion was the raise and
the slow one was the cut. Told that a swing looks like a backhand slap with
the hammer face, the honest answer is that it was one.

The cause is that a strike had exactly one clock. `blendIn` — the pin
walking from wherever the weapon is up to the stroke's opening frame — ran
*inside* the strike's own ticks, so the raise's length was whatever was left
after the stroke had been placed. That is harmless when the two poses are
close (the overhead's throw out of a cock is 0.9 m) and a trap when they are
not: the carry hangs the axe head-down at the hip and the cut opens with it
high and a metre out front, so seven ticks had to cover 1.72 m.

## The second: the raise crossed the body at knee height

The hold rises to `MELEE_COCKED`, a mocap frame with the fist across the
chest before the left shoulder (ADR 0090). Both ends are honest poses. The
path between them was not.

`palmBlend` interpolates the palm's DIRECTION from the arm root, which is
what keeps the reach monotonic and the arm out of the chest — the right
mechanism, and ADR 0090 has the measurements that bought it. But the carry
points straight down and the cock points up-and-left, and the short way
round two directions like that goes through *left*. Measured on the shipped
raise, the axe head:

    charge      0.0    0.2    0.3    0.4    0.5    0.6    1.0
    head up   −0.42  −0.45  −0.47  −0.42  −0.12  +0.36  +0.90
    head lat  +0.62  +0.53  +0.37  +0.07  −0.37  −0.64  −0.64

It held knee height while it swept from 0.62 m outboard to dead centre —
the blade crossing the front of the wielder's own legs — and the fist did
not leave hip height until the hold was 40% in. That is not an arm raising
in the wrong direction so much as an arm not raising at all until it has
finished going sideways, and it had a second cost already recorded in
STATUS: the drawn hand left the haft by up to 0.14 m for five ticks
mid-raise, because that path drags the wrist across the belly where
`solveTwoBone`'s pitch/roll split is worst.

## The decisions

**1. A wind-up gets its own ticks.** `Strike.hold` is how many ticks the
strike stands on its opening frame before the clip starts to walk;
`swingAt` divides the span over what is left. The raise then gets
`blendIn` ticks to cover its own distance and the stroke gets the rest to
cover the stroke, and the two can be tuned against each other instead of
against one budget. A strike that declares no hold walks `t / ticks`
exactly, which is why the riposte did not have to move.

**2. A wind-up gets its own wrist.** `Strike.windRoll` turns the bit
edge-on through the raise and unwinds it over the ticks between the hold
and the first live one. One bit means one roll and one roll means the rise
leads with the poll — but it does not have to lead with it FLAT. A hand
raising a hatchet turns the head so the blade slices up through the air,
which is a roll about the haft, which is the one axis that cannot move the
head. Swept speed-weighted and then priced at the drawn body, because it is
free for the head and not for the wrist:

    windRoll        0    −1.00   −1.10   −1.25   −1.50
    bit·travel   −0.71   −0.23   −0.20   −0.10   +0.02
    wrist mean     75°     75°     76°     79°     83°
    at the cone   0.03    0.01    0.05    0.18    0.26

−1.00 is the whole of what is free, and it is *better* than no roll at the
cone because the same turn unwinds some of the carry's. The rolls that
reach a perfect zero pin a quarter of every swing's frames at
`GRIP_WRIST_MAX`, which is a hand cranked onto the haft, and they are not
worth it — the rest of the distance is bought with the wind-up's ticks.

**3. The chest turns into the blow, not while lifting the axe.** The
`swingYaw` ramp starts at the end of the hold rather than at tick 0. Carried
through the raise it put the head 0.27 m further across the body at the top,
which is 0.27 m the wind-up then had to fling it. And it no longer unwinds
*inside* the strike: that envelope's length was an accident of where the
live window closed (four ticks read as a follow-through, one read as a
0.19 m sideways snap on the final frame), and the return home already has an
owner in `blendOut`.

**4. The raise passes through the tap's own opening frame.** The hold goes
carry → `MELEE_DOWN`'s opening → `MELEE_COCKED`, both legs around the
shoulder. So the axe goes UP in front on the carrying side and only then
crosses at head height, where a bat is cocked — and a hold's first half is
a tap's raise, which is the right thing for a button that cannot yet know
which of the two it is going to be. The body agrees without being told:
`melee-clips.view.ts` already fades the cocked clip in over the second half
of the charge.

**5. The body gathers into a wind-up instead of snapping to it.** The
framework's swing weight eases at 26/s, so the torso is fully on the clip
inside three ticks. That is right for a strike that starts on tick 0 and
wrong for one that spends sixteen being raised — the chest would arrive at
the top of the arc while the axe was still at the hip. The body holds the
same frame the pin does and ramps its authority over the wind-up, and the
carry stance yields by the same curve, so the torso is never posed by
neither.

## What it measures

The quick cut, driven through the sim:

|                | before      | after      |
|----------------|-------------|------------|
| wind-up peak   | 32.3 m/s    | 15.8 m/s   |
| strike peak    |  5.0 m/s    | 13.0 m/s   |
| ratio          | **6.4×**    | **1.2×**   |
| raise bit·travel | −0.71     | −0.23      |
| total          | 26 ticks    | 26 ticks   |

The overhead is retimed on the same argument — a 6-tick throw, then eight
ticks of fall at 17.5 m/s — so it stays the fast one (1.35× the quick cut's
strike speed, which is the bar `axe.test.ts` already held).

And at the drawn body (`axe-swing-pose`, the same scenario before and after):

| window               | hand off haft | wrist mean | at the cone |
|----------------------|---------------|------------|-------------|
| taps                 | 0.056 → 0.057 | 75° → 75°  | 0.03 → 0.01 |
| riposte              | 0.086 → 0.086 | 75° → 73°  | 0.08 → 0.08 |
| charged overhead     | 0.057 → 0.057 | 96° → 95°  | 0.11 → 0.07 |
| **the hold, raised** | **0.141 → 0.063** | 93° → 80° | 0.67 → 0.47 |

The last row is the one ADR 0090 named and left open. Routing the raise up
before it crosses more than halves it, which is the second time on this
weapon that a pose fault and a solver fault have turned out to be the same
fault.

## What this does not fix

**The elbow.** `WieldSpec.leadSwivel` exists, nothing sets it, and the
measurement in `rig.ts` that says why still stands: a constant pole vector
fights the refinement pass that keeps the hand on a moving weapon. The
report said "bending the arm wrong", and what is fixed here is where the
HAND is asked to go — which is most of it, on the numbers above, and not
all of it. An elbow that follows the hand's roll is still owed.

**And nobody has looked at any of it.** Every number here is headless. The
loop is `/studio/anim/?scenario=axe%20swing`, and RULES C2/C3 apply: a
number is trustworthy, a screenshot is evidence, and neither is a verdict
on feel.
