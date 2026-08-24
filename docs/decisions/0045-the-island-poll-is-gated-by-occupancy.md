# 0045 — The island poll asks the JS side first

**Status:** accepted, 2026-08-24. Branch `dhin`.
`packages/engine/src/sim/world.ts` (`authorityPass`, `ISLAND_DIRECT_MAX` /
`ISLAND_CELL` / `ISLAND_SLOP`), pinned by
`packages/engine/test/authority-island.test.ts`, measured by the horde bench.

## Context

Player report: lag with lots of zombies close by — the crush. The 2026-08-12
profile blamed proximity ball queries (40 %) and phase 1 fixed them with the
peer grid. A fresh profile of crush-400 (2026-08-24) found the ball queries
gone and a NEW top JS bucket in their place:

| bucket (inclusive) | % |
|---|---|
| Rapier `stepWithEvents` | 40.9 |
| **`authorityPass` → `contactPairsWith`** | **28.2 / 25.9** |
| zombie brains (mostly rays) | 23.2 |

`authorityPass` is the Fiedler island rule: *a body I hold touching a neutral
dynamic entity takes it*. It answered "am I touching anything neutral?" by
asking Rapier for the contact pairs of **every held awake body, every tick**.
A crush claims itself within its first seconds — the pile touches the pawn and
the take spreads hop by hop — after which four hundred wasm queries per tick
exist to prove that nothing takeable remains. Scripts never depended on any of
it: neutral scripts run on every replica by design, so the pass is pure
authority bookkeeping, and in a settled world it is bookkeeping about nothing.

## Decision

**Answer the occupancy question in JS, and pay the wasm query only where it
can succeed.** Each tick, `authorityPass` takes a census (who is mine, who is
neutral — one `effectiveHolder` walk it was already implicitly doing), then
picks one of two modes:

- **Direct** — exactly the old pass: poll every held awake body. Chosen when
  the held set is small (rest: a pawn, maybe a truck), where the poll is a
  handful of queries and any gating machinery would cost more than it saves.
- **Grid** — hash every non-fixed NEUTRAL part into coarse cells (a `Set` of
  packed cell keys: occupancy only, no identities, no allocation), then let
  each held body skip its contact query unless its neighbourhood is occupied.
  The sweep radius widens with the largest neutral part on the field
  (`neutralMaxHoriz`), so a blueprint slab cannot hide outside a fixed window.
  Inside the body loop the JS occupancy check runs BEFORE the wasm
  `isSleeping` getter — at crush scale the getters alone were ~6,000 wasm
  crossings a tick — and an empty grid skips held part-walks entirely.

**Both sides of the cost gate the mode**, and the first version getting this
wrong is the useful lesson: it gated on held size alone, and the shipped world
at rest holds just over the threshold (pawn + gear + truck) while its neutral
far field is ~11,000 parts — the grid was eleven thousand inserts a tick to
gate two queries, measured as **+41 % on rest-800**. The costs scale with
different populations (direct: ~11 µs per held awake body, measured; grid:
~0.1 µs per neutral part), so the rule is
`heldParts > ISLAND_DIRECT_MAX && neutralParts < heldParts` — coarse on
purpose, because with a ~100× per-item gap either mode is safely cheap
anywhere near the boundary.

## What the gate must never change

The take set. The grid is conservative by construction:

- Occupancy includes **sleeping** neutral bodies — a held body pushing a
  resting crate polls and takes on the same tick as before.
- A false cell-positive costs one query; there are no false negatives, because
  contact requires overlap and the sweep reach exceeds the largest
  held-extent + neutral-extent + slop on the field.
- The pass takes the same entities in the same iteration order; only wasm
  calls whose callbacks would provably find nothing are skipped.

`authority-island.test.ts` pins it from both modes — the grid-mode cases
force-cross the threshold with ballast, because the failure this design risks
is silent: a sweep off by one and a crush claims nothing while every
small-world test stays green. Cell-boundary and negative-quadrant cases cover
the two classic key bugs, and a double-run hash pins that the gate is a pure
function of replicated state (D-rules: no clock, no rng, no replica-local
input — the census reads the same entity map every replica holds).

## Measured (same sitting, headless; browser ≈ 0.6×)

| scene | before | after | Δ |
|---|---|---|---|
| crush-400 | 16.60 | 11.72 | **−29 %** |
| crush-120 | 5.17 | 4.12 | −20 % (cross-sitting) |

The post-fix profile shows `authorityPass` gone from the top buckets entirely;
what remains of the crush is Rapier's step (~56 %) and the zombie brains'
rays (~33 %), which are the next walls and different work. Rest/dynamic/
driving are pinned by the same-sitting A/B recorded in STATUS — the +41 %
rest regression existed for one commit's working tree and never shipped.

## Consequences

- This is a sim-behaviour-preserving optimization, but it lives in the
  determinism domain, so the CONTENT stamp moves and solo replays recorded
  before it are refused at the door (N4/N5) — by design, not damage.
- `ISLAND_DIRECT_MAX = 32` is a cost heuristic, not a correctness line; both
  modes are correct at any value. It is a named constant so the day a scene
  sits badly on the boundary, the fix is a number with a comment rather than
  archaeology.
- The census arrays are reused scratch (`islandHeld`/`islandNeutral`) — the
  hot-loop allocation rule (docs/performance.md) applies to the sim tick as
  much as to `pose()`.
