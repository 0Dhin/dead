# 0093 — The axe swings like an axe

**Status:** accepted, 2026-09-02 (branch `dhin`). Content only —
`content/weapons/melee.ts`, `content/weapons/axe/{entity,tune}.ts`,
`content/pawn/melee-clips.view.ts`, one range on the studio's Pose board —
plus the drawn-body test growing elbow columns. The goldens are
byte-identical (no golden scenario swings the axe). Pinned by
`site/test/axe.test.ts`; measured at the drawn body by
`site/test/axe-swing-pose.test.ts`; **looked at**, in the studio, at every
pose named below.

## The report

*"We are still having those issues … the sharp side of our axe head needs to
be in front and the side that is attacking. Lots of the time we are hitting
people with the wrong side of the axe head. Our regular axe attack should
have a little more of a side attack to it. Our charged axe attack looks
completely broken. Our block and block attack are looking good."*

After ADR 0092, which fixed the *timing* of the same complaint and did not
fix the complaint.

## What was actually wrong, in the order it was found

**1. The drawn axe is the pin.** The first suspect was the rig: the drawn
weapon rides the drawn HAND (ADR 0014) and the hand's wrist is clamped to a
cone, so on a clamped frame the visible blade is not the one the sim scored.
Measured tick by tick in the studio (`stage.stepOne` under
`boneWorldOf`, the drawn hand ⊗ `gripRot`⁻¹ against the pin): **0° on every
tick** of the quick cut and the charge. The clamp was not it.

**2. The pin's blade faced away from the target.** The edge gate scores the
bit against its own *travel*, and the descending cut passed it at 0.93–0.97.
Against a zombie's chest 1.2 m out it scored **−0.58**: the head's travel had
a component back toward the wielder, and the edge honestly led it — into the
floor beside the target. Watched at the impact frame: an arm straight out, the
haft continuing it like a pointer, the blade hanging under the head. The sim
and the player were both right about different things, and the gate had been
the only thing anyone measured.

**3. The axe was gripped like a sword.** `HAFT_RAKE` was 0.22 — "the haft
continues the line of the forearm" — because the clips are sword clips and a
sword does. An axe hangs *across* the fist, and at the end of a swing its
head is ahead of the hand on the arc with the bit facing what it is about to
hit. Along the forearm, the haft points at the target and the bit faces the
floor beside it, which is finding 2 from the other side.

**4. The cock was a backhand's.** `MELEE_COCKED` was `SwordRegularB`'s
wind-up: fist across the chest before the LEFT shoulder, head out over it.
That is where a right hand goes to wind up a stroke that travels *left to
right*. The weapon's only stroke went right to left. Watched: a stick held
out sideways over the shoulder. "Completely broken" is fair.

**5. There is exactly one axe stroke in the clip bank.** Surveyed every clip
for a fast stretch whose bit could face a target in front at any rake and
roll: `treeChoppingLoop` p 0.09–0.18 — a forehand from the right into the
front at neck height, 10–15 m/s at the actor's pace, the head from 0.86 m
outboard to dead centre a metre out, bit·target **0.90** and edge gate 0.88
at a hammer-style rake. Nothing else scored above 0.65 on facing while
passing the gate. It is the clip in which an actor chops something.

## The decisions

**The grip is a hammer's.** `HAFT_RAKE` 0.22 → 0.5, swept on the chop
against facing, the gate, and whether the head leads the hand:

    rake         0.22   0.35   0.50   0.65   0.80
    bit·target   0.50   0.64   0.79   0.87   0.90
    edge gate    0.97   0.96   0.93   0.91   0.88
    head lead   +0.13  +0.07   0.00  −0.07  −0.14

One number for every pose, so the socket derives from it and the wrist at
the carry is a trim, not a flex the hand has to hold.

**The roll is the chop's.** `MELEE_ROLL` 0.64 → 3.10, the third choice of
which strokes cut. A forehand from the right leads with the edge; the rise,
the carry's trail and any backhand lead with the poll, and the gate scores
them as the blunt hits they are.

**Every strike but the riposte is the chop.** `MELEE_DOWN` is
`treeChoppingLoop` 0.09→0.19 with a 12-tick raise out of the carry
(ADR 0092's `hold`); `MELEE_HEAVY` is the same clip from its READY frame,
0.00→0.19 over seven ticks; `MELEE_COCKED` *is* that ready frame — axe up and
out over the right shoulder, blade to the front — so the release has nothing
to throw. The chest's turn (`swingYaw`, 0.15 from 0.32) now ramps over the
stroke rather than snapping in at the first live tick, and the strokes pin
their grip past `REACH_MAX`'s 0.48 — the quick cut at 0.56, the heavy and
the still it opens from at 0.52 (the still is HELD with the chest coiled
into it, and at 0.56 the drawn arm measured 0.99 there, straight) — because
the clip's hand is out past the clamp on every frame and the drawn chest
leans 21° toward it:

    reach            0.48   0.52   0.56
    arm at impact    0.55   0.61   0.67
    hand off haft   0.062  0.059  0.056
    wrist, taps       80°    74°    69°

**The riposte is a poll bash.** `MeleeHook` is a backhand; at a forehand's
roll it leads with the hammer face on every tick (best `leadRoll` for the
edge: 2.6 rad, a hand re-cranked onto the haft). So `leadRoll` is gone, the
two damage profiles are one, and what lands is what ADR 0089 first called it.
Its motion — the half the report liked — is untouched.

**The block is re-swept, not preserved.** Authored absolutely, it kept its
blade and lost its wrist when the socket turned: 73° → 131°, on the cone, and
no roll alone brought it back. Roll × pitch × cross at the drawn body:

    roll  pitch  cross | wrist | bit (fwd, up, lat)
    0.0  −0.14   0.85  |  131° | 0.99 −0.09  0.10   ← what it was
    0.5  −0.50   0.50  |   86° | 0.77 −0.60 −0.22   ← this
    1.0  −0.50   0.50  |   73° | 0.47 −0.63 −0.61

The haft stands more upright and tips forward, the bit faces the enemy tipped
down toward them, at 13° more wrist than before. The last row is the old wrist
exactly with the blade turned off the enemy — the wrong half to keep.

**The carry's blade turns with the grip.** A relaxed hand with this grip
hangs the bit inward, edge to the thigh (55°); every other direction is
wrist. `carryRollTrim` −1.11 puts the edge a hand's breadth forward of the
thigh at 68°. Shifting the trim to keep the blade *where it was* (back along
the leg) was tried first and measured 138° — the cone, every frame, on the
pose a player looks at most.

## What it measures

Head, yaw frame, driven through the sim (`both2` probe, live ticks):

|                      | before (ADR 0092) | after           |
|----------------------|-------------------|-----------------|
| quick — bit·target   | −0.58 mean        | 0.90 / 0.92 / 0.91 (first three live) |
| quick — head speed   | 13 m/s            | 11–18 m/s       |
| quick — head path    | 1.05 m out, falls 0.68 → −0.17 | 0.83 m outboard → −0.16 across, 0.9–1.1 m out, neck height |
| heavy — speed        | 26 m/s, 1.36×     | 27 m/s, 1.49×   |
| raise, bit·travel    | −0.23 (windRoll −1) | +0.72 (windRoll 0) |
| riposte, edge gate   | 0.62 (cut)        | −0.98 (bash)    |

And at the drawn body (`axe-swing-pose`, same scenario):

| window            | hand off haft | wrist mean | frames > 105° |
|-------------------|---------------|------------|---------------|
| taps              | 0.057 → 0.056 | 75° → 69°  | 0.01 → 0.00   |
| riposte           | 0.086 → 0.087 | 73° → 93°  | 0.08 → 0.25   |
| charged           | 0.057 → 0.051 | 95° → 60°  | 0.07 → 0.00   |
| the hold          | 0.063 → 0.048 | 80° → 52°  | 0.47 → 0.00   |
| block             | 0.050 → 0.047 | 97° → 86°  | 0.00 → 0.00   |
| carry             | 0.048 → 0.047 | 31° → 71°  | 0 → 0         |

The riposte's wrist and the carry's are the two prices, and they are stated
in their constants.

## The elbow, measured and not fixed

"Bending the arm wrong" is the swivel — the pole the two-bone solve picks as
a by-product of `roll = asin(x/d)`. `WieldSpec.leadSwivel` exists for the
axe; every constant value of it was swept at the drawn body:

    leadSwivel   0     −0.5   −1.0   −1.5    0.5    1.0
    hand off    0.068  0.478  0.564  0.459  0.344  0.202   (taps, max, m)

A pole the weapon chooses throws the hand off the haft by half a metre
through the stroke, exactly as `rig.ts` recorded when the knob was added.
What the arm needs is a swivel derived per frame in the lead-arm pass from
the hand rotation the socket asks for; that is a framework change, it is in
PLAN, and it is not done here. What *is* done moved most of the read: the
cock's elbow is out over the right rather than pointing at the enemy, and the
stroke's arm extends to 0.67 at impact rather than 0.55.

## What is still owed to eyes

Every pose here has been looked at in the studio, paused, from the side, the
front and three-quarter — which is more than any axe change before it. None
of it has been *played*: the raise's timing in a hand, the follow-through
past centre, the off arm reaching for a haft it is not holding through the
chop (the clip is two-handed and the body lane has no per-side weight), and
first person. `/studio/anim/?scenario=axe%20swing` is the loop.
