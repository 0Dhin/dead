# 0058 — A reload is the window a clip fits through

**Status:** accepted, 2026-08-26
**Where:** `WieldSpec.reloadFlag` / `recoilAbsorb` (`engine/entity/def.ts`),
`RigInst.reloadBlend`/`reloadT` + the mount spring (`client/render/rig.ts`),
`PoseClipCtx.reload`/`reloadT` and `RigDef.partMotion` (`client/def.ts`),
`content/pawn/gun-clips.view.ts`, `content/weapons/kit.view.ts`
**Pinned by:** `site/test/gun-anim.test.ts`, `site/test/gun-pose.test.ts`
**Re-baselined:** `golden-scenarios > wield + fire` (G2, deliberate — the
recoil envelope and the mount spring both change the aimed-fire pose)

## The problem

A pawn holding a gun gets **no authored animation at all**. Not by oversight —
`content/pawn/gait-clips.view.ts` opens every entry point with
`const free = 1 - c.wield; if (free <= 0.01) return`, and that is correct: a
held weapon is seated in the CHEST frame ([ADR 0024](0024-a-weapon-seats-on-the-body.md)),
so an authored torso rotation does not move a torso, it swings the gun.
Measured, a stride's worth of chest carried the eye 0.086 m off the sights
against an 0.08 budget.

The obvious next move is to turn some of it back on, and it does not work. For
any body inside the LOD near band the foot-plant IK writes `thigh`/`shin`/`foot`
outright, so what a clip can contribute to a NEAR pawn is the torso, the arms
and the head — and while a weapon is up, the mount owns the torso, the wield IK
owns both arms, and the aim owns the head. **There is no bone left to give.**

Meanwhile the bank holds `VRM|PistolReload`: a complete magazine fetch, with the
off hand travelling to a belt and back and the head turning onto the work. Both
`weapon-hold.md` and `combat-feel.md` list exactly that motion as owed.

## The decision

**Stop asking which bones a clip may borrow, and ask when their owners let go.**

A reload is the one window where they all do, by themselves:

- the mount comes DOWN — you do not un-blade to change a magazine, you bring
  the gun off the shoulder;
- the support hand must be RELEASED, because it has a magazine to fetch and
  cannot stay welded to the magwell it is emptying;
- the weapon cannot fire, so the aim owes the head nothing;
- and the ballistics never cared what the pose was doing — `kit.fireShot` is
  aim-true, and [ADR 0014](0014-the-drawn-gun-rides-the-drawn-hand.md) already
  says the drawn gun may diverge where the shot may not.

So the reload gets the off arm and the head, and nothing else in the frame is
being taken from anything. Three seams carry it:

1. **`WieldSpec.reloadFlag`** — the weapon names the bit of its own `animFlags`
   that means "reloading". The rig was reading `weaponStateOf(gun).reload`,
   which is holder-only script state; the level flag it should have been asking
   has been on the wire since [ADR 0031](0031-the-contact-lane-and-the-visible-reload.md)
   and the only thing missing was any way for a framework file to know WHICH
   bit, since an action and flag namespace is per-def by design.
2. **`PoseClipCtx.reload` + `reloadT`** — the eased weight and the envelope,
   parallel to `wield` and to `landT`/`landSev`. Content cannot derive either:
   `Ctx` deliberately refuses cross-entity anim reads (they land at wire-arrival
   ticks, which differ per replica, so a sim read would desync), and the ease is
   the renderer's.
3. **`RigDef.partMotion`** — a per-bone local translation hook for STATIC rigs,
   so a weapon's own slide, bolt and magazine can move. See below for why this
   is not `pose: 'custom'`.

The LEAD arm is deliberately not taken from the clip. It stays IK'd to the
weapon, which the weapon's own reload pin moves — and that split is what lets
one PISTOL-authored clip dress a rifle's reload too. An off hand fetching a
magazine from a belt is the same movement either way, and the hand holding the
gun is the sim pin's on both.

## Why `partMotion` is not `pose: 'custom'`

`weapon-hold.md` proposed `pose: 'custom'` for the weapon's moving parts, and it
would have broken ADR 0014. Animated rigs are posed in the FIRST pass of
`frame()` and static skins in a SECOND pass that runs after — and the whole
reason the second pass exists is that a wielded weapon reads its holder's
already-posed hand (`winst.posed`) to draw itself IN that hand. Moving a weapon
to `custom` moves it out of the pass that glues it to the palm: the gun would
cycle its slide beautifully while floating off the hand.

So `partMotion` is a driver INSIDE the static branch, and deliberately much
smaller than `CustomRigCtx` — translations only, no rotations, no root, no pose
ownership. A static skin still rides its body rigidly; this only says which of
its parts have slid.

## What the clips taught the procedural half

The bank has **no long-gun set**, and none can be sourced. So the clips that
cannot be played were measured instead, and what they measured became procedural
curves that every weapon wears:

- **The recoil is an envelope, not a ramp.** `VRM|PistolShoot`, retargeted:
  the firing elbow gives **0.32 rad** where `RECOIL_ELBOW` gave 0.18; the
  SUPPORT elbow gives 0.28 where we moved it not at all; both upper arms roll
  into the kick; the chest moves a measured **zero**; and the recovery passes
  THROUGH rest into a 26% undershoot before settling — which is the part that
  reads as a gun being controlled rather than a limb relaxing. `RECOIL_ENV` is
  that curve, sampled per source frame, with the head on its own slower one
  because a head nods AFTER a shot rather than recoiling with it.
- **The reload works at chest height.** Across the whole swap the clip's weapon
  hand never drops — it holds 0.32–0.38 of an arm above the chest and comes in
  and across. All three weapons were pinning their reload at thigh height, which
  is where a gun goes when you are putting it AWAY.

A clip could not have been played for the recoil in any case: a full-auto rifle
re-triggers every six ticks, and a clip restarted every 0.1 s never leaves its
first frames. Shape from the clip, timing from the game — the trade the pawn's
landing already makes.

## The raise is a spring

Separate from the clip work and long owed (`weapon-hold.md`): `mountBlend` eased
into the shoulder at 10/s, which arrives and stops, which is what a weightless
thing does. It is a damped spring now, overshooting ~5.7% past the seat at
0.25 s and settled inside half a percent by 0.52 — the seat lerp extrapolates
past the pocket at weights over 1, which IS the effect.

One implementation note worth keeping, because it cost a debugging pass: the
spring must stay engaged **while its velocity is still positive**, not merely
while the target exceeds the weight. Branching on the instantaneous comparison
alone hands the weight to the ease on the very frame it crosses the seat, which
zeroes the velocity and caps the travel at one step — measured 0.2% against the
~6% intended, with a test that passed anyway.

## What was rejected

- **Re-enabling the gait clips under wield.** The stand-down is correct; see the
  problem statement. Nothing here changes it.
- **The `AimUp`/`Neutral`/`Down` triad as an aim blendspace.** Measured, its
  chest pitch response is ~0.235 rad/rad and near-linear — the game's existing
  `AIM_TORSO_PITCH` plus `aimPitchOverlay` already sum to 0.32. What the triad
  adds beyond that is a large chest ROLL, and at the steep pitches it is
  authored at that number cannot be cleanly separated from the euler
  decomposition. Not worth moving a tested floor for.
- **`PistolIdleLoop` as the ready carry.** It is a TWO-handed ready and the
  deagle declares no `supportRest` — one-handed by design. That is a design
  call, not a measurement, and it is still open.
- **Playing the clip's LEAD arm.** It would fight the IK that holds the gun, and
  the gun is where the ballistics start.
- **`spineScale: 0` to exclude the spine.** It does not exclude it — it blends
  the live chest toward ZERO, taking the aim blade, the crouch fold and the
  momentum lean with it. `ClipToRigOpts.spineW` is the weight that was missing.

## What is still holder-only

The recoil still reads the wielder's own `shotTick`, so a teammate's gun does
not kick. The fix is symmetric with `reloadFlag` — a `WieldSpec.fireAction` the
rig edge-detects on the replicated action lane — and it was left undone because
multiplayer is parked ([ADR 0053](0053-multiplayer-is-parked-not-deleted.md))
and it cannot be watched. The reload and the weapon's own moving parts do NOT
have this problem: both ride replicated lanes and work on any replica.
