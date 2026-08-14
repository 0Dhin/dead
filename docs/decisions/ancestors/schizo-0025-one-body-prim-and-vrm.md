> **Inherited record — schizo ADR 0025.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0025`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0025 — One body: prim bones and VRM, nothing else

**Status:** accepted (schizo, at the fork)
**Supersedes:** [0006 — body morph size mechanic](schizo-0006-body-morph-size-mechanic.md),
[0024 — procedural skin over the prim rig](schizo-0024-procedural-skin-over-the-prim-rig.md)

## Context

schizo forked tapestry's `shapes` branch, which is exactly one commit ahead of
`main`: the procedural skin (ADR 0024). Characters therefore rendered as
smooth welded meshes rather than prims, and the playground opened on a lineup
of six differently-proportioned pawns — the body-morph showcase (ADR 0006).

Neither is wrong. Both are good work, and 0024's measurements are real: rigid
prim bones share a pivot but no geometry, so a 25° spine bend genuinely tears
an 80 mm hole at the chest. But schizo wants **two** character surfaces —
blocky prim bodies, and VRM avatars for authored art — and one body size.
A morph mechanic and a welded-mesh backend are machinery for games we are not
building.

## Decision

**One canonical body. Two surfaces: prim bones (default) and VRM (`view.avatar`).**

Removed:

- `ViewDef.skin`, the skin generator, `SkinSync`, and the topology/seam tests.
- The per-region body morph: `BodyMorph`, `PartialMorph`, `normalizeMorph`,
  `deriveBodyDims`, `MORPH_RANGE`, the `morph` spawn param, the `?morph`
  presets, the plaza showcase lineup, and the per-instance skeleton scaling
  (`morphRig`).
- `resolvePawnTuning` and `LocomotionFeel` — the size→tuning re-derivation.
  Every factor was exactly 1 at the identity morph, so the function was the
  identity function once one body was the only body.
- `BodyScale.height` / `.leg` and their 13 always-1 multiplications in the rig.

Kept — and this is the part worth being careful about — **the body model
itself**. `engine/src/body.ts` still exists as `BODY`, a constant folded once
from the Drillis–Contini segment stack. It was tempting to delete the file and
hard-code 1.75 at each call site; that would be worse. The sim capsule, the
mass budget, the tuning, the rig's bone pivots, and the seat mount all depend
on the *same* numbers agreeing, and one named constant is what keeps them
agreeing.

## Consequences

- **The golden digests did not move.** Both mechanics were byte-neutral at the
  default: the skin only read `boneWorld` (0024 says so explicitly, and it
  holds in reverse), and every morph factor was exactly 1. Removing them is
  provably identity, and the goldens staying green is the proof.
- A drift hazard appeared where the size-scaling used to be. The tuning table
  and `BODY` were authored together against the same 1.75 m adult, and nothing
  enforces that at compile time now that the tuning is no longer *derived*
  from the body. `kits/body/test/body-tuning.test.ts` is the replacement
  check.
- Recovering either mechanic is a `git log` away — both live in full at the
  `tapestry-netcode` tag.

## Note on the anthropometry

Pinning `BODY` surfaced that the segment stack's comments cite shoulder
0.818H and eye 0.936H, while the authored lengths give 0.816H and 0.934H (the
torso segment is 0.5005 where 0.818H − 0.53H wants 0.504). A 3.5 mm
difference, inherited from fy. It is **not** corrected: the rig's bone pivots
and the tuning's `EYE_HEIGHT` were both authored against the numbers as built,
so "fixing" the canon would move the character to match a comment. The test
pins the as-built values and says why.
