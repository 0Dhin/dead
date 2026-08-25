# 0046 — The crowd wears one draw

**Status: ACCEPTED — Phase 1 landed** (2026-08-24); **the `K_j` pure-math
pose path landed on top** (2026-08-25, ~77 % off the crowd pose cost,
bit-exact parity — see the update block below); **DEFAULT ON**
(2026-08-25): the close-range look passed its live judging — the player's
call, and the player made it — with the perf case already closed.
`packages/client/src/render/avatar-crowd.ts`; `?crowdskin=off` keeps the
prim A/B, and the gfx.avatars 'Prims' setting un-dresses the crowd through
the ordinary exit overlap (pinned in `site/test/avatar-crowd.test.ts`).
Verified on hardware the day Phase 1 landed: **151 crowd bodies drew
skinned in 4 instanced draws** (one per zombie variant) beside the hero
tier's clones — the WGSL compiled under MToonNodeMaterial's `positionNode`
override (the ranked unknown, and it held), poses were genuine retargets
rather than T-poses, and there was no origin blob and no vertex explosion.

The seams it stands on: `bindCore(vrm, rigDef, skin, morph, attachBones)` —
the entity-independent half of a bind — and `poseTargets(...)` — the
per-frame retarget loop with the hero's attach publish as a callback. Both
landed drift-free by the full avatar suite before a line of crowd code
existed. The avatar budget (24→32, frustum-aimed) remains the default-path
behaviour; this is the endgame it points at: **every zombie skinned, at a
cost that does not scale with how many**.

The reference-clone insight superseded part of the original plan below: the
crowd did not need the `K_j` pure-math path to ship. Phase 1 kept ONE detached
reference clone per src (bound through `bindCore`), posed it per crowd body
through `poseTargets` + `humanoid.update()` (no springs), and read the raw
skeleton's world matrices into the palette — parity with the hero tier BY
CONSTRUCTION, and `K_j` a later optimization with a reference implementation
to test against.

**That later optimization LANDED (2026-08-25), measured first as promised.**
A 30 s live sampling profile at `?mode=sandbox&horde=300&crowdskin` put the
crowd pass at 10.8 % of wall (~2.2 ms/frame, ~29 µs per posed body) — nearly
all of it the reference clone's scene-graph machine (`poseTargets`' walk,
three-vrm's normalized→raw transfer, a forced `updateMatrixWorld` over the
whole clone). `buildKjProgram` (avatar-crowd.ts) folds all of that into one
constant per raw joint at group build; the per-frame path is quat math off
the rig's posed matrices into the palette, no Object3D touched. Same profile
after: **2.6 % of wall (~0.5 ms) — the crowd tier's pose cost fell ~77 %**,
horde-300 48–51 → 56 fps in the same sitting. The parity gate held better
than its 1e-6 spec: on the real VRM, live, the K_j palette matches the
reference clone's **bit-exactly at f32** (`parityProbe`, verified against a
deliberately perturbed input); headless pins in avatar-crowd.test.ts cover
the fold, the unmapped-joint follow path, and parity across settling poses.
The reference path stays in the class as the oracle and as the shipping
fallback for any VRM the fold refuses (scaled joints, no raw-bone access).

## The wall this removes

A hero-tier avatar is a cloned scene subtree: ~118 Object3Ds, a spring-bone
manager, its own draw. The budget exists because 83 of those measured 15.4 ms
of render CPU at tier OFF. No cap fixes the underlying shape — cost per
skinned body — it only chooses who pays it. The crowd tier inverts the shape:
instances of ONE mesh, bone palettes in ONE storage texture indexed by
`instanceIndex`, poses computed as pure math into a `Float32Array`. No
subtree, no springs, no per-body draw. Under WebGPU the classic "skinned
meshes cannot instance" wall is gone: the palette is no longer a bound
uniform per mesh but a texture lookup (`textureLoad` is legal in a vertex
stage), and three-vrm's MToon loads as a NodeMaterial whose
`positionNode`/`normalNode` can be overridden.

## The two-tier shape

- **Hero tier** (exists today): the nearest `AVATAR_BUDGET.max`, frustum-
  aimed — full retarget, springs, fingers, attach-frame publish, first-person
  machinery. Unchanged.
- **Crowd tier** (this ADR): every other zombie inside ~60 m wearing the same
  `.vrm` src — one `InstancedMesh` per src, identity instance matrices (the
  palette carries the full world transform), culling off per the pools
  convention. Excluded: bodies mid-dissolve (`fade < 1` falls back to prims,
  which already fade), bodies wearing gear (zombies wear none), first person.

## The derivations worth not re-deriving

These took real reading and are the reason this file exists:

1. **The correction constants must come FROM the existing bind, never be
   re-derived against the raw rest basis.** `bind`'s correction machinery
   (limb-axis selection, roll pinning via the body-forward frame,
   ill-conditioning fallback) is hundreds of lines of hard-won geometry
   producing `c_j` in the NORMALIZED basis. A second derivation against raw
   rest is "a second retarget with its own basis to get wrong" — the exact
   smell `rig.view.ts` warns about. Refactor the correction block into an
   exported `deriveCorrections(rigDef, vrm)` and call it from both.
2. **Normalized→raw is a constant right-multiplication.** VRM normalization
   means a normalized bone's rest world rotation is identity, so
   `rawWorldQ_j = normWorldQ_j ∘ rawRestWorldQ_j`. With the hero identity
   `normWorldQ_j = faceFix ∘ fyWorldQ ∘ c_j`, the crowd constant per mapped
   joint is **`K_j = c_j ∘ rawRestWorldQ_j`**, and the per-frame math is one
   quat multiply per mapped joint: `rawWorldQ_j = fyWorldQ_{m(j)} ∘ K_j`.
   Unmapped joints follow their parent: `rawWorld = parentRawWorld ∘
   rawRestLocal`. Positions: hips from the prim pelvis world position (with
   `hipOffsetY × onLegs`, same rule as the hero path); every other joint is
   `parentPos + parentWorldQ · (parentScale · rawRestLocalPos)`.
3. **The palette entry is `world_j × invBind_j`** with the skinned mesh's own
   `bindMatrix` folded in once at build — take `invBind` from the template's
   `skeleton.boneInverses` after `VRMUtils.combineSkeletons`, never recompute.
4. **Morph scale rides the world compose.** Per-body joint scales (the morph
   fit) accumulate down the chain exactly as the node version's matrix chain
   did — track the parent scale product per joint or the limbs shrink without
   moving their children.

## The parity gate

The whole scheme is testable headlessly without a `.vrm`: build a synthetic
3–5 joint skeleton, run the SAME pose through (a) a THREE.Object3D reference
chain and (b) the palette math, and compare world matrices to 1e-6. Then the
real gate: pose one live zombie through both tiers and diff the palettes —
the hero path IS the reference implementation. A crowd body must be
byte-close to the hero body it would have been.

## The unknowns, updated by the Phase-1 landing

1. **MToon + `positionNode` override — HELD.** Compiled and drew correctly
   on the first hardware it met. The outline/normal-dependent terms did not
   fight it at distance; close-range judgment stays with the player.
2. **Palette upload — safe shape used, cost now measured.** One whole
   `DataTexture` per src per frame (never attribute update ranges — the §5a
   post-mortem's 20× inflation). ~0.9 MB resident per group; the 2026-08-25
   live profile put `copyExternalImageToTexture` at ~1.8 % of wall
   (~0.37 ms/frame at horde-300) — real but not the wall; a row-range upload
   is the refinement if it ever is.
3. **No springs in the crowd** — hair/coats hold their bind drape. Needs the
   same close-range eyes as the material.
4. **Crowd shadows are OFF in Phase 1**, deliberately: whether the WebGPU
   depth path honours `positionNode` is checkable only on hardware, and the
   failure mode is one giant unskinned shadow blob at the origin. Turn on and
   look, or leave crowd bodies shadowless (hero bodies still cast).
5. **Per-body dissolve** — a retiring corpse (`state.gone > 0`) exits the
   crowd and fades on its prims. A per-instance fade attribute is the later
   refinement.
6. **Variants — CONFIRMED**: 4 srcs, 4 draws, O(1) in crowd size.

## What it unlocks after

The palette compute is ~16–20 floats in, 54 matrices out, per body — exactly
the shape `horde-procgen` §4e-2 wants on the GPU. Landing the CPU version
first gives the compute-shader port a reference implementation and a parity
test for free.
