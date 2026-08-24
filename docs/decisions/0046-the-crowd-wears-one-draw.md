# 0046 — The crowd wears one draw

**Status: PROPOSED — seams landed** (2026-08-24). The two extractions the
plan depends on exist and are drift-free by the full avatar suite:
`bindCore(vrm, rigDef, skin, morph, attachBones)` — the entity-independent
half of a bind (corrections, fit, targets, fingers, cull radius) — and
`poseTargets(targets, faceFix, faceYaw, bones, hipLift, perTarget?)` — the
per-frame retarget loop, with the hero's attach publish as the callback. The
crowd tier itself is NOT implemented. The avatar budget (24→32,
frustum-aimed) is the shipped stopgap; this is the endgame it points at:
**every zombie skinned, at a cost that does not scale with how many**.

The reference-clone insight supersedes part of the original plan below: the
crowd does not need the `K_j` pure-math path to ship. It keeps ONE detached
reference clone per src (bound through `bindCore`), poses it per crowd body
through `poseTargets` + `humanoid.update()` (no springs), and reads the raw
skeleton's world matrices into the palette. Parity with the hero tier is then
BY CONSTRUCTION, and the `K_j` derivation becomes a later optimization with a
reference implementation to test against — measured first, as ever.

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

## The honest unknowns, in order of risk

1. **MToon + `positionNode` override.** MToonNodeMaterial is a NodeMaterial,
   so the seam exists, but nobody has driven it with palette skinning; the
   outline pass and normal-dependent terms may fight the override. Fallback:
   a plain toon NodeMaterial wearing the VRM's textures — a LOOK change that
   needs eyes at the 5–15 m the crowd tier actually starts at in a crush.
2. **Palette upload.** One texture write per frame (~54 joints × 4 texels ×
   N). Do NOT use attribute update ranges — that path inflates 20× on the
   WebGPU backend (the §5a post-mortem); a whole `DataTexture` upload is one
   `writeTexture` and is the safe shape.
3. **No springs in the crowd.** Hair and coats freeze at rank 33+. Judged
   acceptable at the distance/occlusion the tier serves; needs eyes.
4. **Variants.** Each zombie variant wears its own src; one instanced mesh
   per src (4 draws, not 1 — still O(1) in crowd size).

## What it unlocks after

The palette compute is ~16–20 floats in, 54 matrices out, per body — exactly
the shape `horde-procgen` §4e-2 wants on the GPU. Landing the CPU version
first gives the compute-shader port a reference implementation and a parity
test for free.
