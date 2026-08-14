> **Inherited record — schizo ADR 0026.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0026`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0026 — Active ragdoll: one pose pipeline, behaviors over tone

**Status:** accepted 2026-08-06 · design in [`docs/ragdoll.md`](../../ragdoll.md)

## Decisions (the four forks, closed by the owner)

1. **Gameplay-true.** The standing doll is sim-side — real bodies that shove
   and get shoved — not a render-domain cosmetic layer. Solo pays no
   bandwidth for it; the replay canary polices its determinism.
2. **Grounded feel** (GTA/Euphoria register), not comedic-floppy. Tone
   defaults, damping ratios, and behavior thresholds all tune toward weight.
3. **All pawns.** The system lives in `kits/body` and applies to every
   humanoid by construction; NPC parity is the R4 acceptance, not an
   afterthought.
4. **R1 before R2:** behaviors on the *existing* crash-ragdoll swap ship
   before the standing body — most visible payoff, least architectural risk.

## The architecture call

One pose pipeline. The procedural rig remains the sole author of intent; a
per-region **tone** dial (0..1) decides how much physics mediates it; drawn
bone = slerp(rig, doll, 1 − tone). At tone 1 the drawn pose is 100 % rig, so
**the golden digests double as the regression net for the blend itself**.
Behaviors (catch-fall, protect-head, clutch-wound, get-up stages) are small
deterministic controllers that modulate tone and inject muscle targets —
Euphoria's model, sized to us.

## The capability call (verified against the pinned build)

The typed Rapier wrapper has **no spherical joint motors** — but the raw wasm
layer exposes per-axis motors *and* per-axis limits
(`jointConfigureMotorPosition(handle, AngX/Y/Z, …)`, `jointSetLimits`).
We reach past the wrapper, which is house precedent (revolute limits already
work this way). Consequences accepted:

- **No motor max-force in this build** (the raw API exposes model/velocity/
  position config only). Stability comes from moderate acceleration-based
  gains + critical damping + joint limits as the anatomical backstop —
  not force caps.
- Target decomposition uses the **trig-free rotation-vector form**
  (`qToRotVec`): direction from the quaternion's vector part, magnitude via
  the asin(x)/x Maclaurin series — pure polynomial, determinism-safe with no
  new transcendentals. (The naive 2·v form was tried first; the R0 spike
  measured its under-read as a systematic muscle-target shortfall — 0.021 rad
  at a 0.8 rad bend — and the series removes it to <0.3 % out to ~130°.)
- **Two spike findings, now permanent spec** (`test/motor-track.test.ts`):
  the raw per-axis position motors DO settle composed off-axis targets and
  DO survive snapshot round-trips bit-identically; and this build's
  `JointData.spherical` registers at the raw layer as a **Generic** joint
  (type 6), not Spherical (5) — a type guard on Spherical alone silently
  rejects every real joint. The torque-PD fallback was never needed.

## What was rejected

- **Cosmetic render-domain doll** — half the cost, but can never touch the
  world, and "gameplay-true" was the point.
- **True self-balancing biped** (no carrier) — the genre's biggest
  cost/risk item for a feel we can cheat convincingly: the capsule keeps
  balance authority; stagger leaks physics in over it.
- **Porting the client rig into the sim** as the muscle target source — the
  sim drive pose stays deliberately compact; exactness lives where tone ≈ 1,
  where the drawn pose is the rig anyway.
