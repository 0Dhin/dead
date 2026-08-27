# 0059 — The sight line is the contact point

**Status:** accepted, 2026-08-26
**Where:** `WieldMount.follow` / `WieldSpec.pointFlag` (`engine/entity/def.ts`),
`buildFollowDelta` (`client/render/rig/ctx.ts`), `pointStanceOverlay`
(`client/render/rig/overlays.ts`), `PawnTuning.AIM_SPEED_MULT`
(`body/tuning.ts`), `StageOpts.models` (`stage/stage.ts`)
**Pinned by:** `site/test/pistol-hold.test.ts`, `site/test/gun-anim.test.ts`
**Follows:** [ADR 0024](0024-a-weapon-seats-on-the-body.md) — this is its other half

## The problem, and it was one number in four places

[ADR 0024](0024-a-weapon-seats-on-the-body.md) established that a weapon
authored in the wielder's YAW frame — a constant offset from the capsule
centre — cannot stay where it belongs, because the capsule cannot lean, bob,
fold or turn its head. Its answer was the `pocket`: a seated weapon names a
point in the wielder's CHEST frame and the rig puts it there.

**A pistol has no seat.** The mount's own comment says so — "pushed out into
empty air, and the sim's extended-arm pin is already the right place for it" —
and the pin stayed on the capsule. Measured on the shipped deagle, the aimed
barrel against the shooting eye:

| stance | barrel vs eye |
|---|---|
| standing | **4.8 cm ABOVE** |
| walking | **14.8 cm above** |
| crouched | 11.0 cm above |
| crouch-walking | **23.6 cm above** |

A gun held above the head of a character supposed to be looking down it, and an
18.8 cm swing between two stances a player switches between constantly. The
per-stance ceilings in `pistol-hold.test.ts` never caught it because each is
satisfied by a gun in a *different* place — there was no assertion that the
stances agreed with each other.

Three more things measured out of the same look:

- The two hands sat **9.5 cm** apart against the rifle's 18. This kit's hands
  are 8.5 cm boxes, so at 9.5 they are one unreadable mass with the grip lost
  inside it — the exact failure `WieldViewmodel.hideSupport` exists for in
  first person, happening in third at two metres.
- **There is no aim-down-sights movement penalty**, so the pawn walked its full
  4.9 m/s with a rifle shouldered. At that pace the gait's own 1.5 m stride
  splays the legs nearly straight: a stance nobody could shoot from, under an
  upper body the mount is holding perfectly still.
- **Hip fire has no body.** `aimStanceOverlay` keys on `aimBlend`, which is 0 by
  definition when the trigger is down and the sights are not up, so the
  point-shoot was a weapon at the waist under a torso doing nothing at all.

## The decision

**A weapon with no seat still has a contact point — it is the sight line, and
the sight line rides the drawn head.**

`WieldMount.follow` (0..1) moves an unseated weapon by that fraction of the
offset between the drawn body and where the same body would be unanimated. The
sim pin keeps everything it was already right about — the look direction, the
recoil, the reload swing, the ballistics — and only the origin is corrected.

Two details that had to be measured rather than reasoned:

**The follow is SPLIT.** Height comes from the head, because the head carries
the shooting eye and a crouch folds the chest *and* counters at the neck — a
chest-only follow still swung the barrel 9.8 cm between a still crouch and a
crouch-walk. Reach comes from the chest, because a crouch pitches the head
forward and following *that* pushed the gun to 61.5 cm out, past the arm's own
58. How far the weapon sits in front of the body is the arm's business and the
pin already had it right.

**The follow is BOUNDED** (`MOUNT_FOLLOW_MAX`). Uncapped it reached 21 cm
crouch-walking — the same number the fake-swivel bug produced, and a real cost
rather than a cosmetic one: the drawn gun and the pin are allowed to part
company (ADR 0014 built that, and publishes the delta so the flash and tracer
stay on the visible weapon), but the BULLET still leaves the sim muzzle.

Alongside it, three fixes to the same family of problem:

1. **`AIM_PITCH_LIFT`** — the extension rides the look frame so the gun pitches
   1:1 with the aim, while the head pitches 0.45 of it. Steep in *either*
   direction wants the gun higher in its own look frame; the obvious signed
   form made the up case worse (10.7 cm → 13.3), and `|sin|` lands both inside
   7.1. The sine comes free off the look quaternion, which matters because sim
   code may not have trig at all (D1).
2. **`PawnTuning.AIM_SPEED_MULT`** — aimed movement at 0.55, which is also the
   oldest balance rule in the genre. Read one tick stale off
   `PlayerState.aimingPrev`, because speed is chosen at the top of the tick and
   `runWield` — which owns the whole rule for what counts as aiming — runs near
   the bottom.
3. **`WieldSpec.pointFlag` + `pointStanceOverlay`** — hip fire gets a body: the
   chest leans into the weapon, the head drops over the barrel, a small blade
   squares the shoulders. Deliberately a third of the aimed stance in every
   term, because that is the difference between shooting from the hip and
   shooting properly. On the same replicated-flag seam as
   [ADR 0058](0058-a-reload-is-the-window-a-clip-fits-through.md)'s
   `reloadFlag`, so a teammate hosing from the waist reads as one.

## Result

Every aimed stance, deagle, barrel against the shooting eye — and the last
column is the one the old ceilings could not express:

| | before | after |
|---|---|---|
| standing | 4.8 above | 2.9 **below** |
| walking | 14.8 above | 0.3 below |
| crouched | 11.0 above | 4.6 below |
| crouch-walking | 23.6 above | 1.8 above |
| **spread across stances** | **18.8 cm** | **under 5** |

Hands 13.2–14.5 cm apart, up from 9.5. Arm-reach spread — how differently the
two arms are working, the thing `pistol-hold.test.ts` was written for — halved
from ~0.18 to ~0.10.

## The tool could not show the third gun

`combat-pistol` had never been staged, and adding a scenario found out why:
`packages/stage` never built a `ModelSync`, so a `ViewDef.model` weapon drew as
its raw collider box — `hideParts: 'all'` is applied by the sync when the GLB
lands, and with no sync it never lands and never hides. A flat black slab where
a pistol should be.

`StageOpts.models` is opt-in exactly as `avatars` is, and for the same stated
reason: the goldens read this stage and a caller that passes nothing must get
the object graph it always had. The studio passes it; nothing else does.

Worth recording as a general lesson, because it is the second time in two days:
**a thing that has never been looked at is usually a thing the tool cannot
show.** The reload had never played in the studio because the scenario held a
semi-auto's trigger down; the combat pistol had never been seen because the
harness had no model path. Neither was a decision about the weapon.

## What was rejected

- **Following the head in all three axes.** Correct for the sight line, wrong
  for the reach — it put the gun past the arm's length in a crouch.
- **A signed pitch lift.** See above; measured worse.
- **Separating the two hands anatomically.** Moving the support socket down and
  *forward* did widen the gap, and pushed the off arm to 0.98 of its length —
  locked straight, which is precisely the "one arm reaching, one along for the
  ride" defect `pistol-hold.test.ts` was written to prevent. Sideways and down
  costs no reach and reads the same.
- **Giving the pistol a `pocket`.** A seat is a contact and a pistol has none;
  the follow is a correction, not a placement, and it keeps the sim pin as the
  thing that decides where the weapon actually is.
