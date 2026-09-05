# 0112 — A stop is a transition, and a ledge has an end

**Status:** accepted, 2026-09-05 (branch `dhin`). Client: the foot IK's idle
handoff, the eased sink and the banded rocker and strafe rock
(`rig/foot-ik.ts`), the settle envelope and the stance ramp (`rig.ts`,
`RigInst.settleT`/`stanceIn`), the hang module rewritten
(`rig/states/hang.ts` — the lean, the arête grip, the reach, the three-beat
mantle with its own leg solve and the feet handoff), `reachArm`'s
`midlineIn`, the `wantIK` gate on a body-owning move. Engine:
`AnimFlags.HANG_REACH_L/R`; the anim flags word widened to two bytes on the
wire (protocol 11). Body: the refused shimmy on the flags (`moves/hang.ts`),
the climb's three-beat curve and `MANTLE_TICKS` 60 (`moves/mantle.ts`,
`tuning.ts`). **A CONTENT re-stamp was needed.** Pinned by
`site/test/pawn-stop.test.ts` and the new halves of `site/test/hang.test.ts`;
one new studio scenario (`hang ledge end`). **A deliberate feel change under
G2: every golden re-baselined.**

## The ask

*"Improve how we hang — the arm positions or something seems off. When we
are wall hanging and get to the edge of the wall, the hand at the edge is
just hanging up in the air not attached to anything; add some kind of cool
animation there. When we stand up from the wall hang, greatly improve how
that looks and feels. And when we are walking forwards, sideways, whatever,
and stop really fast, the character sort of teleports into the idle pose."*

Every one of the four was measured before it was touched, on the studio's own
scenarios driven headless per tick, and every fix is stated against the
number it moved.

## The stop — three pops on one frame

On `sprint stop`, the frame the rig's speed crossed its idle line (0.25 m/s):

| what | one frame |
|---|---|
| the swing foot, planted under the hip by the idle branch | **559 mm back, 170 mm down** |
| the pelvis, as the standing idle entered at its full weight shift | 55 mm |
| the pelvis, two frames earlier, as the stop-settle landed at full depth | 30–43 mm |
| a planted foot on a walk stop, as the toe-off rocker vanished | 92 mm of shin |
| the pelvis on a strafe stop, as the strafe rock vanished | 33 mm |

None of it was the spring (ADR 0110): every one was a target that moved by
a body length on a frame, and a spring that carries velocity carries that
too. The fixes are all about where the target comes from:

- **A foot the stride left in the air lands where it IS.** The idle branch's
  first plant goes under the foot's own last target, not under the hip; a
  foot still off the ground, or one left more than `IDLE_STEP_DIST` behind,
  takes the idle's own step down from there — the same 0.24 s step a standing
  body already used to re-place a drifted foot. A stepping foot is excluded
  from the reach backstop, which otherwise dropped the pelvis 6 cm to reach a
  foot on its way home.
- **The settle is an envelope**: in over `SETTLE_IN` (0.06 s, the landing's
  own compress), held while the deceleration lasts, then the tail it always
  had. It used to be set to 1 on the frame.
- **The idle settles onto its stance**: `stanceIn` eases toward 1 at 4/s while
  the body stands and is dropped at once when it does anything else; the
  weight shift scales by it. A body that has just stopped is square on both
  feet, and lounges onto a hip over the next half second.
- **The sink is eased** (`SINK_EASE`, 10/s) and scaled by the IK's own weight;
  the toe-off rocker and the strafe rock are banded out under a slow walk.
  The sim sheds 40 % of its speed a tick, so anything read straight off it
  moves in one frame.

Measured after, over every direction of stop (sprint, run, strafe, backpedal,
diagonal): no foot moves more of the body in one frame than the stride did,
the pelvis never steps more than 30 mm, and both feet are planted and still
half a second after the body is. What remains is the sim's own deceleration
showing through — the run's sink lets go over three frames rather than one.

## The hang — the lip was out of reach

The hands drew **25 mm under the lip and 50 mm short of it**, at full
stretch, arms angled forward. The geometry said why: the sim pins the body
1.0 m under the lip and 0.37 m off the face, the shoulders sit 0.557 m up the
spine, and the old pose held the chest 8° BACK — so the shoulder was 0.43 m
from the face and 0.44 m under the lip, and the wrist target (a palm's
length behind the fingers, a palm's thickness above the top) needed 0.65 m of
a 0.573 m arm. The solver clamped along the line.

**The body leans INTO the wall** (pelvis 0.10, belly 0.12, chest 0.15 rad):
the shoulders come 0.12 m toward the face and the reach drops to 0.55 m,
inside the arm with a 43° bend at the elbow. The chest front still clears
the face by ~0.13 m. The grip's hook sits 0.025 m past the edge rather than
0.05. The FK fallback the IK overrides is stated in the SAME representation
the solve returns (2.8 rad, not −4.2 ≡ 2.08): the write-out spring eases the
raw number, and a target on the far side of the wrap carries a blend round
the back of the head. Measured after: the wrist 4 cm over the top and 2 cm
outside the face — where the geometry puts it.

## The end of the ledge — the corner, and the reach

The sim stops a shimmy where the lip runs out: the body's own grip point has
to have top under it, so the capsule parks with its centre AT the corner —
and the outer hand, a shoulder's width further along, drew **0.19 m past the
end of the crate**.

**Derived, like the shimmy.** Every replica can see the ledge. `hangArms`
probes down under each hand's grip; where the top is missing it bisects
toward the body for the corner (`findLedgeEnd`, five halvings of the reach,
6 mm), and any hand's grip clamps to the corner. The corner-side hand goes
further: it **wraps round the arête** — palm on the side face 6 cm below the
top, fingers curled over the edge, wrist outside the block. Not the top
inboard of the corner, which is a hand crossing to the body's midline and
which the arm's inward-roll clamp refused (measured: 17 cm short). That hand
alone is allowed 0.6 rad more inward roll and may cross the driver's midline
clamp (`reachArm`'s `midlineIn`), because with the chest rolled toward the
corner the chest's midline runs through it — the clamp alone pushed the hand
9 cm off. The body turns to look round the corner: a small chest yaw (0.1 —
a yaw carries the INNER shoulder into the face, and at 0.32 the inner elbow
drew 54 mm inside it), a head peek of 0.55, the outer shoulder dropping, the
hips swinging away, and the body hanging back 0.1 rad to look.

**The reach past it is on the wire.** A push the lip refuses moves nothing,
so the one thing about a corner a replica could not derive is that the stick
is still pushing. `driveHang` puts it on the flags (`HANG_REACH_L/R`, bits
9–10, read only while `HANG`), and the rig has the outer hand let go of the
corner and feel along the wall for the hold that is not there: out 0.32 arm
lengths past the corner, over the edge and 0.14 down the far side, fingers
open, palm turned along the face — a pat every 1.1 s while the stick is held,
and back onto the corner when it lets go. The flags byte had no room: it
ran out at bit 7, and bit 8 — the pawn's flashlight latch — was being
truncated off the wire. It is two bytes now (protocol 11).

## The mantle — a pull, a crest, a stand

The climb rose the whole way first (done by two thirds of the clock) and slid
in afterwards, an elevator and a conveyor; the hands pressed the lip while
the legs hung; and on the frame the ground probe found the top, two thirds
of the way up, the standing foot IK planted a foot under the hip — **138 mm of
foot and 73 mm of pelvis in one frame**.

**The sim's curve has three beats** (`MANTLE_PULL` 0.38, `MANTLE_STAND` 0.7,
60 ticks): the PULL rises 45 % of the height and goes nowhere else; the CREST
rises to standing height while coming in only 18 % of the way — and it cannot
come further, because the capsule is a collider and may only cross the face
once its bottom clears the top (tried: 55 %, and Rapier kicked the body 12 cm
up); the STAND walks the rest of the way in over a hooked foot, with a 5 cm
overshoot that settles.

**The rig's beats are cut to it**, mixed by the height-derived progress it
always used: PULL — chest to the wall, the lead knee driven up, the trailing
toe pushing off the face, the elbows closing to 154° as the shoulders reach
the hands; CREST — the whole body folded 0.62 rad forward over the hands, the
palms sliding 0.12 arm lengths in onto the top, the LEAD FOOT HOOKED on the
top by the move's own leg solve (`mantleLegs`, the foot IK's solve against
the same pelvis frame) from 0.16 to 0.44 of the climb; STAND — a step-up
off that foot, the trailing foot landing beside it (0.56–0.9), the hands off
(0.6–0.82), the torso arriving with a 3° arch that settles. The arm targets
under the solves follow the solve's own path (up, then pressing down in
front, then to the sides), for the same wrap reason as the hang's fallback.

**The feet hand over.** A body-owning move now owns its feet (`wantIK` gates
on `mv.ownsBody`), and when a climb that topped out ends, its two foot points
become the standing IK's plants — planted, targeted, not stepping — so the
IK's first solve is the pose the climb left. The reach drop is zeroed while
the IK is off (a stale one landed whole, 31 mm), and the sink is scaled by
the IK's weight. Measured after: the lead foot is on the top before the
body's centre passes the lip, both are on it within a centimetre at the end,
no frame through the climb and its handoff moves the pelvis more than 40 mm
or the lead foot more than 200 mm relative to the body.

## Rejected

- **A time floor on the swing foot** while decelerating, so it always lands:
  it would speed up a slow walk's own swing. The idle step at the flip covers
  the case in one place.
- **A spring on the root sway** to cover the idle's entry: it would attenuate
  and lag the strafe rock at a run (ω 22 against a 14 rad/s rock). The ramp
  is the idle's own.
- **The mantle coming in while it crests**: the collider forbids it (above).
- **The corner hand gripping the top inboard of the corner**: the roll clamp
  forbids it, and it is not what a hand does with a corner.

## Not verified

Looked at as STILLS on real hardware in the studio (`hang + mantle` t 300 /
398 / 414 / 426, `hang ledge end` t 300 / 440, `sprint stop` t 163): the
hang reads as a hang, the crest folds over the hooked foot, the outer hand
sits on the corner with the head turned to it, the stop is a skid with both
feet down. Not PLAYED, and a still says nothing about motion. The looks owed: the hang from the side (does the
lean read as hanging or as leaning?), the catch's arm swing (a straight arm
sweeps through the face for two frames on its way to the lip — 15 cm, the
same as before, now noted), the arête grip and the pat, the crest's fold and
whether the trailing foot's swing-through (up to 230 mm a frame) reads as a
kick or a flicker, and the stop's settle against the skid. Frames to seek:
`hang + mantle` t 300 / 395 / 412 / 425, `hang ledge end` t 275 / 300 /
440, `sprint stop` t 158–175.
