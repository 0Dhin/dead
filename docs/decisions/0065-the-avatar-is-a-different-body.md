# 0065 — The avatar is a different body

**Status: ACCEPTED** (2026-08-27). `AvatarInst.gripLift` and the
`onLegs`/`onHands` partition in `render/avatar.ts`; `RigRenderer.climbBlendOf`.
Pinned by `site/test/avatar-grip.test.ts`.

## The gap

**The retarget copies bone ANGLES, never end-effector positions.**
`poseTargets` writes each VRM bone's rotation from the prim bone's world
rotation; exactly one bone — the hips — takes a *position*.

That is the correct design (it is what lets any humanoid VRM wear any pose),
and it has one consequence that runs through everything below: **wherever the
prim rig solves IK to a WORLD POINT, the avatar misses that point by its own
limb-length error.** FK poses transfer perfectly. IK poses do not transfer at
all — they transfer the *angles the prim needed*, applied to a different arm.

Measured on the shipped assets, after the uniform height fit
(`avatarFitScale`), against the prim's shoulder→wrist of 0.585 m and
hip→ankle of 0.860 m:

| VRM | arm | vs prim | leg | vs prim |
|---|---|---|---|---|
| **body.vrm** (the pawn) | 0.427 | **−158 mm (−27%)** | 0.647 | −213 mm (−25%) |
| body-alt.vrm | 0.437 | −148 mm (−25%) | 0.757 | −103 mm (−12%) |
| normalzombie | 0.423 | −162 mm (−28%) | 0.737 | −123 mm (−14%) |
| tankzombie | 0.533 | −52 mm (−9%) | 0.690 | −170 mm (−20%) |
| tinyzombie | 0.344 | −241 mm (−41%) | 0.500 | −360 mm (−42%) |
| superzombie | 0.541 | −44 mm (−7%) | 0.739 | −121 mm (−14%) |

**Every shipped VRM is short in the arm, and no two are short by the same
fraction as they are in the leg.** A single uniform scale cannot fix that: fit
the height and the limbs are still wrong, and they are wrong by *different*
amounts at each end.

### What that did to the hang

A hang pins the body `HANG_DROP` = 1.0 m below the lip, so the lip sits
**0.970 m above the driven pelvis**. Reach above the hips, arms straight:

| | shoulder above hips | + arm | = reach | vs the 0.970 lip |
|---|---|---|---|---|
| prim | 0.527 | 0.585 | **1.112** | +142 mm of slack (arm slightly bent) |
| body.vrm | 0.456 | 0.427 | **0.883** | **−87 mm — cannot touch it** |
| body-alt.vrm | 0.341 | 0.437 | 0.778 | −192 mm |
| tinyzombie | 0.369 | 0.344 | 0.714 | −256 mm |

At the prim's actual (bent) hang angles the drawn drop on `body.vrm` is about
**190 mm**. That is the report: *with prims the wall hang is good; with the VRM
the character hangs too low and is not holding the top of the ledge.* It is not
a tuning error. **The stock avatar's arms are physically too short to reach the
ledge the prim is gripping**, and nothing was correcting for it.

### Why `hipOffsetY` did not already cover this

It covers the same problem at the other end — it drops the hips so a
short-legged avatar's **feet** meet the floor — and its own docblock states the
rule this ADR extends:

> The correction assumes the prim's pelvis is a leg's length above the floor…
> Where the pelvis is placed by something OTHER than legs, subtracting a
> leg-length difference from it just buries the avatar.

Seated and ragdoll were carved out for exactly that reason. **A body hanging by
its hands is placed by its ARMS, and was not carved out** — so while hanging,
the avatar was still being corrected for its feet, a correction with no meaning
in that pose, and not at all for the hands, which were the thing touching the
world.

## The decision

**The two corrections partition on the same weight the arms already ride.**

```
onHands = climbBlend × (1 − ragdollBlend)      // hang, mantle, vault
onLegs  = (1 − climbBlend) × (1 − ragdollBlend) // and 0 when seated
hipLift = (0, hipOffsetY, 0) × onLegs + gripLift × onHands   // world metres
```

`climbBlend` is `mv.ownsBody`'s existing eased weight (ADR 0005), newly
published as `RigRenderer.climbBlendOf`. It already means precisely "the arms
own this body", it already eases in at 16 and out at 8, and a mantle already
crosses it — so hands-law → feet-law is one blend with nothing new to tune.

**A VECTOR, not a height.** The first cut of this corrected Y only, and the
report that followed was the other half of the same error: *"we are a little
too far away from the wall and only our fingertips are touching."* An arm at
the grip points **0.62 out and 0.78 up**, so a shortfall along it lands in both
axes — on `body.vrm`'s 158 mm, 123 mm is vertical and **99 mm is horizontal**,
which is a hand's length. Correcting one axis of a three-axis error only moves
which part of the hand misses.

| VRM | short along the arm | vertical | horizontal |
|---|---|---|---|
| body.vrm | 158 mm | 123 mm | **99 mm** |
| body-alt | 148 mm | 116 mm | 92 mm |
| normalzombie | 162 mm | 127 mm | 101 mm |
| tinyzombie | 241 mm | 188 mm | **151 mm** |

The THIRD axis is deliberately not chased. Along the ledge the two hands' errors
are equal and opposite — a short-armed body's hands land closer together — so
they cancel in the mean, and a shared hip offset cannot move a spread. Both
hands are still on the hold, because a lip is an edge and not a point.

### The last knuckle is a trim, not a measurement

`gripLift` aligns the two skeletons' **wrists** exactly. It cannot align their
**palms**: the prim's authored grip puts its own palm box on the lip — 85 mm
long, 50 mm thick, knuckles a further 60 mm on — and no humanoid bone reports
where a VRM's palm surface is. A rig that stops at the wrist (`body-alt.vrm`,
21 bones) has nothing to measure even in principle. Same shape of gap as
`gearFit`'s "DEPTH has no skeletal span to measure".

Wrists aligned, the report was *"the bent part of the hand is still a little in
the wall."* So `GRIP_TRIM` aims the loop at **`primHand + trim`** rather than at
the prim hand: 20 mm along the body's facing and 12 mm up, scaled by body height
and by `skin.gripFit`.

Two things this got wrong first, both worth keeping written down:

* **The trim must live in the TARGET, not the applied offset.** The loop drives
  the measured error to zero, so a nudge added to the lift is a nudge the next
  frame cancels — it reads as no change at all.
* **The direction cannot come from the hand bone.** `handL` and `handR` carry
  opposite quarter-turn base rotations (`view.ts`, so a relaxed arm rests
  palm-to-thigh), so their matrix columns are the grip basis turned 90° apart
  and a trim read off one goes sideways on both. It comes from the body's own
  facing — the same `qRotate(yaw, [0,0,-1])` that found the wall — which the
  sim holds square to the wall through a hang.

**`gripLift` is MEASURED, not authored.** The requirement is "any VRM the
player picks before entering the game", and a per-skin trim (`skin.hipFit`'s
shape) does not survive that: it is one number per asset, hand-found, wrong for
the next asset. The pose loop already holds both skeletons' matrices for every
bone, so each frame it reads the hands' actual shortfall off the pose actually
drawn and asks for exactly that lift:

```
gripLift ← mean(primHand − avatarHand) + gripLift × onHands
```

**Exact, not iterative.** Lifting the hips by `d` translates the whole frozen
subtree by exactly `d`, so the hand moves by exactly `d` on every axis: the residual plus
what was applied *is* the answer, with gain 1 and no overshoot. One frame of
lag, on a quantity that changes at the speed of a hang. Tracked even on frames
where none of it is applied, so a grab finds the number already right instead
of easing into it over the first frames of the hang.

Both hands are averaged (`GRIP_BONES`): a hang grips with two and a vault
plants one, and averaging what is present is right for both — the mean is what
the two hands genuinely share, which is exactly the part a single offset can
move. Clamped to `GRIP_LIFT_LIMIT`
0.45 m for `hipOffsetY`'s reason: past that the avatar is not differently
proportioned, it is the wrong rig, and dragging it silently into place hides
that.

## What else this class of bug affects

The rule — **IK to a world point does not survive the retarget** — has more
consumers than the hang. Enumerated here because the survey is the useful part,
with what is already handled and what is not:

| system | IK target | state |
|---|---|---|
| **hang / mantle / vault grip** | the lip, the plant | **fixed here** |
| **weapon, main hand** | the grip | already handled — `wieldDelta` / `avatarBones` glue the gun to the AVATAR's hand, so the gun follows the VRM (`remapPoint` carries muzzle points across) |
| **weapon, SUPPORT hand** | the foregrip | **not handled.** The off hand is prim IK; the gun is on the avatar's right hand. A −158 mm arm puts the left hand off the foregrip |
| **foot plant** | the ground | partly. `hipOffsetY` is a bind-pose constant, so it is right standing and drifts with stride, crouch, stairs and slopes — the legs bend by copied angles onto a shorter leg |
| **two-handed carry** | the carried object | **not handled.** Same shape as the support hand |
| **wallrun hand brace** | the wall face | **not handled** — `climbBlend` excludes wallrun (it does not suppress the body) |
| **ragdoll** | the doll's parts | **not handled.** Parts are sized to the prim; a VRM follows their rotations, so limbs land off the physical body |
| **gear slots** | the body's surface | already handled — `measureGearScale` fits each axis from measured spans |
| **sim reach** (pickup, interact) | — | uses `armReach` from the morph, not the VRM: game-logic reach and drawn arm disagree by the same 158 mm |

The precedent this sets for all of them is the one used here: **measure the two
skeletons and correct from the measurement**, as `measureGearScale` and
`hipOffsetY` already do, rather than adding another per-skin trim.

## Consequences

* A hanging avatar's hands land on the prim's grip to under 5 mm, for any VRM,
  with nothing authored per asset.
* `hipOffsetY` now sits out of hang/mantle/vault as it already did for seated
  and ragdoll — a body is corrected for whichever limbs are carrying it.
* Cost is one vector subtract per hand per avatar per frame, inside a loop that
  already touches every bone, on module scratch.
* `poseTargets` takes the hip correction as a `Vector3`. The crowd tier
  (ADR 0046) passes a feet-only `(0, y, 0)`: its bodies are the distant ones and
  they never hang.
* Nothing in the goldens moves: the prim rig poses identically, and the
  avatar is not in them.
