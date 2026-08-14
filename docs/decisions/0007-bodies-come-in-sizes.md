# 0007 — Bodies come in sizes: the per-region morph returns

**Status:** accepted · 2026-08-10
**Reverses:** schizo ADR 0025's removal of schizo ADR 0006 (the body morph).

## Context

A character's size was a first-class replicated property in the ancestor
(schizo ADR 0006): one canonical 1.75 m body plus a per-region `BodyMorph`
that every layer read instead of hard-coding 1.75. schizo ADR 0025 deleted it
at the fork, for a product reason rather than a technical one — *"schizo wants
two character surfaces… and one body size. A morph mechanic and a welded-mesh
backend are machinery for games we are not building."*

Two things make that worth revisiting rather than merely overriding.

**This kit is not that game.** It is a starter kit whose whole premise is that
several different games get built on it. "One body size" is a defensible
decision for one title and an odd default for a kit, and the first question
asked of it was how to have characters of different sizes.

**Half of 0025 is what this ADR reverses.** schizo ADR 0025 removed *both* the
morph and the procedural skin (schizo ADR 0024). Neither came into this kit:
there is no `skin.ts` and no `skin/` here, and the third skeleton backend was
never ported — the two that ship are prim pools and the VRM avatar. This ADR
brings back the *morph* half only; the skin stays removed.

What 0025 kept is why this is a port rather than a rewrite. It deleted the
mechanic but preserved the anthropometry underneath — `BODY`, folded from the
Drillis–Contini segment stack — explicitly because "the sim capsule, the mass
budget, the tuning, the rig's bone pivots, and the seat mount all depend on the
*same* numbers agreeing". That segment stack still matched tapestry's line for
line, so the model, the tuning scaler and the rig scaler came back essentially
intact.

## Decision

**Size and shape are replicated sim state again.** `BodyMorph` — global
`height`/`girth` plus per-region `{len, wid}` for torso/arm/leg/head/hand/foot
— rides the spawn op, and every layer derives from it: the capsule and mass,
the movement tuning, the standing doll, the get-up, the drawn skeleton, the
seat mount, the VRM fit.

### The invariant the whole thing rides on

**An identity morph reproduces the current pawn byte-for-byte.** Every scale
factor is a ratio of same-form expressions, so at identity it divides x by x
and is *exactly* 1, and `constant × 1` is bit-identical in IEEE. Consumers
multiply unconditionally with no branch, and the golden digests never move.

Where re-derivation would break that, the identity case short-circuits to the
authored values rather than recomputing them — and that is measured, not
assumed. Re-deriving the doll's layout from its joint chain at identity lands
`foreArm` and `thigh` 7e-18 and 3e-17 off their authored centres, which is
enough to change contact bit-patterns. `morphRig` likewise returns the original
rig **object**. The one place the invariant did break was found by an existing
test: the mass fractions sum to 0.9999999999999999 in IEEE, so an identity pawn
weighed 79.99999999999999 kg until the sum was normalised.

### Scaling by dimension, not by taste

The content of this change is *which* factor each constant takes:

| kind | factor | why |
|---|---|---|
| reaches, grips, ledge drops | **arm** | scaling a ledge grab by height leaves a long-armed body short of a lip it can visibly touch |
| strides, steps, foot clearance | **leg** | a long-legged body covers more ground per cycle instead of cycling frantically |
| probes measured off the shell | **radius** | a fat body's wall probe has further to go; a lanky one's does not |
| bob, dip, crouch, ground probes | **height** | |
| speeds | **√height**, dialled | Froude, interpolated toward arcade by `LocomotionFeel.naturalness` |
| strength, carry mass | **height²** | muscle cross-section |
| impulse thresholds | **mass × speed** | what an impulse *is* — a shove that staggers an adult must not stagger a body of twice the mass |
| muscle gains | **1/height** | holding a limb against gravity needs τ ∝ m·g·L ∝ s⁴ against inertia m·L² ∝ s⁵, so α ∝ 1/s |
| joint cones, angles, fractions | **none** | an angle is an angle at every size — and the cones are the safety net that keeps a slack body's flail anatomical |
| segment density | **none** | mass = density × volume and the boxes carry the volume; scaling density too would cube the cube |

`height` scales lengths and `girth` scales widths, independently — so
`{height: 2}` is a stretched body and a uniform giant asks for both. That is
what makes "lanky" and "stocky" expressible at all.

### Durations mostly do not scale

Strict Froude wants time ∝ √s. Most durations pass through unchanged, because
`VAULT_TICKS` is pinned to the rig's `VAULT_DUR` by `pawn-coupling.test.ts` and
a render constant cannot go per-entity without threading the morph into the
pose tables — and because animations running at a different rate read as lag
rather than as size. The visible cost is that a very large body's steps land a
little quickly for its stride.

The **get-up is the exception**, and it has to be: it is a path in metres, and
a body of 1.8× has 1.8× the distance to cover. It is also free to scale,
because nothing is pinned to its clock — the rig reads the get-up's pose, never
its timing.

## Consequences

- The morph rides the spawn op, so every replica and late joiner agrees. No
  codec work: ops are JSON and `exportState` already carried params. Runtime
  grow/shrink stays deferred, as tapestry deferred it.
- `MORPH_RANGE` clamps every axis to 0.5–2.0 at one boundary, because a spawn
  param is where an untrusted JSON number becomes a collider.
- Every entity carries a morph; the common case is the *shared*
  `DEFAULT_MORPH` reference, so a world of crates allocates nothing.
- **Found by the live tests, not by reading:** the upright assist's `TRUNK_I`
  was a single number calibrated for an 80 kg trunk, so a big body's righting
  torque was a fifteenth of what it needed; and `GETUP_INTERRUPT`, a fixed
  speed, made a big body's rise trip its own knocked-down-again guard and
  restart forever. Both looked like timing problems and were not.

## What it actually cost: one class of bug, four times

Everything that went wrong was the same mistake — a length describing a BODY,
left at the size it was authored at — and not one of them was in the
arithmetic. They were a probe cast a fixed distance, a guard subtracted as a
fixed length, a torque calibrated for one trunk, a threshold compared against a
fixed speed. Worth listing, because the pattern predicts the next one:

| what | left fixed | what it looked like |
|---|---|---|
| the rig's ground probe | 1.35 m from the body centre | a 1.8× body's centre is 1.575 m up, so the ray never found the floor: the rig concluded AIRBORNE, killed foot IK and played the air pose. **A standing character in a falling pose** — reported as "the giant floats" |
| `groundAt`'s `reach` | a parameter built for size, never passed | the foot-plant probe stopped 0.47 m above the floor, so plants fell back and the feet never reached |
| `TRUNK_I` | one number for an 80 kg trunk | a body with ~15× the moment got a fifteenth of the righting torque it needed, so it rose to an up-vector of 0.78 and toppled |
| `GETUP_INTERRUPT` | a fixed speed | a bigger body's legitimately faster rise tripped its own knocked-down-again guard and restarted forever |

Three of the four looked like TIMING problems and were not. All four were found
by measuring — a phase trace, a probe of drawn bone positions — rather than by
reading, and two of them only after a test that looked reasonable turned out to
prove nothing (waiting on a `mode` flag a failsafe also clears; comparing a
derived value against itself).

### The sweep was partial, and the shape of what it missed is the lesson

Going back over the same class deliberately — rather than waiting for the next
report — turned up three more, and they cluster in a way worth naming: **the
first sweep followed the bug**. "The giant floats" was a legs-and-probes
symptom, so legs and probes got swept thoroughly and the arm/hand side was
never opened. The structural tell is countable: `foot-ik.ts` had twenty
body-scaled lengths and `rig/ctx.ts` — which owns `reachArm`, the shared tail
that grip, hang, vault, land and wall all reach through — had **zero**.

| what | left fixed | what it does |
|---|---|---|
| `SlotDef.anchor` + `boneOffset` | the whole of gear placement, sim AND render | a 1.8× wearer holsters its pistol **0.096 m inside its own hip**; a 0.65× one wears it floating 0.099 m clear. The sim pinned both at the canonical spot regardless of a capsule ranging 0.57–1.57 |
| `MIDLINE_HAND`, `PALM_PIVOT_OFFSET`, the two-bone solver's near guard and elbow-lock guard | five arm call sites | the legs pass `0.2 · body.leg` and `body.leg`; every arm passed a bare `0.15` and defaulted the guard to 1 |
| `FRAME_NEAR`/`FRAME_FAR` | the camera's framing window | zoom distance scales, so a 1.8× character orbits to 28.8 m against a window ending at 8.5 and is dead-centred from its first step — the over-shoulder framing is simply gone |

Two things made these survive the first pass. **Duplication hid the arm one**:
`reachArm` exists precisely so every arm reaches the same way, but `rig.ts`
carries three inline variants of that tail, and a sweep that fixes the shared
function silently misses the copies. **Gear had no size test at all** — the
morph suite covers standing, walking, dolls and get-ups, and nothing wore
anything.

And gear needed more than a factor, because a slot offset is not one quantity:
it is *body surface* + *item clearance*, spelled out in `PLAYER_SLOTS`' own
comments ("pelvis half-width 0.17 + the gun's thin half ~0.03"). Only the first
half is the body's. So `fitGearOffset` moves the surface and carries the
clearance across untouched — and the morph and the avatar's proportions compose
into the **same** ratio through the same law, because a giant wearing a VRM
needs both and neither is a special case of the other.

The general form is now written into `render/CLAUDE.md` and `conventions.md`: a
constant in metres on a character belongs to a body, and which factor it takes
is the content of the decision. `morph-standing.test.ts` is the net for the
first two, and it is deliberately two kinds of assert — the arithmetic one
(a probe cast from the body centre must outreach the capsule half at every
size) would have caught the float outright and reads as obvious once stated.

## Known limitations, measured

- **A big body's rise is more violent than a proportional one.** Peak
  pelvis/torso speed through a completed rise is 0.87 m/s at 0.65×, 1.57 at 1×
  and 5.67 at 1.8× — a peak-to-average ratio roughly twice the canonical
  body's. At 1.8× that overlaps the scaled jolt thresholds meant to interrupt
  it, leaving the interrupt guard 1.02× of margin where the canonical body has
  2.0×. Up there the guard cannot really tell a rise from a shove. Fixing it
  means making the rise smoother, which is feel work.
- **Nothing here has been watched on hardware.** The tests say a 0.65× and a
  1.8× body stand on the floor, carry their dolls, walk without drift and get
  up. They cannot say whether either *looks* like a person of that size.
- The VRM keeps its own limb proportions (uniform height fit only), so its
  hands stay approximate against exact world contact points. The prim rig is
  exact; the avatar is close. Inherited from the ancestor and unchanged.

  **Now measured**, against the stock `content/pawn/body.vrm` — a ~3.5-head
  stylised figure, which is the honest stress case for a uniform height fit:

  | | prim | avatar (fitted to 1.75 m) |
  |---|---|---|
  | hips above sole | 0.905 | 0.715 |
  | shoulder above sole | 1.415 | 1.154 |
  | arm reach (shoulder→wrist) | 0.585 | 0.427 |

  The hips are corrected exactly (`hipOffsetY`), so the **feet land** — but
  only while the body is standing on those legs, and getting that wrong was
  worth its own entry. The correction assumes the prim's pelvis is a leg's
  length above the floor, which is the entire reason "my legs are shorter, drop
  me" is the right answer. Applied where the pelvis is placed by something
  other than legs, it just buries the avatar:

  | pelvis placed by | prim | avatar was drawn at |
  |---|---|---|
  | legs (standing) | 0.888 | 0.698 ✔ feet on the floor |
  | physics (settled ragdoll) | 0.109 | **−0.081** — half a body under the world |
  | a seat mount (truck cab) | 1.011 | **0.820** — 0.19 m through the cushion |

  So it scales by how much the pelvis is still a *standing* pelvis: it fades on
  the doll blend's own eased weight (releasing with the crash, returning as the
  character rises) and switches off outright when seated, because entering a
  seat is a hard pose switch in the rig too and easing only one of them slides.

  Nothing corrects the arms, so a wielded weapon — pinned by the sim at the point the
  *prim* hand reaches — hung **0.136 m** off the avatar's hand. A hand is
  0.084 m wide, so that read as detached, and no amount of rotation retarget
  could close it: the avatar's arm is 0.158 m shorter than the reach it is
  being asked to cover.

  **Resolved by moving the weapon, not the arm** (`RigRenderer.AttachFrame`).
  The avatar publishes the rigid move from its prim wield bone to the bone it
  actually draws, and the rig applies it to the drawn weapon. The arm keeps its
  own pose; the gun lands in the visible hand at any proportions, which the
  alternative cannot do — IK-ing the avatar's arm to the pinned grip fails on
  exactly the avatars that need it most, because a 0.427 m arm cannot reach a
  0.585 m target and would pin at full extension while aiming.

  The trade, stated plainly: **the drawn weapon leaves its sim body.** The pin
  stays replicated truth and the shot ray is still cast from it — aim-true
  ballistics converge on the crosshair, so accuracy is untouched — but the
  muzzle flash and the tracer's near end are re-anchored through `remapPoint`
  so shots leave the drawn barrel rather than thin air beside it.

  **Worn gear takes the same route, plus a fit.** Holsters, slings and packs
  hang off `SlotDef.bone` too, and the prim bone is 0.30 m from the avatar's at
  the chest — a backpack floating clear of the back. But moving the socket is
  only half of it, because a slot's `boneOffset` is not one quantity: it is
  *this body's surface* plus *how far the item stands off it*, and
  `PLAYER_SLOTS` says so in its own comments — the holster's `x: 0.21` is
  "pelvis half-width 0.17 + the gun's thin half ~0.03", the pack's `z: 0.2` is
  "chest half-depth 0.12 + the straps reaching ~0.085".

  Only the first half belongs to the body. So the surface moves and the
  clearance is carried across untouched:

      offset' = offset + sign(offset) · primSurface · (ratio − 1)

  Scaling the whole number instead would shrink the item too. On the stock VRM
  (crown ratio 1.95) that lifts the hat to 0.547 where the head only reaches
  0.464 — four centimetres of daylight under a hat that should be resting on
  it. The shift form gives 0.506, which is the crown plus exactly the 0.0425 of
  hat that was authored.

  It applies only where the offset actually clears the surface. A component
  smaller than the bone's own half-extent is a nudge inside the silhouette, not
  a clearance — the hat's `z: −0.03` tucking back into a head 0.13 deep — and
  those take the plain proportion, because shifting them by a surface they
  never touched would fling the hat off the back of the head.

  | measured span | governs |
  |---|---|
  | leg-root separation | pelvis x/z — holsters |
  | shoulder separation | chest x/z — pack, sling |
  | hips→neck | pelvis/chest y |
  | crown above the head bone (mesh, not skeleton) | head — hats |

  Depth has no skeletal span — no humanoid bone sits at the front or back of a
  torso — so it borrows the lateral one, and `AvatarSkin.gearFit` trims it when
  that proxy is wrong. `ratio = 1` leaves every authored number exactly alone.

  Unlike the weapon, this adds **no** render/sim divergence: a worn item's
  socket was already independent of its physics pin by design (`PLAYER_SLOTS`:
  "the rig draws worn items on the animated skeleton … while the sim pin keeps
  the physics body at `anchor` in the capsule frame"). All that changed is
  *which* skeleton.
