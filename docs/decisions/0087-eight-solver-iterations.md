# 0087 — Eight solver iterations, probed and killed

**Status: PROBED AND KILLED on its own measurements** (2026-09-01, one
sitting, reverted the same sitting — the tree carries none of it). The
companion to [0051](0051-the-solver-split-probe.md), which killed the
per-body SPLIT and left the plain global middle value unmeasured. Now it
is measured.

## The hypothesis

Rapier's default is 4 iterations; the world runs 16 for jointed assemblies.
A same-sitting A/B (`solverIterations` 16 / 8 / 4, headless, three scenes)
put the ceiling on the table:

| scene | 16 | 8 | 4 |
|---|---|---|---|
| crush-240 | 5.66 ms | 4.78 (−16 %) | 4.20 (−26 %) |
| approach-100 | 6.24, p95 12.05 | 4.26 (−32 %), p95 7.88 | 3.21 (−49 %), p95 5.68 |
| rest-800 | 6.44 | 5.48 (−15 %) | 5.04 (−22 %) |

The approach scene — a wave walking in, the state a player watches every
round — responds hardest because it carries the most AWAKE dolls (15 of 100
inside the 20 m wake band, each a 12-joint motored chain), and joints are
what iterations are spent on. A plain 16 → 8 looked like the largest single
sim win available, costing no code: re-baseline the goldens, re-check the
four behaviours 0051 saw break at 4, and see whether 8 holds where 4 did not.

## What the suite said at 8

It does not hold. Nine behaviour tests fail, not counting the nine golden
snapshots that a feel change would legitimately re-baseline:

| test | at 16 | at 8 |
|---|---|---|
| `motor-track` — a 3-link chain holds a bent pose 20 s | < 0.1 rad | 0.102 (the sag, at the margin) |
| `vehicles` — truck wheels stay upright under hard driving | camber < 0.156 | **0.213** (the guard 0051 named) |
| `vehicle-mass` — a running pawn still slides a crate | > 0.5 m | **0.000 m** |
| `hang` — the hanging legs dangle, a pendulum not a solver fight | > 0.1 | **0.042, a statue** (×2 cases) |
| `corpse-pose` — a settled body keeps its arms down | armL < 0.4 | **0.74** (the sprawl 0051 saw) |
| `doll-render` — the get-up hands the body back | < 0.03 | 0.0316 |
| `struck-part` — a hit on a down body is a localized jolt | > 1.2 | 0.96 |
| `reaction-identity` — a downed hit latches its part | torso | thighL (a different settle) |
| `zombie` — the world conceals, a vehicle does not | closes < 6 m | never closes (37 m) |

Two of those are not tuning at all: a crate a pawn cannot push and legs
that do not swing are the position phase failing to converge on plain
contacts and plain joints, which is what 16 exists for. 0051's verdict
stands at 8 as it did at 4 — every behaviour tuned against 16 would need
re-tuning against solver semantics we do not control, and feel beats frame.

## What would justify a retry

Unchanged from 0051: a Rapier release with per-island iteration control, or
one whose additional iterations include the position phase, so the stiff
islands (dolls, vehicles) can keep 16 while a press of plain capsules pays
4. The A/B above is the value on the table when that day comes — a third of
a wave's tick and half its worst ticks. The bench and the nine tests are the
instruments; the probe takes ten minutes to re-run.
