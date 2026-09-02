# Melee — the axe, and the base every one-handed weapon after it stands on

*Researched and BUILT 2026-08-28. **Cut back to one strike and re-measured
2026-08-29** — read the amendment below before the body, because the body still
describes the three-attack chain it replaced.*

---

## AMENDMENT, 2026-09-02 (later) — the axe swings like an axe

ADR 0092 fixed the timing of "it attacks with the back of the axe head" and
did not fix the complaint. Watched, then measured against a TARGET rather
than against the head's own travel: the descending cut's bit faced −0.58
against a chest in front (the gate scored it 0.95 — it led its travel, into
the floor beside the target), the grip was a sword's (`HAFT_RAKE` 0.22, the
haft continuing the forearm), and the cock was a backhand's wind-up on a
forehand weapon.
[ADR 0093](decisions/0093-the-axe-swings-like-an-axe.md) has the survey.

What stands: `HAFT_RAKE` 0.5 (a hammer's grip), `MELEE_ROLL` 3.10 (the
chop's), every strike but the riposte a slice of `treeChoppingLoop` — the one
clip in which an actor swings an axe at something — with the cocked still as
its ready frame, out over the right shoulder; the riposte a poll bash by
construction; the block and the carry re-swept at the drawn body for the new
socket; `Strike.reach` 0.56 on the strokes. Still owed: the elbow (every
constant `leadSwivel` throws the hand off the haft — measured — so it is the
rig's per-frame derivation or nothing), and playing it.

## AMENDMENT, 2026-09-02 — a wind-up that outruns its own blow

Watched, and the report came back in two halves: the quick cut *attacks with
the back of the axe head*, and the charge *raises the arm in the wrong
direction*.

Neither is what it sounds like, and
[ADR 0092](decisions/0092-a-wind-up-that-outruns-its-own-blow.md) has the
measurements. The first is not the edge gate failing — every live tick of
the cut scored 0.93–0.97 and every hit was recorded as a cut. It was the
WIND-UP: `blendIn` ran inside the strike's own ticks, so seven of them had
to carry the head 1.72 m from a head-down carry to a high opening, at
32.3 m/s, against a cut that then fell at 5.0. The fastest, biggest motion
in the attack was the raise, and a rising stroke on a single-bitted axe
leads with the poll by construction (`MELEE_ROLL`). The second is
`palmBlend` walking the palm's direction from the arm root: the short way
from "straight down" to "up and left" goes through *left*, so the head held
knee height (y −0.42) while it swept across the front of the wielder's own
legs, and the fist did not leave the hip until the hold was 40% in.

What stands now: `Strike.hold` gives a wind-up its own ticks (the stroke
plays over what is left, so the raise and the blow can be tuned against each
other rather than against one budget); `Strike.windRoll` carries the bit
edge-on up through the raise and unwinds it into the fall; `swingYaw` ramps
from the end of the hold and no longer unwinds inside the strike (`blendOut`
owns the return); the charge rises through the quick cut's own opening frame
before it crosses to the cock; and the body gathers into a wind-up on the
same curve instead of snapping to the top of the arc in three ticks. The
quick cut's wind-up:strike speed ratio is 6.4× → 1.2×, and the drawn hand's
worst mid-raise gap — 0.14 m, named under "Still open" and by ADR 0090 — is
0.063.

Still open, and named again there: the ELBOW. `WieldSpec.leadSwivel` exists
and nothing sets it.

## AMENDMENT, 2026-09-01 (later) — the arm goes where the actor's went

The authored arcs below lasted one look: the cocked key put the fist behind
the shoulder and the arm bent backwards to reach it.
[ADR 0090](decisions/0090-the-arm-goes-where-the-actor-s-went.md) replaced
every authored key with a clip segment — the still is `SwordRegularB`'s
wind-up frame, the overhead is `SwordRegularARec` from 0.25 at 18 ticks, the
riposte (the block's attack, was the poll bash) is `MeleeHook`'s punch dropped
0.3 m — and measured the drawn hand back onto the haft through all of them.
`ArcKey`, `arcPose`, `AXE_TUNE.cocked/overhead/bash` are gone; `REACH_MIN`,
`Strike.leadRoll`, `Strike.offset` and `MELEE_COCKED/HEAVY/RIPOSTE` are what
stands there. The wrist finding under "Still open" is now the one thing the
axe is waiting on.

## AMENDMENT, 2026-09-01 — three strikes, and the edge is what hits

Everything below this section describes the axe as it was BEFORE
[ADR 0089](decisions/0089-the-edge-is-what-hits.md); the ADR is the present.
What changed, in one breath: every cut descends (one roll, `MELEE_ROLL` a
half-turn from where it was); four swept tracers and an edge gate decide cut
or blunt per contact; the tap is the descending clip, a hold is a cocked
still (`AXE_TUNE.cocked`) and the release an authored overhead
(`AXE_TUNE.overhead`, a Hermite spline through `ArcKey`s) that aims onto the
nearest head; RMB is a block the pawn honours (`WielderCtx.guard` →
`PlayerState.guard` → `damage.ts`) and LMB from it is the poll bash
(`AXE_TUNE.bash`, seeded from the guard); a landed cut stops the pin in the
body; first person swings. `SWING_ACROSS`, `STRIKE_UP`, `STRIKE_DOWN`, the
charge's lift/cock envelope and `overlayUp` are gone — `SWING_YAW`,
`STRIKE_QUICK`, `STRIKE_HEAVY`, `STRIKE_BASH` and `overlayQuick` stand where
they stood. The "Still open" list below is annotated in place.

## AMENDMENT, 2026-08-29 — one strike, and what measuring the HEAD changed

Everything below §1 was designed off measurements of the weapon **HAND**:
`melee-clips.test.ts` reports where the hand is, how fast it moves, and which
frame it strikes on, and the chain was picked from that. The hand is not the
weapon. The axe head sits 0.575 m further out along the same forearm, so a clip
whose hand accelerates ACROSS the body has a head that accelerates SIDEWAYS —
and `site/test/axe-arc-survey.test.ts` (new, `AXE_SURVEY=1`) reports the head.

What that turned up, and what it cost:

| | shipped 2026-08-28 | measured on the head |
|---|---|---|
| `SwordRegularB` (the follow-up) | "the fastest in the set" | its edge never gets past **0.47 m** in front while sweeping **1.8 m sideways** — it cannot reach a zombie standing where zombies stand |
| `TreeChoppingLoop` (the chop) | "the heavy, and nearly free" | its head drops **0.18 m** across the whole live window, ten ticks of which are the clip holding **absolutely still** — it is an axe buried in a stump |
| `MeleeHook` | "a boxer's hook, not a weapon arc" | true of the hand; its HEAD sweeps the front at 23 m/s. The rejection was measured on the wrong body |
| `SwordAttack` | not considered | its head never comes within **0.65 m of the centreline** at any p. A great carry frame, an unusable strike |

**The chain is gone.** Three mediocre attacks fighting each other — three blade
rolls a radian apart, joins the source never authored, and a kind published on
the wire so the body could tell them apart — is worse than one good one. What is
left is a single strike on `SwordRegularA`, whose head crosses from 0.63 to
**0.98 m in front** of the body at up to 18 m/s and passes 0.39 m off the
centreline. `WieldSpec.swingKindMask` went back out of the framework with the
chain ([ADR 0074](decisions/0074-a-swing-is-a-window-the-body-fills.md)'s
amendment).

**The carry is the strike's own frame 0.** The whole melee set opens from one
hanging pose — the haft along (0.37, −0.77, −0.52) for `SwordRegularA`, (0.39,
−0.76, −0.52) for `SwordAttack`, (0.39, −0.77, −0.50) for `SwordIdle` — so the
rest pose is not authored beside the swing, it is `clipArc` of the swing's first
frame. That deletes two constants, both joins and a live sweep, and it makes the
pose impossible to optimise away from what the animator drew, which is exactly
how the previous carry ended up presenting the axe forward like a rifle at 5.8°
of wrist.

Three other things changed, each because a picture or a measurement said so:

- **The recovery clip is gone.** The source's authored seam is 0.02 m for the
  hand, but `SwordRegularARec`'s opening frames twist the forearm somewhere the
  drawn arm cannot follow: the wrist conform pinned at its cone for four ticks
  with the hand 0.29 m off the haft. Blending home from the swing's last frame
  reads the same and measures 0.07.
- **Holding the button swings again.** Opening was edge-triggered only, so a
  held button gave one swing and then nothing — four seconds of it in the studio
  scenario, over the exact beats written to judge a swing during a walk.
- **The head is single-bitted.** Two edges existed so one roll could serve three
  attacks. One strike wants one roll, so the constraint is gone, and a symmetric
  head is a symmetric silhouette: a bit and a poll say which way the weapon cuts
  from every angle.

### The strike, after a second look (2026-08-29, later)

Watching it raised three things a measurement had not, and each has a number
behind it now:

**There was no wind-up.** `SwordRegularA`'s first ten ticks move the head 0.13 m
at 1.2–4.0 m/s — the hand drifts down and the arm straightens while the axe
essentially sits still, and then everything happens at once. There is no
anticipation in the source to time, only an absence to fill, so `WIND_PULL` is
authored: a half-sine hump that draws the axe 0.08 m back, 0.10 m down and
0.20 m inboard and is closed again before the clip's own acceleration starts.
It opens and closes at zero, which is what keeps the carry honest — the first
frame of a swing is still the last frame of standing still.

**The blow passed beside the player rather than in front.** Two causes, both
now fixed:

- The pin states the arc in the wielder's YAW frame — the hips — while the arm
  swinging it hangs off a CHEST that turns ~28° into the blow, and the pin could
  not see any of it. `SWING_YAW` turns the arc with it, **about the arm root
  rather than the body's centreline**: about the centreline the weapon swings
  away from a shoulder that did not move with it and the arm is asked for reach
  it does not have (0.22 m off the haft at 0.55 rad); about the shoulder the
  reach is invariant. It winds out again over the recovery, because a swing that
  finishes turned makes the blend home cross the turn as well as the arc.
- `REACH_MAX` was 0.42, swept when three attacks shared one clamp and had to
  peak in three different places. One arc does not: 0.48 measures *better* on
  the drawn hand (0.063 against 0.066) and buys 0.06 m.

Together, on the pinned arc: the live window now opens at **0.82 m** in front
(was 0.68) and peaks at **1.05** (was 0.97), and the head crosses from 0.44 m
outboard to 0.21 m *inboard* where it used to run 0.71 → 0.05. With
`EDGE_RADIUS` 0.3 and a zombie's 0.32 capsule that covers a body at ~1.67 m,
just past a zombie's own 1.6 m swipe rather than level with it.

**One definition of the pose.** The holder's drive and a replica's derived
placement each composed the arc themselves, so every knob above would have had
to be added twice. `strikePose(t)` is the only place it is built.

### The body, standing still (2026-08-29, later again)

The swing was a window and there was nothing either side of it: watched, the
pawn *stood normally with an axe attached*. `PoseClipCtx.melee` is the state
beside the window (ADR 0074's second amendment) and `applyCarryStance` spends
it, in two halves because the clip can only supply one of them:

- **`SwordIdle`** — the set's own carry, measured at both hands down and out,
  legs 6°, spine 1°. Almost all of its value is the OFF ARM, set down and away
  instead of swinging with the idle: the lead arm belongs to the wield IK and
  the legs to the stride, so a stance that moved them would only fight their
  owners. Its arm authority falls off at a run, for `LEG_MOVING`'s reason.
- **An authored lean**, because the clip has no opinion about WEIGHT. A 1.4 kg
  head on a 0.78 m haft in one hand drops that shoulder and rolls the body off
  it, and one degree of clip spine cannot say so.

The lean needed a second half to work at all. The head is a child of the chest,
so a rolled torso takes it along — measured at 7° of chest roll the head rolled
7.7° with it and the pose read as a **hunch**. Levelling the head against the
lean is what turns it into a carry, and both numbers are pinned by
`axe-swing-pose.test.ts` for that reason.

### Block, and a regular attack from it (2026-08-30)

RMB raises the authored guard still (`GUARD_PALM` / pitch / cross / roll)
and `Defend` on the off arm. LMB from that still plays `MELEE_DOWN` as a
regular swing: **the clip plus `blendIn`**, no opposite `windPull`, no
`leadPitch`, no overlay, no chop pose slot. Same damage and impulse as
the tap. Charge does not build while blocking — a block is a still, not
a raise.

What went wrong last time is the record below. The chop was a second
fully authored attack, posed *below* the clip's opening so a gap needed
envelopes, and catch-in-guard made a combo that multiplied slots. The
block still looks the way it did; the attack from it is just the down
clip walking off that pose.

Damage reduction on a held block is still PLAN (`packages/body/src/damage.ts`).
This restore is the picture and the follow-up swing.

### The loop is gone (2026-08-30, earlier)

The up → catch-in-guard → chop cycle was cut, then the block came back
without the combo. What follows is the record of the loop that was cut.

### Two strikes, and the loop they make (2026-08-29, later still)

The single strike ended HIGH and the guard held the axe HIGH, and once that is
noticed the second strike writes itself — not as a chain, as a **cycle**:

```
    carry ──LMB──▶ UP-stroke ──▶ finishes high ──RMB held──▶ guard
      ▲                                                        │
      └──────────────────── CHOP ◀──────────── LMB ────────────┘
```

What makes it more than a scheme is that all three poses are the source's own
frames, so nothing between them is a blend across a gap:

- the **carry** is `SwordRegularA`'s FIRST frame (already was);
- the **guard** is `SwordRegularA`'s LAST frame — so holding RMB through the end
  of an up-stroke simply leaves the arm where the swing put it, at no cost. The
  authored `READY_POS`/`READY_ROT` are gone;
- the **chop** is `SwordRegularCombo` p 0.505…0.58, which run on to p 0.87
  returns to within **0.01 m** of that carry.

The chop's clip earns its place three times over in a tenth of itself: p 0.505→
0.52 snaps the head UP 0.46 m at 15 m/s (the load, authored, not faked); p 0.52→
0.57 drops it 0.81 m while reaching 1.03 m in FRONT and crossing the centreline;
and its own tail lands on the carry. The span stops at 0.58 because everything
after is the axe planted and motionless — `blendOut` walks it home instead.

**The timing is the mechanic.** The guard weight used to be refused while a
swing ran, on the reasoning that the arc owns the weapon. True, and it bought
nothing — the weight only moves the REST pose — while costing the whole game:
a player who commits to the guard before the up-stroke lands now finds the arm
already raised when the arc ends, and one who lets go finds the axe falling back
to the carry ready to swing up again.

`Defend` finally has a reader too. It was measured and set aside for barely
moving the weapon hand, which is the one bone it has no business with: what it
carries is the OFF arm coming up to cover while the axe is held high, and that
is the whole read of a one-handed guard.

### Watching the loop, three corrections (2026-08-29, last)

**The chop swung the blunt side, and fixing it is a CHOICE rather than a
number.** Measured signed at the shared roll the up-cut scores +0.99 and every
descending stretch in the bank scores −0.50 to −0.96 — the poll leads, always.
That is geometry: two strokes travelling opposite ways present opposite faces,
and the rolls that would fix a descent sit 120–170° from the up-cut's, which is
a hand being re-cranked onto the haft rather than a wrist turning over.

A double-bitted head makes the sign stop mattering and both read 0.99. It also
makes the weapon a double-bitted axe, which is not what this is — so the head is
**single-bitted** and `MELEE_ROLL` carries the choice instead: a half-turn that
gives the edge to the CHOP, leaving the up-stroke to lead with its poll. The
chop is the slower, heavier, more readable blow (a fall shows the blade for
twenty ticks against a rising cut's seven) and it is the one a correctly-timed
guard is spent on. The cost is stated rather than hidden.

**The chop went the wrong way across the body, and then went straight out.**
`SwordRegularCombo` fell right-to-left, finishing on the far side from the carry
so the blend home had to drag the axe back across. It is `SwordRegularARec`
p 0.30…0.80 now, which falls 0.97 m from high-centre to low-RIGHT, comes IN
0.27 m as it drops rather than dropping at arm's length, lands within **0.03 m
of the carry**, and rotates its haft from pointing up to pointing DOWN — the
other half of what "facing the wrong way" meant.

Widening that span was only half of it. The clip's arc opens ALREADY EXTENDED,
so the wind-up — a hump over `hitFrom`, three ticks here — was a blip, and from
a guard held in at the chest the axe read as being punched straight out and then
dropped. `Strike.windTicks` gives the load its own length (eight), and it pulls
UP, BACK and slightly OUTBOARD: straight back put the fist 0.12 m from the
shoulder, inside the body with the arm at 26%, where over the shoulder it holds
at 0.39.
`MeleeHook` was tried first and reads better on the head; its HAND finishes
behind the shoulder line, folding the drawn arm to 26% and coming 0.35 m off the
haft. The plan's original rejection of that clip was right, just for the wrong body.

**The guard was where a swing ends, not where a person covers.** It had been the
up-stroke's own last frame — free to catch, and high, far forward and reaching.
It is authored now, in the carry's two halves: the haft crosses the body and
face with the fist held in near the chest (`GUARD_PALM`, `GUARD_PITCH`,
`GUARD_CROSS`), and the roll about that line is swept for the wrist. It sits
deliberately BELOW where the chop's arc opens — that gap is the wind-up, and
`blendIn` plus `windPull` are what lift the axe up and across before it falls.

### The head has to point where the stroke is going (2026-08-29)

Two things watched, one cause.

**The head pointed the wrong way through the first half of both strokes.** The
weapon rides the forearm, and a forearm at the START of a stroke is still
oriented by the pose the stroke is leaving: measured, the up-cut carried its
head pointing DOWN (haft y −0.77) through the first third of its live window
while travelling up, and the chop carried its head UP (+0.31) through the first
third of its fall. Both read as the axe being dragged broadside until the arm
caught up.

`Strike.leadPitch` is that catch-up — a rotation about the wielder's lateral
axis, applied ABOUT THE GRIP so the hand stays where the arm put it and only the
axe turns. It rides a HUMP for `windPull`'s reason and then one of its own:
tipping the head about the grip MOVES the head, so a lead that is on at t 0 has
eaten the swing's own height. Held from the first tick, the up-cut stopped
opening on the carry and the chop started 0.46 m below its own arc. Measured
now: the up-cut's haft goes −0.77 → +0.03 → +0.45 across its window, the chop's
−0.42 → −0.56.

**The chop "flailed in a circular, outward motion", and it was not the clip.**
Scored on straightness against the ideal diagonal from the up-cut's end to the
carry, `SwordRegularARec` is the STRAIGHTEST candidate in the bank (0.78, against
0.65 for `MeleeHook` and 0.34 for the up-cut played backwards). The circle was
the approach: a ten-tick blend from a guard held in at the chest to an arc that
opens high and forward, plus a `windPull` that cocked back and out. Both are cut
back — five ticks, and a lift rather than a cock — so the motion is up to the
top of the arc and then the fall IS the attack. It lands within 0.08 m of the
carry.

### Which way the edge faces is ONE question, not three (2026-08-29)

The roll about the haft was being chosen for the strokes, and the carry was
being read as a separate pose that happened to hang off the same constant. It
is not separate, and the tell was visible without swinging at all: measured at
rest, the edge pointed BACKWARD and outboard (fwd −0.51, lat 0.86). The player
walked around behind their own axe.

The algebra behind that is worth writing down, because it says which knob is
free. The carry composes as `foreQ ⊗ X(π−rake) ⊗ Y(MELEE_ROLL + CARRY_ROLL_TRIM)`
and the socket cancels `Y(MELEE_ROLL)`, so the carry's WRIST depends only on the
trim while the carry's BLADE DIRECTION depends on the sum. `MELEE_ROLL` can
therefore be turned a half-turn for free — the hold does not move, and measured
over the full 520-frame pose run it did not: 7 spike frames either way, wrist max
138°, mean hand-off-haft 0.0455 against 0.0456.

What that half-turn buys is the whole chain at once, because the up-cut opens ON
the carry: the edge now leads the carry forward, and the rise inherits it at
**+0.95** (from −0.93), with the blade facing UP through the live window
(up +0.85 at mid-stroke). The two strokes travel at a dot of −0.98 — antiparallel
— so the chop necessarily falls poll-first; `leadPitch` turns its head down into
the fall so it reads as a heavy hammer blow rather than a blade dragged
backwards. Giving the fall an edge as well needs a poll spike, which is a
different weapon and a different decision.

One trap, and it is the only pose that springs it. The guard is authored
ABSOLUTELY (no clip in the bank holds an axe up), so it inherits `MELEE_ROLL`
through `HAFT_GRIP_ROT` but not through `clipArc` — a half-turn there lands as a
half-turn of WRIST, 180° of ask against a 137.5° cone, held all through a block.
`GUARD_ROLL = π` cancels it exactly; the drawn guard wrist is unmoved at 34°.

### The charge fans the arc from a common finish (2026-08-29)

Hold the attack and the arm raises; release and it swings from whatever height
it reached. What makes that AIM rather than decoration is where the arcs meet:
the lift is held through the wind-up and then **unwound to zero by `hitTo`**, so
the finish is pinned and only the opening moves. A tap rises steeply from the
hip, a full charge opens 0.22 m higher and climbs 0.59 m instead of 0.81 — a
line into the neck rather than one up through the belly — and every hold between
is a different line into the same recovery. Measured, all charges land within a
millimetre of each other.

Three things it reuses rather than invents:

- **The pivot is `SHOULDER`**, the same arm root the swing's yaw turns about,
  because there the shoulder→grip distance is invariant: raising the arm asks
  the IK for exactly the reach it already had. Measured at 0.480 at every
  charge.
- **The lift goes LAST**, after the lead and after the draw-back, because it is
  an arm raising and an arm carries what hangs off it. Applied to the raw arc
  instead, its turn about Z fought the lead's tip about X and a quarter charge
  opened 0.011 m *lower* than no charge — a fan nobody can learn to aim.
- **The wire is the flags byte**, three bits at 3–5 beside the window bits. It
  fits because `wieldPairs()` skips entities that have a `wieldable`, so a
  weapon's `animFlags` is private to its own script. Those bits are in
  `stanceMask` too, which is how a body pose can read the raise without the
  framework learning what a charge is.

Two things the studio caught that no test would have.

**`REARM_TICKS` was gating the CHARGE, not just the swing.** A player holding
the button through a swing's recovery silently lost the first twenty ticks of
their next raise — a hold begun at t 785 was still only 0.35 at t 818. The beat
exists to stop a machine-gun mash, which is about when a blow may LAND, not
about when an arm may start lifting. Charging is now ungated and a release
during the beat keeps its charge until the weapon is free.

**The wrist sweep picked a raise that looks wrong.** On the numbers 1.55 rad was
the best lift tried; on screen it is a straight arm overhead with the axe
pointing at the sky, which is neither the picture nor a pose anyone swings from.
0.75 is the picture. Going back to the sweep with the smaller lift showed the
numbers had been read wrong: **the roll and the lift interact, so a roll swept
at one lift says nothing about another.** Judged at its own best roll, 0.75 wins
on both counts — 0.085 m off the haft against 0.21, and a 41° wrist against 81°.

Those two numbers are the comparison AS IT WAS MADE, before the cock below
existed; the raise costs more now (0.086 m and 89°) because it does more. The
verdict is unchanged and the method is the point: compare two lifts only at the
best roll each can have.

### The raise has a knee, and the stroke goes across (2026-08-29)

Two changes from watching it, both about shape rather than numbers.

**Past `CHARGE_KNEE` the raise stops being a raise and becomes a wind-up.** Up
to 0.45 the arm simply comes up and the axe rides it, still hanging outboard —
that half is the AIM, and it wants to be a plain readable sweep from hip to
shoulder. Past it the elbow folds further (`CHARGE_REACH_TOP`), draws back and
down (`CHARGE_COCK`), and the axe stands upright in the hand
(`CHARGE_UPRIGHT`, a turn about the GRIP so the fist stays where the arm put
it). Measured on the haft's up component: −0.77 hanging, −0.56 at half charge,
**+0.49 at 0.70 and +0.84 at full** — sideways becomes upright exactly where the
knee is. The head draws in from 1.01 m outboard to 0.65 as it cocks.

The cock UNWINDS over the wind-up rather than over the window, because an arm
uncocks *into* a blow: carried at full through the wind-up the drawn hand came
0.26 m off the haft against 0.22 with the unwind — it was being asked to swing
from a pose it had already left.

**`SWING_ACROSS` trades height for width.** The clip finishes its own arc 0.50 m
above the shoulder, which is over the head — a blow passing through where a
skull was rather than across it, and a long fall back to the carry afterwards.
A 0.61 rad tilt about the arm root, ramped in over the swing so the opening
stays on the carry and only the finish moves, puts it **0.14 m above the
shoulder and 0.41 m across the centreline**. Even a tap now travels 1.11 m
sideways against 0.35 m of climb — before the tilt it climbed 0.77.

The aim survives it: opening height still rises monotonically across all eight
charge steps, 0.409 → 0.783.

And a third reminder that the sweeps are coupled. `CHARGE_ROLL` was 0.6 for a
plain raise and is 1.2 for a cocked one — re-swept once the cock existed, and it
moved that far. Sweep the roll at the lift AND cock you mean to ship.

### Still open

- **A charged SWING pins the wrist at the cone, and the cock made its grip
  worse.** The hold is good (0.086 m off socket, 89°) but the stroke out of it
  reads 138° — the 137.5° clamp — whatever the roll, and the hand now sits
  0.21 m off the haft through it against 0.13 before the cock. Uncocking faster
  does not help (0.202 at every unwind length tried), shortening the arc's reach
  does not (0.48→0.36 made it worse), and neither does drawing the pose in
  toward the arm root. The drawn arm reads 0.99 of its length throughout while
  the target measures 0.976, so it is reaching and only just. The lever is the
  lead arm's own solve, not anything the weapon can ask for.
  `axe-swing-pose.test.ts` pins it separately so it cannot quietly get worse.

  **HALF GONE (ADR 0092).** The numbers above are the authored cock's; the
  mocap one (ADR 0090) brought them down and routing the RAISE up before it
  crosses brought them down again. Measured on the same scenario: the hold's
  worst hand-off-haft is 0.141 → **0.063 m** and its wrist mean 93° → 80°,
  and the charged stroke out of it is 0.057 m at 95° with 7% of its frames at
  the cone against 11%. What is left of this entry is the LEVER, unchanged:
  the last of it belongs to the lead arm's own solve — an elbow that follows
  the hand's roll — and no roll or reach the weapon can ask for buys it.

- ~~**`SWING_ACROSS` and the charge's lift are the same turn about the same axis
  and are still applied at two different points.**~~ GONE (ADR 0089): the
  charge no longer lifts the quick cut's arc — it raises into a cocked still
  and the release is a different, authored strike. `SWING_ACROSS` was
  deleted with the fan. Folding them into one angle
  is the obvious simplification and was measured: the arc lands in exactly the
  same place but runs up to 0.16 m further across at mid-swing, because the two
  compose differently either side of the lead and the draw-back. That is a feel
  change wearing a refactor's clothes, so it was not taken during a cleanup —
  but the merged form is arguably the more coherent design (a body turn should
  carry what the hand is already holding), and it is the first thing to try in
  the next tuning pass, with the pose editor open.
- **`WieldSpec.leadSwivel` cannot be used on a weapon that SWINGS.** The seam
  works and the studio drives it, but a pose session's −0.668 for the guard
  cost the swing 0.20 m of hand-off-haft, and so did every smaller value
  (0.369 at −0.15 — the intermediate values are the harmful ones), and so did
  easing it out across the swing (0.380, worse again, for that same reason).
  Held poses are untouched: the settled carry stays 0.043 m off the socket with
  a slightly BETTER wrist. So the elbow is real and free for a hold and poison
  for an arc, because a pole vector the weapon chose fights the refinement pass
  that keeps the hand on a moving weapon. Nothing sets it today. Whoever picks
  this up should look at that refinement pass rather than at the swivel value.
- ~~**First person does not swing.**~~ DONE (ADR 0089): the camera seat
  yields to the pin by `swingBlend`, on position and rotation, and eases back
  as the window closes. A gun's seat is `wieldW` byte for byte.
- **Cross-body arcs wring the wrist**, and half of this one is now answered.
  The weapon rides the CLIP's forearm while the drawn forearm is placed by IK to
  a position, its twist chosen by the solver. Those agree for an arc that stays
  on the weapon side and diverge past `GRIP_WRIST_MAX` (2.4 rad) for one that
  crosses the body — which is what the best-looking clips do. The lever named
  here was the elbow swivel, and the SEAM for it exists as of the pose editor:
  `WieldSpec.leadSwivel`, which a weapon can set without declaring a `mount`
  (see `packages/engine/src/entity/def.ts`), and which the studio can drag. What
  is still open is the VALUE — a constant is a floor, and driving it from the
  clip's own twist is the thing that would actually track a cross-body arc.
- ~~**The studio draws no CYLINDERS after a seek**~~ DONE (ADR 0075): a full
  replay reassigns a fresh cel material on the cylinder pool with the native
  RNG restored around the uuid (so the seeded stream the goldens ride is
  untouched), and a forward scrub no longer resets at all. The diagnosis that
  landed the fix is kept in the ADR: instance matrices were correct, the
  shadow pass drew the haft, `material.needsUpdate` did not, and a new
  material after the replay did. Re-verify on a `?t=N` deep link of `axe swing`.

---

## The thing this document exists to say

**A gun's pose is decoration. A melee weapon's pose IS the hit.**

[ADR 0014](decisions/) settled the gun case: the shot is aim-true, the drawn
gun may diverge, and the whole weapon-hold discipline
([weapon-hold.md](weapon-hold.md)) exists because *correct* and *good* are
different questions when nothing about the pose reaches the ballistics.

An axe has no such slack. The arc the weapon travels is the hitbox, so it has
to be sim truth — deterministic, replicated, interruptible — and the body has
to be dressed to agree with it, or the player watches a hit land somewhere the
axe visibly is not. That is the entire design problem, and everything below
follows from it.

The good news, which is most of this document: **the animation bank already
holds a complete one-handed melee vocabulary**, it retargets cleanly onto the
doll, and its attack/recovery chaining is authored so precisely that the combo
structure falls out of the source rather than being invented.

---

## 1 — What was measured, before anything was designed

`docs/animation.md` step 2: *"Every clip that has landed well was measured
first and every surprise came from skipping this."* So: the fourteen melee
clips in `animlib.glb` were baked to a scratch table and retargeted onto the
doll at 240 samples each, with the weapon hand's position recovered by FK from
the doll's shoulder + elbow.

**The FK is validated, not assumed.** Run over `VRM|PistolReload`, it
reproduces the table `content/pawn/gun-clips.view.ts` publishes to the decimal
— `armL` 22.86/−47.74/−77.81 with the elbow at 56.54° at p 0 against that
file's 22.9/−47.7/−77.8 and 56.5°, and −13.44/57.90/−35.67 e91.94 at p 0.25
against its −13.4/57.9/−35.7 e91.9. The numbers below are read the same way
that file's were.

### The set

Sweep = the largest angle any joint in the group reaches from its own frame 0.
Loop = how far the clip's last frame sits from its first.

| clip | dur | strike p | hand speed | legs | spine | loop |
|---|---|---|---|---|---|---|
| `SwordIdle` | 1.67 s | — | 0.2 m/s | 8° | 1° | 6° |
| `SwordRegularA` | 0.42 s | **0.54** | **11.1 m/s** | 115° | 45° | 137° |
| `SwordRegularARec` | 0.96 s | 0.48 | 2.8 m/s | 76° | 45° | 135° |
| `SwordRegularB` | 0.50 s | **0.47** | **18.4 m/s** | 124° | 82° | 86° |
| `SwordRegularBRec` | 1.00 s | 0.46 | 1.0 m/s | 120° | 51° | 64° |
| `SwordRegularC` | 2.00 s | 0.33 | 14.1 m/s | 146° | 102° | 66° |
| `SwordRegularCombo` | 3.00 s | 0.25 | 19.3 m/s | 116° | 54° | 3° |
| `SwordAttack` | 1.50 s | 0.27 | 7.9 m/s | 62° | 79° | 0° |
| `SwordBlock` | 1.21 s | 0.05 | 6.7 m/s | 75° | 47° | 0° |
| `SwordDash` | 1.54 s | 0.21 | 20.8 m/s | 126° | 54° | 1° |
| `Defend` | 0.96 s | — | 0.3 m/s | 8° | 2° | 1° |
| `MeleeHook` | 0.46 s | 0.60 | 14.1 m/s | 107° | 54° | 118° |
| `MeleeHookRec` | 0.58 s | 0.58 | 0.7 m/s | 92° | 53° | 118° |
| `TreeChoppingLoop` | 0.96 s | **0.15** | 9.1 m/s | 29° | 57° | **0°** |

### Six findings, each with its consequence

**1. None of them is two-handed.** This was the load-bearing risk — a sword set
authored for a two-handed grip would be the wrong vocabulary for a one-handed
axe, and no amount of tuning fixes it. Measured as the distance between the two
hands across each clip, against controls: `IdleFoldArmsLoop` holds them 0.19 m
apart with a spread of 0.00 (a real two-handed hold), `PistolReload` closes to
0.02 m at the magwell, and plain `IdleLoop` rests them 0.71–0.77 m apart.
Every melee clip runs a spread of 0.4–1.5 m and none holds a constant short
separation. **The off hand is free in all of them**, which is exactly what a
one-handed axe wants and what makes this set the right base for the
single-handed items after it.

**2. The combo is already authored — including its cancel.** The handover
between an attack and its recovery is not merely close, it is seamless:

| handover | armR | armL | spine | hand gap |
|---|---|---|---|---|
| `SwordRegularA` → `SwordRegularARec` | 3° | 1° | 2° | **0.02 m** |
| `SwordRegularB` → `SwordRegularBRec` | 0° | 1° | 0° | **0.00 m** |
| `MeleeHook` → `MeleeHookRec` | 9° | 0° | 0° | 0.06 m |
| `SwordRegularA` → `SwordRegularB` | 5° | 6° | 14° | **0.05 m** |
| `SwordRegularARec` → `SwordRegularB` | 134° | 66° | 31° | 0.89 m |

Read the last two rows together and the design writes itself: **A flows into B,
and A flows into its own recovery, but a recovery does not flow into B.** That
is a light attack with a follow-up window — press again during A and you get
the second hit, don't and the arm walks itself home — and it needs no blend at
either join. Nothing was invented; the animator's intent is in the numbers.

**3. `TreeChoppingLoop` is the heavy, and it is nearly free.** Legs 29° and
spine 57°, against `SwordRegularC`'s 146°/102°. It reaches furthest forward of
any clip in the set (z −0.60 at the strike), closes its own loop to 0°, and
its strike lands early at p 0.15. A clip that closes perfectly can be entered
and left anywhere, and one whose legs barely move can play over a walk. This is
the overhead chop, and `SwordRegularC` — a 2 s whole-body lunge — is the
alternative to reach for only if the chop reads too small.

**4. `Defend` is the block STANCE; `SwordBlock` is the block REACTION.** Two
names that sound like one thing and measure like two. `Defend` moves the hands
0.14 m total with legs at 8° and spine at 2°, and it raises the OFF arm
(left hand at y +0.21) while the weapon hand stays low (right at y −0.49) —
a held guard, on the free arm, which is precisely the shape a one-handed axe
can afford. `SwordBlock` travels 1.5 m with legs at 75°: that is a parry, an
event, not a pose to hold.

**5. `SwordIdle` is a usable carry, and it is not theatrical.** Both hands
down and out (right at −0.50, left at −0.36), legs 6°, spine 1° — it plays
over anything. This is the "other 99% of the time" the weapon-hold doc is
about, and it costs one clip.

**6. `MeleeHook` and `SwordAttack` are the wrong shape.** The hook's strike
lands at (0.77, 0.27, **+0.06**) — out to the right and *behind* the shoulder
line, which is a boxer's hook, not a weapon arc. `SwordAttack` strikes at
(0.82, 0.07, −0.02): also lateral, also barely forward. Neither reaches toward
what the player is aiming at. They stay baked for the future one-handed items
(§8) but nothing in the axe reads them.

### The arc the sim has to reproduce

`SwordRegularA`'s weapon hand, in shoulder space (+x right, +y up, −z forward):

```
   p     x      y      z    reach  elbow
 0.00   0.21  -0.51  -0.23   0.59    42°   ← down at the side
 0.20   0.13  -0.52  -0.31   0.62    25°      winding back
 0.40   0.22  -0.45  -0.39   0.63     7°      arm straightening
 0.50   0.24  -0.30  -0.49   0.63    19°
 0.60   0.08   0.09  -0.61   0.62    26°   ← THE STRIKE: forward, full reach
 0.70  -0.14   0.31  -0.52   0.62    23°      crossing left and high
 1.00  -0.25   0.23  -0.52   0.62    26°   ← finishes across the body
```

A rising diagonal from low-right to high-left, striking forward at 0.62 m of
reach against the canonical arm's 0.67 — **0.93 of full extension**. Two things
follow. The IK can reach it, comfortably. And per weapon-hold.md, *"a
near-straight limb has no swivel to spend"* — the elbow is not a knob here, so
do not plan to tune the strike with one.

---

## 2 — The shape: who owns what

Three owners, and the split is forced rather than chosen:

**The SIM owns the arc.** The axe pins its own body along an authored path
through wind-up → strike → recovery, exactly as the deagle pins itself through
carry → aim → reload. Deterministic, replicated as ordinary body state,
interruptible by anything physical, and — the point — it is what the hit query
reads. Nothing render-side can be allowed to decide where a blade was.

**The RIG follows.** The lead arm is already IK'd to the weapon's grip socket
under `AnimFlags.WIELD`; a weapon that moves fast drags the arm with it for
free. This is ADR 0014's relationship, unchanged.

**The CLIP dresses everything else.** Torso, legs, head, off arm — the parts
that make a swing read as a body committing rather than an arm waving. This is
the reload's split (`content/pawn/gun-clips.view.ts`) applied to a swing: the
lead arm is not taken from the clip at all, because the sim pin owns it.

That the two agree is not a hope, it is a constraint: **the pin's arc is
authored from the measured clip path above**, and a test pins them together
(§7). Shape from the clip, timing from the game — the same trade the landing
and the reload already make.

---

## 3 — The seam

The body cannot currently be told a swing is happening. There are exactly three
item→body pose channels, all framework-mediated, all built for guns:

| channel | added by | what it carries |
|---|---|---|
| `WieldSpec.reloadFlag` → `PoseClipCtx.reload`/`reloadT` | ADR 0031, ADR 0058 | a magazine swap is running |
| `WieldSpec.pointFlag` → `pointStanceOverlay` | ADR 0059 | the trigger is down with the aim up |
| `WieldSpec.fireAction` → the rig's recoil edge | ADR 0066 | a round left the barrel |

None of them means *"this body is swinging"*, and content cannot derive it: the
swing is script state on the item, script state never streams, and a neutral
script may not read another entity's anim lanes at all.

So there is now a fourth member of a family that had been built three times:

```
WieldSpec:      swingFlag?: number       // which bit of MY animFlags means "swinging"
                swingKindMask?: number   // …and which bits say WHICH swing
PoseClipCtx:    swing: number            // eased 0..1, off that replicated bit
                swingT: number           // seconds since it began
                swingKind: number        // the masked bits, latched for the window
```

`swingKind` was not in the first draft of this plan and had to be added: the
combo has three visibly different shapes, and a 0..1 weight cannot say which is
running, so the body would have worn one generic swing for all three — most of
what the combo was for, thrown away.

Roughly 25 lines: one field in `packages/engine/src/entity/def.ts`, two in
`packages/client/src/def.ts`, two on `RigInst` in `render/rig/types.ts`, and a
block in `rig.ts` mirroring the existing `reloadBlend` ease. **Additive** —
absent, every path is byte-identical, so the goldens do not move.

It is framework altitude and it has an ADR:
**[0074](decisions/0074-a-swing-is-a-window-the-body-fills.md)**, the melee
counterpart of 0058's *"a reload is the window a clip fits through"*. The
argument it records is the one this section makes: the reload was consumer #1 of *"the weapon's
owners let go of the body for a window"*, and a melee swing is consumer #2 —
which is the trigger this codebase names for generalising rather than copying.

Why `swingT` as well as `swing`: the weight is the authority and the clock is
the envelope, and they are not the same thing. The reload needed both for
exactly this reason, and a swing needs them more — a combo has to know *how far
into which hit* it is, which a 0..1 ease cannot say.

---

## 4 — The axe

### The def (`content/weapons/axe/entity.ts`)

**It takes a hip slot, and that is the cost.** `PLAYER_SLOTS.hipR`/`hipL`
already accept `['pistol', 'tool']`, and `tool` has never had a taker. So
`attach: { fits: ['tool'] }` — zero framework change, and carrying the axe
means giving up a sidearm. A real belt decision, which is what "takes a weapon
slot" should mean.

**One-handed, so `support` stays unset.** `WieldSpec.support`/`supportRest`
absent is what tells the rig this weapon has no off-hand socket, and the
measurements say the source animation agrees.

**The verbs:**

| input | what happens |
|---|---|
| LMB tap | light swing — `SwordRegularA`, and its recovery if nothing follows |
| LMB again, inside the window | the follow-up — `SwordRegularB` into its recovery |
| LMB held | wind up, then release into the overhead chop — `TreeChoppingLoop` |
| RMB | *(unclaimed in v1 — the block is §8)* |

The charge is entirely the axe's own script state. No new channel, no new
lane: it is a counter in `onUse`, and the risk/reward it creates — commit to a
long wind-up in front of a horde, or chip away with the fast one — is the whole
game the weapon is.

### The numbers, first pass

Reasoned against the shipped roster; every one of them is feel-tuned live, not
settled here. A normal zombie is 100 hp with `HEADSHOT_LETHAL` and
`HEADSHOT_MULT` 2.2; the pawn's `STAGGER_IMPULSE` is 40 at the canonical body.

| | light | heavy |
|---|---|---|
| damage | 55 — two body hits, one to the head | 120 — one body hit |
| impulse | 30 — under the stagger shelf | 55 — over it: a knockdown |
| wind-up | 8 t (0.13 s) | 30 t (0.5 s), held while LMB is down |
| strike window | 6 t around clip p 0.54 | 8 t around p 0.15 |
| recovery | 26 t | 45 t |
| reach (edge, from body centre) | 1.09 m | 1.12 m |

**On reach**, which is the number that decides whether melee feels fair — and
which came out SHORTER than this plan predicted. The prediction assumed the pin
could put the grip wherever the clip's hand was; it cannot, because the arm has
to reach it from a shoulder that is itself turning (see §9's first risk, which
is exactly what happened). Clamped to a reach the arm actually has, the edge
passes **1.09 m** from the body centre on the opener, 1.24 on the follow-up and
1.12 on the chop. Against a zombie's 1.6 m `SWIPE_RANGE` and its own 0.32 m
capsule, that covers a body at 1.4–1.56 m: level with the thing biting you
rather than outside it. **The axe buys damage and knockdown, not standoff** —
which is a different weapon from the one this section first described, and the
measurement is what says so.

**On dismemberment**, which is the free "epic": the zombie's limb ledger cuts
at `LIMB_HP` 45, so a single 55-damage light hit to an arm exceeds it outright.
The cut is gated on `LIMB_DETACH`, which every shipped zombie has off *because
an avatar cannot show a travelling limb* — so this reads only in prim mode
(Settings → Graphics → Bodies) or on a variant that opts in. Worth watching in
prim mode; not worth changing the default for.

### The prim build (`content/weapons/axe/view.ts`)

A `pose: 'static'` skin over the hidden sim box, in the deagle/rifle idiom —
~10 prims: a tapered haft (cylinder), a wrapped grip section, a steel head
(box + a wedge for the bit), a back spike or poll, a butt cap. `content/weapons/kit.ts`'s
`STEEL`/`STEEL_DARK`/`BLACK`/`BLACK_DEEP` carry over; the haft wants a wood
tone of its own, exactly as the rifle keeps its `WOOD` locally rather than
pushing it into the shared kit.

Authored in `/studio/model/` — one def on a bench, prims against colliders,
with `facts()` for socket positions and `checks()` for float gaps, asymmetry
and overdraw. That tool exists precisely so this is not authored blind.

Two things a gun does not have to get right:

- **The grip socket is load-bearing here.** It is what the arm IK reaches, and
  the whole arc hangs off it. `facts()` gives its position against the model.
- **The collider is a swung object, not a dropped one.** The sim box has to be
  big enough that a thrown axe behaves and small enough that a carried one does
  not fight the pawn capsule (r 0.32) — the same clearance rule the deagle's
  holster anchor already records.

No `partMotion`: an axe has no slide, no bolt, no magazine. `weaponParts` stays
a gun thing.

---

## 5 — The hit

**A swept segment, not a point.** This is measured, not cautious: the hand
reaches 11.1 m/s at the light strike and 18.4 at the follow-up, and the axe
head — roughly 1.9× further out along the same arc — therefore moves at
~21 and ~35 m/s. At 60 Hz that is 0.35 m and **0.58 m of head travel in a
single tick**, against a zombie capsule radius of about 0.32 m. A point test at
the head would pass straight through a body between two ticks and report
nothing.

So each tick of the strike window:

1. Sweep the segment from last tick's head position to this tick's —
   `ctx.raycast` along it, plus `ctx.nearby` at the head with a radius covering
   the bit, for the fat case the ray threads.
2. Dedupe against a per-swing set in script state (one target, one hit, however
   many ticks the window is open).
3. Route exactly as `kit.fireShot` does: `hittable()` targets take
   `ctx.requestHit` and their own authority reacts; plain dynamics take
   `applyImpulseAt`. That routing split already exists and should not be
   written a second time.

`ctx.nearby` is deterministic by contract — *"sorted by body id, because
Rapier's callback order is an implementation detail and replicas must iterate
threats identically"*. A melee sweep is precisely the caller that rule was
written for.

**`kind: 'axe'`.** The reaction machinery reads it: dip depth rides `impulse`
(ADR 0073), the struck part is found geometrically (ADR 0069), and the flesh
bleed keys off the hit (ADR 0070). A melee weapon inherits the whole
Euphoria-class reaction stack without adding to it.

---

## 6 — The chord, and what comes free

[combat-feel.md](combat-feel.md)'s eight layers land on the frame you connect.
Most of them are already generic:

| layer | axe |
|---|---|
| **Enemy reaction** | free — `requestHit` with a big impulse, ADR 0069/0073 do the rest |
| **VFX** | free — `shotHit: 2` gives the flesh burst, the mist, the splats (ADR 0070) |
| **UI** | free — the hitmarker and the kill confirm read `WeaponStateView` generically |
| **Camera** | free — `ViewDef.shot.kick` gives the heavy chop its punch |
| **Handling** | free — the ammo readout hides itself: the HUD gates on `mag !== undefined` |
| **Sound** | owed — a whoosh on the swing action, a meaty thock on connect, a clang on a miss into concrete |
| **Weapon animation** | the arc itself |
| **Cadence** | light vs charged is the identity split, the way semi-vs-auto is for the guns |

**One framework snag, and it is small.** The generic feedback above rides
`shotState()`/`recordShot` — an axe that fills in `shotFrom`/`shotTo` gets the
hitmarker, the kill watch and the blood for free. But `fx.shot()` unconditionally
draws a muzzle flash and a tracer line, so an axe would also fire a bullet
streak from its own haft. The fix belongs with the same ADR: a
`ShotSpec.tracer?: false` (or an explicit `flash: false`) that `fx.shot` honours
— one field, in the file that already says *"a weapon asks for its own
litter"*. Everything else in the chord then works untouched.

---

## 7 — The phases, as they landed

All five are in, and all three gates are green (`npm test` 883, `typecheck`,
`check`). The goldens did not move.

**Phase 0 — bake and pin.** Fourteen clips added to `WANTED`, re-baked (32 of
116 now), CONTENT re-stamped. `site/test/melee-clips.test.ts` makes §1's
measurements executable — including the FK's own validation against
`gun-clips.view.ts`'s published `pistolReload` table.

**Phase 1 — the object.** `content/weapons/axe/` — a 10-prim wood-and-steel
build on a hip `tool` slot, one-handed, no seat, placed on the map in
`content/world/layout.ts` (it shipped registered but UNPLACED once, which is a
weapon that does not exist). `SwordIdle` is the carry, and
the weapon's rest pose is read from that same clip so the first tick of a swing
is continuous with the last tick of standing still.

**Phase 2 — the seam.** ADR 0074: `WieldSpec.swingFlag` + `swingKindMask` →
`PoseClipCtx.swing` / `swingT` / `swingKind`, plus `ShotSpec.tracer`. It grew
one field past the plan (`swingKind`) because a single 0..1 weight cannot say
WHICH of three visibly different swings is running, and grew a second consumer
inside the rig (the arm clamps — see the ADR).

**Phase 3 — the swing.** The arc, the swept hit, the shot record. Pinned by
`site/test/axe.test.ts` (12 cases).

**Phase 4 — the chain and the chop.** Tap → opener; hold → opener, follow-up,
chop. The joins are the source's own. Three synthesized placeholder sounds, on
two ids: a swing and a HIT are different sounds, because a whiff that sounds
like a kill is the worst lie a melee weapon tells.

**Phase 5 — the window to look through.** `axe swing` in the studio, and
`site/test/axe-swing-pose.test.ts` — which drives the real rig headless and
measures the drawn body, because a picture was not available this session.

### The hold, and how it was got right

Shipped, the axe was **held wrong**, and the reason is worth recording because
none of the phase-3 tests could see it: they all measured POSITIONS, and this is
a rotation.

The rig conforms the palm to `weaponRot ⊗ gripRot`. The pin was changed to put
the weapon at `foreQ ⊗ foreToWeapon(roll)` — riding the forearm — and the grip
socket was left describing the older convention. Nothing reconciled them, and
nothing could notice: measured, the conform was being asked for a **133° wrist
offset at the carry**, which the cone clamped into a wrung hold on every frame
including standing still.

Three attempts, and the measurement beat the reasoning every time:

| socket | carry wrist | swing wrist |
|---|---|---|
| authored independently (shipped) | 133° asked, clamped | — |
| derived: `foreToWeapon⁻¹` | 99° | 97° |
| …plus the hand bone's 90° rest offset | — | 116° |
| …plus its conjugate | — | **swept winner** |

The algebra says the hand bone's rest offset belongs in that composition. The
rig disagrees, and the reason is the same one that forced the reach clamp: **IK
matches position, not roll**, so the drawn forearm's twist is not the clip's and
no constant cancels the difference. Swept rather than argued, for the third time
in that file.

Two other things came out of it:

- **The carry is solved, not sampled.** A carry is a pose, not an arc, so it
  does not need the clip's forearm at all — its orientation is solved directly
  for the straight-wrist condition and pasted, the same tune-live-then-paste
  idiom the guns' mount numbers use. **5.8°**, against the deagle's 31.5°.
- **The head is double-bitted now**, and that is geometry rather than styling.
  A single-edged head cuts on the forehand and leads with its blunt side on the
  backhand; with a static grip socket there is no roll that fixes both. Two
  edges make the question disappear and let one roll serve every attack —
  weapon-hold.md's "some pose problems are modelling problems" a second time.

Calibration, because this metric has no natural zero: the two guns that have
been through the studio loop read 31.5° (deagle carry) and 74–82° (both, held).
The axe now reads 16° mean / 30° max at rest and 81 / 96 through a swing —
the straightest hold in the kit standing still, and inside the shipped band at
its worst.

### What the build corrected in this plan

Three, and each one was found by measuring rather than by reading the code:

1. **The weapon's orientation cannot come from the grip socket.** The obvious
   derivation — invert the rig's `handWorld = weaponRot ⊗ gripRot` contract —
   is stated in the rig's HAND frame, which the doll does not have. It put the
   haft at right angles to the arm: the edge sat 0.99 m out to the wielder's
   right while the axe was still hanging at rest. It rides the FOREARM instead.

2. **The edge roll cannot be one number.** Swept for real (the reasoned value
   scored 0.44 against the swept one's 0.97), the opener and the follow-up want
   very nearly opposite rolls — one is a forehand and the other comes back the
   other way. The roll is per-attack, and the wrist visibly turns over between
   the two hits.

3. **The arc must be clamped to a reach the arm has, and it costs range.** §9's
   first risk, exactly as written. Stating the arc from a shoulder the clip's
   spine had rotated put the grip 0.93 m from the drawn shoulder against a
   0.58 m arm, and an IK solver asked for the impossible does not stretch — it
   folds, which it did, to 0.39 of the arm's length. Fixed frame plus a 0.42 m
   ceiling brings the drawn hand to within 0.10 m of the haft at worst and
   0.06 mean — and shortens the weapon to the reach §4 now records.

## 8 — Deliberately not in v1

- ~~**Block as damage reduction.**~~ DONE (ADR 0089): `WielderCtx.guard` is
  the seam, `PlayerState.guard` remembers it, `pawnTakeHit` scales a frontal
  hit by it, skips the stagger and plays `ACTION_BLOCKED` (`SwordBlock`).
- **`SwordDash`.** A lunge that closes distance is a movement state
  (`AnimState`), not a weapon behaviour, and it belongs with the moves registry.
- **The GLB.** The prim build is the thing being judged; a model swap later is
  `ViewDef.model` and changes nothing in this plan.
- **Dismemberment as a default.** See §4 — it works today in prim mode and is
  blocked by the avatar retarget, not by the axe.

**One honest note on the bake.** Baking all fourteen was a deliberate call for
the future one-handed items, and it is worth naming the cost the bake test
itself names: *"this list was briefly twelve, of which nine had no reader"* —
`content/` is sim domain, in the CONTENT stamp, and in the shipped bundle. Six
of the fourteen have readers in phases 3–4; `Defend` and `SwordBlock` get theirs
when the block lands; `SwordDash`, `SwordAttack`, `MeleeHook`, `MeleeHookRec`,
`SwordRegularC` and `SwordRegularCombo` will sit unread until the second and
third one-handed weapons arrive. If those slip, the discipline says drop them
back to the gitignored survey table (`CLIP_BAKE_SURVEY=1`), where they can
still be watched in `/studio/clip/` without shipping.

---

## 9 — What was likely to go wrong, and what did

Ordered as written before the build. Three of the five happened; the notes are
what they cost.

- ~~**The clip's body and the sim's arc disagree.**~~ Avoided by construction:
  the pin samples the clip rather than approximating it, so there is no gap to
  tune. `site/test/axe.test.ts` pins the direction and the reach ceiling.
- **HAPPENED — the arm clamps ate the top of the arc**, precisely as described.
  Measured at 0.45 m of drawn hand off the haft. The clamps now relax on the
  swing window as well as the mount (ADR 0074's second half). And the residual
  after that was a second, subtler version of the same thing: the pin is stated
  in the yaw frame while the arm hangs off a chest that turns ~28°, so the ask
  has to be clamped to a reach the arm actually has — 0.42 m, which is what set
  the weapon's final range.
- **The strike window and the drawn strike drift apart.** The window is in
  ticks (sim), the clip is in normalised p (render). They are locked only by
  both being derived from the same authored duration; state that duration once,
  in the axe's own file, and let both read it.
- **A swing during a walk.** `SwordRegularA`'s legs move 115°, so it cannot
  play at full `legW` over a stride. `TreeChoppingLoop`'s move 29°, so it can.
  The light attack will need its legs weighted down or gated — decide it by
  looking, and expect the answer to differ per clip.
- **Nobody has felt any of this.** Every number above is measured or reasoned;
  none is played. The axe is a feel item more than any gun in the kit, and this
  plan's phase gates are all "and then look at it" for that reason.

---

## Where the pieces are

| | |
|---|---|
| The swing, and the segment both ends read | `content/weapons/melee.ts` (a category kit, beside the folders) |
| The axe's own numbers | `content/weapons/axe/entity.ts`; the authored arcs and the cocked still are `ArcKey`s in `content/weapons/axe/tune.ts` |
| The block's other half | `WielderCtx.push`/`guard` (engine `ctx.ts`) → `body/abilities/wield.ts` → `body/damage.ts` |
| Its prim build | `content/weapons/axe/view.ts` |
| The body's swing pose | `content/pawn/melee-clips.view.ts`, on `PoseClipCtx.swing`/`swingT` |
| The window seam | `WieldSpec.swingFlag`, ADR 0074 |
| The clips | `content/clips/table.ts`, via `WANTED` in `site/test/clip-bake.test.ts` |
| The measured floor | `site/test/axe.test.ts` (arc + strike + the carry's provenance), `site/test/axe-swing-pose.test.ts` (the DRAWN body), `site/test/melee-clips.test.ts` (the source's own HAND numbers) |
| Where the HEAD goes, per clip | `site/test/axe-arc-survey.test.ts` — `AXE_SURVEY=1`, writes a table |
| The window to look through | `site/studio/anim/`, scenario `axe swing` — **still owed a person** |
