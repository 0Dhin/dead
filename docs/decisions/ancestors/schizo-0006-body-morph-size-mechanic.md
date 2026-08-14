> **Inherited record — schizo ADR 0006.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0006`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0006 — Body morph: size & shape as a core mechanic

> **SUPERSEDED by [0025](schizo-0025-one-body-prim-and-vrm.md)** — schizo ships one
> body size. The morph mechanic described below was removed at the fork; the
> canonical body model it was built on survives as `BODY`.

**Status:** accepted (2026-07-18)

Character size and shape are a first-class, replicated property. One canonical
1.75 m body plus a per-region `BodyMorph` (`height`, `girth`, and per-region
`{len, wid}` for torso/arm/leg/head/hand/foot) derives `BodyDims`
(`deriveBodyDims`, in `@schizo/engine/body` so both sim and render read it),
and **every layer reads the dims** instead of hard-coding 1.75 m:

- **sim** — the pawn's capsule (height AND radius) and real-mass budget derive
  from the morph (`pawn.ts` `parts`/`foldCollider` are spawn-param factories;
  mass = Σ per-region volume × density). A morphed pawn is a genuinely
  bigger/heavier body, not a re-skin.
- **tuning** — `resolvePawnTuning(base, dims, feel)` scales lengths by their
  body factor (reach←arm, step←leg, hang←arm…), speeds by an arcade↔natural
  (√height) interpolation, strength by size². Determinism-safe (sqrt only).
- **rig** — `morphRig` builds a per-instance scaled skeleton; because the arm IK
  reads limb lengths off the same bone pivots, FK draw and IK solve stay
  consistent, so hands land on the true world point at any size.
- **interactions** — cliff-hang offset scales with arm reach (hands grip the
  real lip); seats pin the rider's HIPS via `SeatDef.riderHalf` (a short pawn
  sits low, a tall one tall, both on the cushion).
- **avatar** — a VRM is uniformly fit to the body height; with hip-pinned
  seating it sits correctly (fixes the roof-clipping). It keeps its own limb
  proportions, so its hands are approximate against exact contact points — the
  prim rig is exact, the avatar is close.

**Invariant:** the identity morph reproduces the current pawn BYTE-for-byte —
every scale factor is exactly 1 at identity, `morphRig` and `resolvePawnTuning`
short-circuit, and the golden digests never move. That is the refactor gate the
whole feature rides on.

**Netcode:** the morph is authoritative SIM state (it drives physics), never
derived from the client-only VRM. Today it rides **spawn params** (in the spawn
op, so every replica + late-joiner agrees) and is clamped to `MORPH_RANGE`.
Playable via `?morph=` and showcased by the plaza lineup.

**Deferred — runtime grow/shrink.** Changing size mid-game is designed but not
built, to avoid a wire-protocol change unreviewed: add a reliable ordered
`setMorph` op (mirrors the seat/gear flow — `ctx.requestMorph` →
`onLocalMorphRequest` → op), ease the live morph toward the target in the
determinism domain (tick-counted, like the crouch fold), re-derive the capsule
+ mass each tick, and serialize the eased morph in the snapshot for late-join.
The rig already re-reads the morph, so it re-fits for free. No drop-tolerant
stream (physics-affecting → reliable lane only).
