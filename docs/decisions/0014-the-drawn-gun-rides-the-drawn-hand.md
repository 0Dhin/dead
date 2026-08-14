# 0014 — The drawn gun rides the drawn hand

**Status:** accepted, 2026-08-13
**Where:** `packages/client/src/render/rig.ts` (the static-pass conform +
`remapPoint`), the support-hand target in `wieldArm`
**Pinned by:** `packages/client/test/wield-contact.test.ts`

## The problem

A wielded gun is a sim body: the gun's own `onUse` pins it each tick to a
pose computed from the wielder's replicated frame (body center, yaw, look).
The rig then IK-reaches the drawn arm toward the streamed grip socket. Two
different worlds each hold half of the pair — and nothing ever forces the
halves to touch:

- The **drawn** body leans into runs, bobs with the gait, folds into the
  crouch, and absorbs prediction corrections through per-body error
  smoothing. The **sim pin** knows none of that — it hangs off the rigid
  capsule.
- The arm chain **clamps**: reach (the aim extend sits near the arm's full
  0.58 m), the anatomical wrist cone, the midline guard, and every blend
  weight during transitions. Whatever a clamp eats, the hand lands short
  of the grip.
- With a VRM bound, the avatar remap is one frame stale by construction,
  which at sprint speed is centimetres.

The sum reads exactly as players describe it: the hand floats near the
gun, the gun floats near the hand, and the gap breathes as you move.

## The decision

Invert the visual relationship, the same way WORN gear already did ("the
capsule can't lean, bob, fold, or turn its head — the rig does"): after the
animated rigs pose (they draw before static skins — `frame()` ordering),
the gun's static pass reads the wielder's **real posed `handR` matrix**,
inverts the grip socket relation (`wrist = grip + palmPivot·palmRot`), and
draws the gun with its grip exactly in the palm — blended by the wielder's
own `wieldBlend`, so the equip sweep and the stow still travel. The
support hand targets the gun **where it will draw** (a cheap FK replay of
the just-blended lead arm), so both hands land on the same gun.

The **sim pin does not move**. It stays replication truth: the shot ray
casts from it, `onDerivePlacement` replicas pin to it, the flashlight beam
parks at it. Only the drawing diverges — and the divergence is published
per frame as an exact sim→drawn rigid delta so `remapPoint` puts the
muzzle flash and tracer on the barrel the player sees.

## Why the aim survives

The whole scheme is only sound because the ballistics are **aim-true by
design** (`kit.fireShot`): an eye ray finds the point the crosshair
promises, and the bullet leaves the muzzle *converging on that point*. The
drawn gun orientation is presentation; the shot cannot miss because of it.
This is the standard third-person trade (the crosshair is the truth, the
weapon is theatre) — we simply already owned the mechanism.

## What was rejected

- **Bending the arm harder toward the pin** — cannot work when the pin is
  out of reach, and the stock VRM's arm is 0.158 m shorter than the prim's
  (the remap comment's own measurement).
- **Moving the sim pin to track the drawn shoulder** — the sim must not
  read the view (S1, one direction forever), and the pin is deterministic
  replicated state.
- **Snapping the gun to the hand in the sim** — same S1 violation, plus it
  would move the real muzzle with render-only flourish.

## Addendum (same day): the arm chain must now be HONEST

Gluing the gun to the hand re-priced every small lie the arm pass used to
tell, because each one now rotates the weapon. Measured through a live
rifle sweep (`site/test/gun-pose.test.ts` — hip full-auto, sprint, aimed
fire on the move), the drawn muzzle sat up to **57° above the sim pin** —
the "gun points straight up when we shoot" bug. Three follow-ups, all
measured to ~0–6°:

- **`GRIP_WRIST_MAX` (2.4 rad) replaces `WRIST_MAX` (1.5) for grip
  conforms.** The anatomical cone was sized for wall-plants; the aimed
  rifle's socket demands more wrist than it allows, and the clamp's bleed
  (20° standing, 40°+ moving) became gun rotation. A gripping hand
  explains a big wrist; a skyward rifle explains nothing.
- **Recoil elbow absorb moves BEFORE the wrist conform**, so the wrist
  re-conforms against the bent forearm — the absorb reads in the arm, and
  the muzzle keeps the pin's authored kick instead of inheriting ~10°
  of accidental elbow rotation per shot.
- **The support hand gets one IK refinement pass** (gated at 1 cm so
  already-true near-midline reaches keep their bytes): `solveTwoBone`'s
  pitch/roll split is approximate and left a cross-body forend grip 5 cm
  off the wood. FK the solved chain, mirror the miss, solve again —
  0.3–1.2 cm measured. `WieldSpec.supportRest` (the rifle's two-hand
  ready carry) is what made the off hand's honesty matter at rest, and
  the rifle's carry itself was re-anchored from measured shoulder data —
  the old muzzle-right carry hung the forend 14 cm past the whole arm.

- The drawn muzzle can sit centimetres from the sim muzzle (clamp
  residual + lean/bob). FX are remapped; the flashlight beam is not (a
  40 m cone's origin being a hand's width off is invisible at night — and
  its DIRECTION follows the streamed rotation, which the conformed hand
  tracks to within the wrist cone).
- The `wield + fire` golden re-baselined: the support hand now reaches
  the drawn gun, not the streamed pin. Deliberate feel change.
