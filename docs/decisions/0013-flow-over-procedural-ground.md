# 0013 — Flow over procedural ground

**Status:** accepted · 2026-08-12

## Context

The horde plan ([docs/horde.md](../horde.md), phase 4) needs crowd
navigation that works in a procedurally generated world — nothing baked,
nothing hand-annotated, derivable at runtime from whatever geometry exists.
Today's symptom of not having it: a zombie walking a far mark takes the
straight line, and the straight line scrubs along the warehouse wall.

The research (horde.md part 3) surveyed the field. Runtime Recast/Detour was
rejected — a heavy voxelize→contour→triangulate per dirty tile to answer
"where can a shambling capsule walk," which a rasterized grid answers for a
tenth the cost, with cross-platform determinism only via a dedicated fork.
Emerson's flow-field tiles (SupCom 2, Game AI Pro ch. 23) fit everything:
integer wavefronts, runtime cost stamps, one field serving every walker.

## Decision

`packages/engine/src/sim/flow.ts` — three layers, all integer, all inside
the determinism domain:

- **The raster.** Sparse 1 m cells in 16×16 sectors. A cell is blocked if a
  fixed, non-sensor collider's projected corners cover it across the walker
  height band (0.35–2.0 m): a kerb does not block, a wall does, and the
  ground — whose top sits AT the band's floor — does not. Re-rastered
  lazily on the same entity-set revision the def index keys on; structural
  ops are rare and a full re-raster is immune to partial-update bugs.
- **The field.** Multi-goal BFS from the goal cells, expanded under a hard
  `FLOW_BUDGET` (6,000 cells/tick — a full ~60k-cell rebuild spreads over
  ~10 ticks), double-buffered so readers keep a complete, slightly stale
  field while the next grows, swapped atomically when the frontier drains.
  Kicked every `FLOW_PERIOD` (30 ticks) and on any re-raster.
- **The read.** `ctx.flowAt(pos)`: the 8-neighbour descent (diagonals only
  when both adjacent cardinals are open — a capsule cannot cut a masonry
  corner), or null off-field. One array lookup per asking creature per
  think. `ctx.setFlowGoals(goals)` declares what it flows toward; the
  director owns that call, being the one script that already reads every
  pawn on the one machine that runs it.

Content boundary, deliberate: a zombie follows the field only for a mark
further than `SENSE_RANGE`. The field flows toward the team's CURRENT
position, and cover only works because a creature that lost sight of you
walks to where it SAW you — far out the two directions agree and routing
wins; up close the mark's own semantics do.

The measured cost in the shipped world: nothing visible over run noise at
either 200 or 800 (the budget is the point — the work is flat by
construction). Pinned by `site/test/flow.test.ts`, whose last case is the
invariant this exists to uphold, Valve's own: *"there can never be a place
where a Survivor can stand that a zombie cannot navigate to"* — asserted as
ARRIVAL, through the real brain, around the real warehouse. That test is
the acceptance bar every generated world must pass.

## What this is not yet, on purpose

- **No portal graph.** Sectors exist as storage so Emerson's portal layer
  has something to grow from, but a world a few hundred metres across does
  not need hierarchical search — a world of kilometres will.
- **Planar.** No per-cell ground height, because today's world is flat. The
  extension is a budgeted ground probe per dirty cell, not a redesign.
- **Not on the wire, ever.** The field is derived state: every replica
  rebuilds it from the same ops. Only holder-run (hub-driven) scripts set
  goals from replica-local pawn reads, the same soundness argument the
  director already carries.

## Addendum, 2026-09-01 — the raster keys on OBSTACLES, not on entities

The raster was keyed on `entitiesRev`, which every spawn and despawn bumps,
and `raster()` ends by discarding the in-progress BFS. That was written when
"structural ops are rare"; under the Director they are the steady state of a
wave, so every arriving zombie and every retiring corpse re-rastered the whole
world (0.4 ms mean, 0.9 max in the shipped world) and restarted a build that
needs ~10 ticks to finish. Measured at wave 1 it is a spike, not a cost; at a
late wave with retire-behind churn every few ticks the budgeted build can be
restarted before it ever completes, which is a navigation problem before it is
a frame one. `SimWorld.obstacleRev` now bumps only when a fixed, non-sensor
collider appears or disappears — spawn or despawn of an entity with one, the
`freeze` op, a `ghost` on a fixed body, a snapshot import — and `flow()` keys
on that. Deterministic as before (a pure function of ops); horde motion is not
bit-identical to before because the BFS no longer restarts on a zombie spawn,
and the pawn goldens never set flow goals.
