# 0051 — The solver split, probed and killed

**Status: PROBED AND KILLED on its own measurements** (2026-08-25, one
sitting, reverted the same day — the tree carries none of it). Recorded
like the `setEnabled` probe (horde-procgen Part 5b): the numbers are the
value, and the retry conditions are explicit.

## The hypothesis

`DEFAULT_SOLVER_ITERATIONS` is 16 because impulse-jointed assemblies sag at
Rapier's default 4 (a chassis on revolute wheels cambers). But 16 was a
property of the WORLD when it looked like a property of a few stiff BODIES
— and a press is 240 zombie capsules paying vehicle-grade iterations on
plain capsule contacts. Plan: world default → 4, stiff parts carry
`additionalSolverIterations(+12)` so any island they are awake in solves
at 16 (`PartDef.solverBoost` + a `BodyCap.setSolverBoost` regime derive).

## What the probe measured, in order

1. **The raw ceiling is real.** Same crush-240 world at cfg 16 vs 4:
   **7.34 → 3.02 ms/tick (−59 %)**. The press IS mostly solver.
2. **The press is capsules, not dolls.** Census after 900 warmup ticks:
   239/240 zombie CAPSULES awake; dolls asleep (6 × 13 parts up). The
   standing doll's ghosted parts sleep beautifully.
3. **A possessed pawn's doll never sleeps**, and its island reaches the
   pile (the pelvis chain), so ANY awake boosted body re-escalated the
   whole press island: with dolls def-boosted the paired bench kept only
   **crush-240 −11 %** of the −59 % ceiling. Zeroing the upright doll's
   boost recovered −23 % — and broke things (next).
4. **THE KILL: base-4 + boost-12 is NOT base-16.** The boost demonstrably
   does not buy back the same solve — position-phase behaviour stays near
   the base (penetration recovery, position stabilization), whatever the
   velocity phase does. Evidence, each at islands nominally "back at 16":
   - a knockdown tumble's foot penetrated the floor **0.23–0.35 m**
     (avatar.test.ts's under-the-world pin — the exact symptom class);
   - the crash leg sweep BULLDOZED instead of pivoting (torso upY never
     crossed −0.1; the beats read the standing doll's entry state);
   - the elevated get-up landed short of its 3 m platform;
   - the corpse sprawl parked an arm at sky 0.48–0.62 (was ≤ 0.21), and
     longer DEATH_DRAIN / SETTLE_ARM_BEAT measurably could not fix it.
   Every behaviour tuned against base-16 needed re-tuning one test at a
   time, against solver semantics we do not control. That is not a
   campaign, it is a treadmill; feel beats frame, so: killed, reverted,
   goldens restored bit-identical.

## What would justify a retry

- **Proof of equivalence**: a parity harness showing base-N + boost-M
  reproduces base-(N+M) to tolerance on a jointed-body zoo — if a Rapier
  release makes additional iterations include the position phase (or
  exposes per-island iteration control), the −59 % ceiling is still
  sitting there.
- **The island splitter**: the standing doll's pelvis is already
  "solver-immovable" by intent (locked, script-pinned). If it were
  structurally FIXED while upright, the doll island would split from the
  capsule/pile island, and stiff dolls could coexist with a cheap press.
  An ADR-sized change to ADR 0026 R2's regime machinery.
- Either way the bench + census in this file's history are the
  instruments; the crush A/B takes minutes to re-run.

## Where the press work goes instead

The crush profile's remaining attributable CPU: zombie brains ~12–15 %
(`onTick` 5.4 % self, `peers` 1.8, `capFor` 1.6) — press-aware
DETERMINISTIC brain striding is the next Phase-2 lever, content-altitude,
no solver semantics involved. The frame-side protections (ADR 0050's clamp
+ governor) already hold the press at playable framerates.
