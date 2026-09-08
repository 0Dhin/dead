# 0124 — A thrown weapon lets go of itself, and a bone can glow

**Status:** accepted · 2026-09-08

Supersedes two accepted costs in [ADR 0123](0123-the-axe-that-comes-back.md).
Both were stated there as things content could not do; both were wrong to leave
standing, and the reason is the same in each case — the limitation was not in
the design, it was one missing argument.

## Context

0123 shipped the particle axe with two compromises written into it honestly and
neither of them acceptable once looked at:

1. **It threw on the wrong button.** The item's only way out of the hands is
   `w.drop`, which is a press the PAWN read (`Buttons.THROW`). An item that
   wants to leave on its own trigger has nothing to write, so the weapon was
   bound to THROW — and the ADR argued the case for it. The argument was
   sound and the mapping was still wrong: `input.ts` keeps THROW and DROP apart
   so a player reaching for "set this down" cannot get "send my only weapon
   into the dark", and the reply to that is not to answer *shoot* with a
   different button. The reference (Axe Arcade) throws on its attack button,
   and so does every player's instinct.

2. **Its dots could not glow.** `pools.acquireVirtual(geom, color)` took no
   material, so a static skin's bones were always the stock cel one however
   loudly the view declared otherwise; `ViewDef.material` reached parts alone.
   For most weapons that is a footnote — the collider is the part, the bones
   are a handful of prims nobody lights specially. For a weapon whose entire
   body is 208 bones and whose whole point is being made of light, it was the
   feature not working. 0123 called this "framework altitude, an ADR, and not
   something to smuggle in under a content change". This is that ADR.

## Decision

### `WielderCtx.release` — the third thing an item may ask of its holder

Beside `push` (a strike's step-in) and `guard` (a raised block), both from
ADR 0089: **`release` — *I have taken myself out of your hands this tick*.**

Written by the item, read by the wielder after `onUse` returns, applied under
the pawn's own authority, and handled on **exactly the path a THROW press
takes** — folded into that one branch rather than duplicated, so the
`autoSkip` memory and the draw lock cannot drift apart between the two ways
out of a hand.

That is the whole change: one optional boolean, one `||`. Nothing else in the
engine learns that a throwing weapon exists, and an item that never writes it
behaves precisely as before.

The particle axe now winds up over 23 ticks on the fire button's rising edge —
Axe Arcade's 0.38 s at 60 Hz — and goes. **The wind-up is committed:** letting
go of the trigger does not cancel it, because a throw you can call off is a
wind-up that might mean nothing, and a wind-up that might mean nothing is one
nobody reads. THROW and DROP still put the axe down, gently, like any other
weapon.

### `acquireVirtual` takes the def's material

Same signature shape as `pools.add`, same `CustomPoolMaterial`, and **the same
key** — the bare def name, deliberately identical to the one `createApp` builds
for that def's parts. One key rather than two is what makes the axe's 208 dots
and its hidden collider a single pool, a single compile and a single draw call.

`partMaterial` is *not* consulted for bones, and that is a rule rather than an
omission: it maps PART names, and a bone is not a part. Lighting one bone
differently from another is a per-bone material, which is a different feature
and does not exist.

The axe's dots are now unlit HDR white (1.9, plus up to 0.9 of fresnel rim)
against the post chain's 1.15 threshold. Unlit on purpose — this axe is a light
*source*, and a dot that dims because the sun is behind it is a dot made of
matter. The fresnel earns more here than on the exit sign's flat plate: 208
identical cubes lit identically are a flat sheet of dots, and a brighter
silhouette edge is what makes each one read as a round, glowing point.

## Accepted costs

- **A `colorNode` replaces the colour chain, per-instance colours included.**
  Every dot is therefore the same white, and the head/haft distinction is
  carried entirely by dot SIZE. That was already doing most of the work, and
  it is why the two sizes are not a detail — but a def wanting a *tinted*
  glowing cloud cannot have one through this seam.

- **The glow was not looked at on hardware by the agent that wrote it.**
  Headless GPU is SwiftShader (RULES C3). What is verified is the arithmetic —
  the dimmest fragment clears the threshold — and that the material reaches a
  pool at all, which is the part that was silently false before.

## Enforced by

- `packages/client/test/bone-material.test.ts` — a custom bone lands in its own
  pool, the factory runs once however many bones ask, and a def's bones and
  parts share ONE pool.
- `site/test/particle-axe.test.ts` — the FIRE button throws and the THROW
  button puts down; a released trigger still throws; the dot's HDR floor
  clears the bloom threshold and its rim does not blow out.
