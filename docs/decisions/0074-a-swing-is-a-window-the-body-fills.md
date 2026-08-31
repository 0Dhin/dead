# 0074 — A swing is a window the body fills

**Status:** accepted, 2026-08-28 · amended 2026-08-29 (`swingKindMask` removed, then re-added as `stanceMask`; `PoseClipCtx.melee` added)
**Context:** the axe, the first melee weapon ([docs/melee.md](../melee.md))

## The problem

A gun's pose is decoration. `kit.fireShot` is aim-true, so the drawn weapon may
diverge from the shot and only the muzzle has to be honest — which is the whole
reason [ADR 0014](.)'s relationship works and why
[weapon-hold.md](../weapon-hold.md) exists as a *looking* discipline rather than
a measuring one.

**A melee weapon's arc is its hitbox.** The blade has to be where the hit says
it was, and the body has to be dressed to agree with both, or the player watches
damage land somewhere the axe visibly is not.

The body could not be told. There are exactly three item→body pose channels and
all three were built for guns:

| channel | added by | carries |
|---|---|---|
| `WieldSpec.reloadFlag` → `PoseClipCtx.reload`/`reloadT` | 0031, 0058 | a magazine swap is running |
| `WieldSpec.pointFlag` → `pointStanceOverlay` | 0059 | trigger down, aim up |
| `WieldSpec.fireAction` → the rig's recoil edge | 0066 | a round left the barrel |

None means *"this body is swinging"*, and content cannot derive it: the swing's
countdown is script state on the item, script state never streams, and a neutral
script may not read another entity's anim lanes at all (`WielderCtx.itemFlags`
exists precisely to confine that fact to a derive call).

## The decision

Add the fourth member of the family, in the shape the other three already have:

```
WieldSpec.swingFlag?: number      // which bit of MY animFlags means "swinging"
PoseClipCtx.swing: number         // eased 0..1, off that replicated bit
PoseClipCtx.swingT: number        // seconds since it began
```

> **Amended 2026-08-29, twice, and the second one undoes the first.** This
> shipped with a fourth field — `WieldSpec.swingKindMask` → `PoseClipCtx.swingKind`
> — so a holder's clip policy could tell three swings apart. The axe was cut
> back to ONE strike, the mask had no reader, and it came out: an unread channel
> is a channel that rots.
>
> It is back, as `WieldSpec.stanceMask` → `PoseClipCtx.stance`, because a charge
> height has to reach the holder's body pose. The axe then grew a second strike
> (up / catch-in-guard / chop); that combo loop is gone — the block is a still,
> and the attack from it is the down clip plus a blend, not a second authored
> chop. The mask carries charge bits plus `GUARD` / `DOWN`, which have readers
> again (`applyGuardStance`, `applySwingClip` picking `MELEE_DOWN`). Same
> discipline: unread bits stay out; these two are read.
>
> That is the discipline working rather than a flip-flop: the channel was
> removed when nothing read it and re-added when something did, and the round
> trip cost ~20 lines because the shape had been written down. Worth knowing if
> you are tempted to keep an unread field "for later".

…plus `SHOT_SPEC.tracer?: boolean`, so a weapon with no muzzle can reuse the hit
chord (impact burst, flesh bleed, hitmarker, kill confirm, camera punch — all
keyed off the generic `WeaponStateView`) without also firing a bullet streak out
of its haft.

## Why generalise rather than copy

Because the reload was consumer #1 of a thing that turns out to have two
members: **a window in which the weapon's relationship with the body changes.**

- A **reload** is the window where the weapon's owners LET GO. The mount comes
  down, the support hand is released, the weapon cannot fire, and the off arm
  and head are free for the length of the swap ([ADR 0058](0058-a-reload-is-the-window-a-clip-fits-through.md)).
- A **swing** is the window where they TAKE the body. The torso turns into the
  arc, the legs plant, the free arm counterbalances.

Opposite directions, identical shape: a replicated level flag, an eased weight,
a clock, and a content policy that spends them. That is the trigger this
codebase names for reshaping rather than duplicating — the second consumer
shapes the API, not a guess about it (schizo ADR 0009's rule, applied).

The alternative considered and rejected was riding `reloadFlag` for the swing.
It works today — an axe is one-handed and has no mount, so "bring the weapon
down and release the support hand" is harmless — and it would have cost no
framework change at all. It was rejected because the name would lie in two
files forever, and the cost of the honest version is 25 lines.

## What the window ALSO turned out to be for

Building it found a second consumer inside the framework, and it is the one
that made the difference between working and not.

The rig's lead-arm solve carries three stance clamps — the midline guard, the
inward roll bound, and the IK refinement pass — and all three relaxed only for
a **mounted** weapon, on the reasoning that "a weapon pinned to the shoulder
drags the lead hand across the chest's midline". An axe mounts to nothing, so
it got the full free-hand bounds: measured, the drawn hand sat **0.45 m off the
haft** at the peak of the opener, because the midline clamp was holding it on
the right side of a body the weapon had already left.

A swing is the same situation arriving from the other direction — the pin owns
the arm, and the arc it owns it along crosses the body. So the relaxations
answer to `max(seatW, swingW)` now. Still exactly 0 for a weapon that never
swings, so every gun and every golden is byte-identical.

The lesson generalises past this ADR: **the window is not only a channel to
content, it is the fact that the weapon owns the arm** — and anything in the
framework that assumes a free hand has to be told.

## The state the window sits inside (added 2026-08-29)

A swing is four tenths of a second. The rest of a fight is a body **standing
there holding the thing**, and this ADR had nothing for it: the pin put the
weapon in the hand, the wield IK dragged one arm down to it, and every other
bone was a person standing normally with an axe attached.

So `PoseClipCtx.melee` — eased 0..1, the wield blend gated on the held weapon
declaring `swingFlag`. **No new per-def bit**, deliberately: `swingFlag` already
means "this is a weapon that gets swung", which is exactly the population that
wants a stance, so this is derived rather than declared and is 0 for every gun.

The distinction it draws is worth naming, because the three channels above are
all windows and this is not one:

| | shape | asks the body for |
|---|---|---|
| `reload` | window | *let go* for the length of a swap |
| `swing` | window | *take* the torso, legs and free arm for the length of a blow |
| `melee` | **state** | *stand* like you are holding something heavy, until you are not |

A window outranks a state, so the stance yields to the swing outright rather
than blending underneath it — two owners on one shoulder reads as neither.

## What the stance word grew into (added 2026-08-29)

`stanceMask` was added above so a hold could say WHICH pose it is in rather than
just how much. It turned out to be the seam that carried a whole mechanic.

The axe's attack CHARGES: hold it and the arm raises, release and it swings from
that height. The raise has to be on the wire — a replica must raise its arm to
the same place — and the body's pose lanes have to be able to read it, because a
cocked arm is a different stance from a hanging one. Both fall out of the mask
for free: three bits of the weapon's own `animFlags` (a **u8**, `u8Field('flags')`
in `net/state.ts`, with five spare) carry a quantised 0…1, and putting those bits
inside `stanceMask` hands them to `PoseClipCtx.stance` without the framework
learning what a charge is.

That is the property worth keeping. A per-def bit would have needed an engine
change and a client change per mechanic; a masked WORD needs neither, and the
rig still cannot name a single thing content is doing with it.

Those bits are private to the weapon's own script, and that is not an accident
either: `wieldPairs()` skips entities that have a `wieldable` when it scans for
`AnimFlags.WIELD`, so a wieldable's `animFlags` is its own vocabulary. Without
that skip, bit 1 would mean WIELD and GUARD at the same time.

## What it does not do

**It does not move the arm.** The lead arm stays IK'd to the weapon, and the
weapon is pinned by its own script along an authored arc — ADR 0014's
relationship, unchanged. What the window buys is everything else: torso, legs,
head, and the free arm. That the pin's arc and the clip's body agree is a
constraint held by a test (`site/test/axe.test.ts`), not a hope: the arc is
SAMPLED from the clip rather than authored to resemble it.

**It does not stream anything new.** The flag rides the weapon's existing
`animFlags` word, which is already on the wire for the flashlight latch and the
reload level. A teammate's swing therefore reads on every replica for free —
the thing ADR 0031 had to be written to fix for the reload.

## Costs, accepted

- One more per-def bit a weapon has to name, and one more field a rig instance
  carries. Absent, every path is byte-identical — the goldens do not move, and
  every gun in the kit is untouched.
- `swingT` is a second clock beside `reloadT`. Justified because a swing's body
  clip has to know how far into the blow it is, which a 0..1 weight cannot say;
  the reload got away with one only because a swap is a single beat. (It was
  first justified by a COMBO needing to know *which* hit — that half of the
  argument went with the mask, and the clock stayed, because the pose still has
  to be scrubbed.)
- `ShotSpec.tracer` is a negative flag, which this codebase generally avoids.
  The alternative — a positive `muzzle?: boolean` defaulting true — would have
  the same shape with an extra reading; naming the loudest artefact is clearer
  at the call site than naming its absence.
