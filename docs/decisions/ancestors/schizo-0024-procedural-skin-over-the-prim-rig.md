> **Inherited record — schizo ADR 0024.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0024`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0024 — A procedural welded skin over the prim rig

> **SUPERSEDED by [0025](schizo-0025-one-body-prim-and-vrm.md)** — schizo ships prim
> bones and VRM avatars only. The measurements below are still accurate; the
> welded-skin backend they justify was removed at the fork.

**Status:** accepted (2026-08-04)

The prim-bone biped draws one instanced box per bone. Bones share a *pivot*
but no *geometry*, so a joint is two solids hinging about a common point —
and the child's proximal face sits exactly on the pivot plane. Bend it by θ
and a wedge of `crossR × sin θ` opens up. That is not a tuning slip; it is
what the shape is.

Measured on the stock 1.75 m pawn (`test/rig-seams.test.ts` pins these):

| joint | overlap past the pivot | holds to | gap at a 25° bend |
|---|---|---|---|
| chest → belly | 0 mm | 0° | **80 mm** |
| belly → pelvis | 0 mm | 0° | 66 mm |
| head → neck | −2.5 mm | 0° | 57 mm (a gap *standing still*) |
| thigh → pelvis | 0 mm | 0° | 36 mm |
| shin → thigh | 0 mm | 0° | 30 mm |
| shoulder → chest | 50 mm | 42° | 0 mm |

So: turn or bend the pawn and the trunk tears open. Somebody had already hit
this at the shoulders and patched *that one joint* with 50 mm of overlap; every
other joint was left flush.

## The options, and why the cheap ones lose

1. **Overlap every joint** — grow each child's box back past its pivot. Free,
   data-only, and it closes the holes. But a joint then reads as two boxes
   crossing at an angle: the surface still creases hard, and the outer corner
   of the bend is a visible edge. It buys "no hole", not "a body".
2. **Joint caps** — a sphere at each pivot, which is what LEGO does. Cheap
   (spheres share one instanced pool), genuinely rounds the joint. Still a bag
   of separate solids: the cap's silhouette against the limb is a hard
   intersection, and a limb's own surface never bends.
3. **Rounded prims / capsule limbs** — nicer prims, same seam problem.
4. **SDF union + marching cubes** — real fillets everywhere, automatic. Needs
   a re-mesh per frame at 60 Hz, and destroys the boxy read worlds chose prims
   for. Rejected.

None of 1–3 make a joint *bend*. They make it *not gape*.

## Decision

Generate, at bind time, **one welded, GPU-skinned mesh per character from the
same `RigDef.bones` table**, and draw it instead of the bones' prims —
`ViewDef.skin`, a third skeleton backend beside the prim pools and the VRM
`avatar`.

The mechanism is a weld, not a patch:

- Bones listed in one **`chain`** become a single tube of cross-section rings,
  and the ring **at** a joint is emitted **once** — its vertices belong to both
  bones at 50/50. There is no seam to open, at any angle, by construction.
- Rings either side of a joint **blend their weights** over a band, so the
  surface curves through a bend instead of hinging.
- Branches (arm off chest, leg off pelvis) can't share one ring with three
  children, so a branch is its own chain whose start **cap** sinks into the
  parent (`inset`), weighted to the parent. The limb's base lives inside the
  torso and cannot tear out however far the joint swings.
- Rings are **superellipse** profiles (`boxiness` ≈ 3.4), not circles. The
  pawn still reads as built from boxes; it just stopped being *separate* boxes.

Cost, measured on the stock biped: **1910 vertices, 3768 triangles, 133 KB,
~7 ms to build**, one draw call per character, geometry shared between
identical pawns. Against the prim path's zero extra draw calls — worth it for
a character, which is why `pose: 'static'` skins are skipped outright.

## What this deliberately does NOT touch

- **The rig driver.** `pose()` computes exactly the poses it always has; the
  skin only re-reads the finished bone worlds. The golden digests are
  byte-identical, and stayed so through this whole change — the proof that
  this is a *surface* decision, not an animation one.
- **Pivots.** Only `geom`/`offset` feed the skin's shape, and neither enters
  `boneWorld` (`PoseCtx.boneLocal` composes `pivot ∘ rot` alone). A skin can
  never move a joint, so arm IK, foot plant, seat anchors and the VRM retarget
  all read the same skeleton they did before.
- **The determinism domain.** View data, client-only, never hashed, never on
  the wire — same status as the rig itself.

## Consequences

- `SkinSpec` has two exclusion lists, and the difference matters: `exclude`
  keeps a bone drawing as a **prim** (eyes — two crisp dark boxes read as eyes
  on a smooth face, and the blink is a prim-only squash), while `hide` drops
  it **entirely** (the shoulder boxes, whose mass is absorbed by the arms'
  proximal `swell`). Merely excluding the shoulders left two slabs floating
  beside the smooth arms — that shipped for one screenshot.
- **The silhouette must match the prims'**, because the rig's tuning (foot
  plant, eye height, camera) is fitted to it. End domes are therefore
  *inscribed* — the last bone's rings compress by the cap height so the pole
  lands on the box's own face. Bolted on instead, the head sat 120 mm tall.
- **Colour snaps to the dominant bone**, it does not follow the weights.
  Lerping smeared the sleeve→skin boundary down the whole upper arm where the
  prims had a crisp cuff.
- A **VRM `avatar` outranks a skin** — it brings its own surface.
- `tests/rig-seams.test.ts` now guards the spec: a bone added to the rig and
  forgotten in the skin is an unsealed joint, and fails. Worlds with their own
  rigs get `auditSeams` for free.

## Deferred

- Chains are declared for the biped rather than derived, because derivation
  can't know that shin→foot is a 90° L (welding it miters the ankle into a
  wedge) or that the shoulders are siblings of the arms at the same pivot.
  `deriveChains` still covers a plain limb tree for worlds that don't care.
- `pose: 'custom'` rigs (creatures) can take a skin, but none does yet — the
  chain derivation is the only thing they'd lean on and it is untested there.
- Per-bone materials/textures on a skin: one mesh, one material, vertex
  colours. A world wanting a textured character wants a GLB `model`.
