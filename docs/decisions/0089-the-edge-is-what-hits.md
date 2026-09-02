# 0089 — The edge is what hits

**Status:** accepted, 2026-09-01 (branch `dhin`); sections 2 and 5 (the
authored arcs, the cocked key, the poll bash) superseded the same day by
[ADR 0090](0090-the-arm-goes-where-the-actor-s-went.md) — the arm they
authored bent where no arm bends. Sim + render + one framework seam. CONTENT re-stamped (`76711c2bd14fc0ec`). Goldens unmoved:
no golden scenario swings the axe. Pinned by `site/test/axe.test.ts` (the
three strikes, the edge gate, the block), `axe-swing-pose.test.ts` (the drawn
body over the new grammar) and `axe-overlay.test.ts`.

**Where:** `content/weapons/melee.ts` (arc keys, the spline, the edge sweep),
`content/weapons/axe/{entity,tune,view}.ts`, `content/pawn/melee-clips.view.ts`
and `content/pawn/view.ts`; the seam is `WielderCtx.push`/`guard`
(`packages/engine/src/entity/ctx.ts`), applied in `body/abilities/wield.ts`
and read by `body/damage.ts`; first person in `client/render/rig.ts`.

## The report

*"We do not like how our axe looks with our animations and how it behaves …
we want a quick attack from regular stance, a charged attack where we have
the axe up in a ready stance and this one gives us head shots if we can aim
it, and we like the block and want it to have its own attack … the biggest
issue is that we need our hatchet blade to be the thing that actually hits
people, facing the correct way, and look natural and smooth … we want the
enemy that gets hit to react as if it was actually hit in that spot from an
axe."*

Four asks, and the last two are the same ask twice: the thing that lands
has to be the bit, and the body it lands on has to know where.

## What was wrong, measured

- **The hitbox was one ball on the head, gated on nothing.** A contact with
  the poll, the flat, or a stroke whose edge trailed its travel all counted
  as a cut. The head has one bit, so the up-stroke the opener used led with
  its poll by construction (`MELEE_ROLL` chose the chop's face) — half the
  attacks in the game were hammer blows that did cut damage.
- **The charge fanned an arc; it did not aim.** Holding lifted the opening
  of the same up-stroke; nothing turned it toward a target or lifted its line
  onto a head. "Headshots if we aim it" had no mechanism.
- **The block was a picture.** RMB posed the axe across the face and the
  pawn's damage path had no way for a held item to say so.
- **The hit's point was a tracer sample** floating up to a ball's width off
  the skin, and its direction the head's travel — good enough for the doll's
  narrow phase (ADR 0069) most of the time, wrong for a chop, whose ray
  should go DOWN into the part.
- **First person did not swing.** The viewmodel returned before the pin.

## The decision

### 1. One roll, every cut descends, and a gate decides what a contact is

The head has one bit, so every cut comes down or across — never up. The
quick cut is the descending clip (`SwordRegularARec` p 0.30…0.80); the
overhead is authored. `MELEE_ROLL` turned a half-turn so the bit faces the
descending travel.

Four tracer points ride the head — three along the edge, one on the poll,
each a 0.13 m ball — and every one is swept tick to tick, sub-stepped so no
step exceeds the ball. A contact is a **cut** only if an EDGE point made it
and the bit's outward normal is within `EDGE_GATE` (cos 55°) of that point's
own velocity; anything else is **blunt** and takes the strike's blunt
profile, or nothing if the strike has none (a haft is not a weapon). No
mainstream game checks this (Chivalry 2 has no weapon-part factor); the
physics fencing games do. It is the rule that makes "the blade is what hit"
true by construction: a stroke whose edge trails does not miss, it lands as
the hammer blow it is, on a different sound (`ACTION_BLUNT`).

The last 15 % of every live window is dead (`DEAD_TAIL`): the follow-through
that scrapes a second body after the stroke has spent itself.

### 2. Three verbs, one button and a modifier

| input | strike | what it is |
|---|---|---|
| tap LMB (or a hold under 0.3) | **quick cut** — `STRIKE_QUICK` | the descending clip from the carry; 26 ticks, live 10–21, 55 dmg / 45 N·s, hit-stop 5 |
| hold LMB ≥ 0.3 of `CHARGE_TICKS`, release | **overhead** — `STRIKE_HEAVY` | authored arc out of the cocked still; 30 ticks, live 12–20, 120 dmg / 60 N·s × charge (1.25 / 1.2 at full), hit-stop 12, a step-in |
| RMB held | **guard** | the still, and a request to the pawn to stop 65 % of a frontal hit |
| LMB from the guard | **poll bash** — `STRIKE_BASH` | a 14-tick thrust off the guard keys with the head rolled a half-turn so the POLL arrives; 12 dmg / 60 N·s, blunt by declaration and by the gate |

**The cocked still** (`AXE_TUNE.cocked`) is where a hold waits: fist above
and behind the shoulder by the ear, haft up and back, bit facing the threat,
0.24 m from the arm root. The body under it is the chop clip's own wind-up
frame (`MELEE_COCKED_P`), faded in across the middle of the charge so a tap
never shows it. The overhead's first key IS this still, so the release does
not jump (pinned).

**The aim.** On release the overhead picks the best target within 1.8 m and
45° of the look, then turns its strike keys about the SHOULDER onto that
target's bearing (at most 20°), lifts or drops them onto its head (±0.25 m)
and reaches at most 0.12 m further. Bounded on purpose: a good aim is
rewarded, a rough one helped, and nothing pulls the wielder anywhere — New
World's homing-miss is what a pull-in longer than reach produces. A full
overhead also asks the pawn for a 3.2 m/s step-in (`WielderCtx.push`), which
is what lets the edge reach past a zombie's own swipe for once.

### 3. The reaction: keep the doll, feed it the truth

The user offered "maybe we need ragdoll". We already have one, and it is
already per-part: the victim's `selectStruckPart` casts the hit's ray against
its posed doll capsules, dips that region's tone by the impulse and applies
the impulse on the struck part (ADR 0069, schizo ADR 0026 R2). What it
lacked was honest input. Now:

- the contact **point** is projected from the tracer sample onto the
  target's bounding sphere along the line to its centre — on the skin, so
  the narrow-phase ray starts where the bit is;
- the **direction** is the edge point's own travel — for a chop, down through
  the part it went into, so a shoulder hit folds the shoulder and a head hit
  drives the head down, not sideways;
- the **impulse** is the strike's, scaled by the profile the gate chose, so
  a cut shoves less than the bash and the overhead shoves most.

Then the **hit-stop**: for `stop` ticks the pin holds where the edge landed
(`SwingState.stop`), the clock with it, while the body clip keeps its own
clock — so the torso goes on turning with the axe hung in the body, and the
drawn arm, IK'd to the pin, is dragged with it. The bite, for free. It lands
only on a body (`hit === 2`), never on a wall: pinned in a wall reads stuck.

### 4. The block is a seam, not a pose

`WielderCtx` gained two OUT fields: `push?: V3` and `guard?: number`. The
item writes, the pawn reads after `useWielded` and applies under its own
authority — the push as a velocity add after the movement wrote its own, the
guard remembered on `PlayerState.guard` for the damage path. `pawnTakeHit`
scales a hit from the front hemisphere less its edges (cos 70°) by
`1 − guard`, physical reaction with it, skips the stagger, and plays
`ACTION_BLOCKED` (33) — the sword set's own `SwordBlock`, dressed by content
on `RigDef.actions` — instead of the flinch. From behind, a hit is a hit. The
guard is a per-tick request, so a lowered block clears it by not asking.

### 5. The arc engine, and two things measured on the way

An authored strike is a list of `ArcKey`s in the yaw frame — where the PALM
is, which way the HAFT points, which way the EDGE faces — and `keyRot` makes
the orientation from the last two, so "the edge leads" is a property of the
key you wrote. The palm rides a Hermite spline THROUGH the keys, tangents
from the neighbours over their spacing, pinned to zero at both ends.

- **Per-segment easing was measured and thrown out.** It brought the head to
  a dead stop at every interior key: 0.040 m/tick AT the overhead's strike key
  against 0.250 the tick after — a chop that pauses on the skin before it
  bites. Through the spline the same window runs 0.108 → 0.187, monotone.
- **Straight-line blends fold the arm.** The hip and the ear sit either side
  of the shoulder and the line between them runs through it: the quick cut's
  raise brought the palm to 0.15 m of the arm root three ticks in (0.26 of
  the arm — `axe-swing-pose` caught it), and the charge's raise dipped to
  0.14 at half-hold. Every blend now goes AROUND the shoulder — direction and
  distance from the arm root separately (`palmBlend`) — and the reach runs
  monotonically 0.48 → 0.24. The pin's handover blend moved into the yaw
  frame for the same reason, which also stops a turning body dragging it.

### 6. First person swings

`viewmodelWeapon` now yields the camera seat to the pin by `inst.swingBlend`
— the seat weight is `wieldW · (1 − swingBlend)` on both position and
rotation — so a melee swing is the weapon's own arc in the main view and
eases back onto the seat as the window closes. A gun never swings, so its
seat is `wieldW` byte for byte.

## The numbers

From the arc probe (yaw frame, origin at the body centre, +y up, −z forward;
`SHOULDER` at y 0.557):

| | quick cut | overhead (full) | bash |
|---|---|---|---|
| window opens, head y | +0.53 (neck) | +0.84 | — |
| window closes, head y | −0.17 (below hip) | −0.17 | — |
| head forward, live | 0.74 – 1.05 | 0.76 – 0.95 | ~0.55 (reaches a capsule centre at ~1.0) |
| edge · travel, live, worst tick | 0.98 | 0.97 | −0.25 on the thrust (blunt) |
| head step per tick, live, max | 0.084 | 0.187 (> the 0.13 ball — the sweep earns its keep) | 0.045 |
| palm from shoulder | 0.48 throughout | 0.24 → 0.48 | ≤ 0.56 (a thrust) |

From the drawn body (`axe-swing-pose`, the `axe swing sweep` scenario): hand
off the grip socket ≤ 0.056 m on every strike, against bounds of 0.16 / 0.25
/ 0.23 the old strikes needed; wrist mean 83° across all swings, 123° on the
bash and 103° on the overhead — both at the cone on their worst frames, which
is the cross-body cost `docs/melee.md` already names and still owes an elbow.

## What is NOT verified, said plainly

- **Nobody has looked at it.** Every number above is measured; none is
  watched. The axe is a feel item more than any gun in the kit. The studio
  scenario `axe swing` and `/studio/anim/` are the loop; the user is the
  judge.
- **The sounds are placeholders** on four ids — the heavy is the whoosh
  louder, the blunt is the crack turned down.
- **Multiplayer is parked**, and this pass added two things that are not on
  the wire: the overhead's aim warp and the hit-stop. A replica's derived
  placement walks the unaimed arc and never stops. Un-parking (ADR 0053)
  has to put both on the flags byte or accept the drift.

## Deferred

- A directional camera kick on a landed cut (the kick is FOV-only today).
- A weapon trail on the live window.
- The pose tab drags overlay keys on the quick cut only; the overhead's and
  the bash's `ArcKey`s are edited in `tune.ts`. Dragging a key's palm in
  the studio is the obvious next tool.
- The elbow for cross-body strikes (`docs/melee.md`, still open).
