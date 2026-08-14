# 0010 — Creature LOD is DISTANCE, not capability

**Status:** accepted · 2026-08-12

## Context

With 200 zombies walking the map, the obvious next question was asked out
loud: *a zombie never sits in a seat, never holds a gun, never wears gear —
can we switch those abilities off per creature, both for speed and so a new
creature can declare what it does not need?*

It is the right instinct and it deserved a measurement rather than an
opinion, because the answer decides whether `EntityDef` grows a capability
vocabulary that every future creature has to learn.

## What the profile actually said

Measured headless, 500 zombies (501 entities), the passes that exist to serve
capabilities a creature does not have:

| pass | cost at 500 creatures |
|---|---|
| the rig's whole all-entity bookkeeping (gear scan, `wieldPairs`, held/wielded resolution) | **0.08 ms/frame** |
| `applyDerivedPlacements` (riders, worn gear, wielded weapons) | 0.014 ms/tick |
| `wieldPairs` (sim side) | 0.011 ms/tick |
| `deriveRemoteState` | 0.002 ms/tick |

Every one of those already gates on DEF SHAPE — `if (!ent.def.ridesOwnerSeat)
continue`, `views[def]?.lamps`, `?.slots`, `?.audio`. An entity that declares
no seats, no `wieldable`, no `slots` is *already* skipped, in one branch, and
the total bill for asking is under a tenth of a millisecond at 500 creatures.

Meanwhile the real costs sit where no capability flag could reach them:

| | at 500 creatures |
|---|---|
| **raycasts from the rig** (ground probe + foot-plant IK) | ~1.4 M calls, ~2.4 µs each — the largest single line in the frame |
| pose work (FK, overlays, blend, write-out) | ~5.7 ms/frame under the LOD |
| `ownerSeatOf`'s full-entity scan, once per doll per tick | 0.40 ms/tick — **10 % of the sim tick**, and quadratic |

## Decision

**No capability opt-out vocabulary.** Declaring by SHAPE is the opt-out, it
already works, and it already costs nothing measurable. Adding
`omits: ['seat','wield']`-style flags would be a second, manual source of
truth for something the def already states — with the failure mode that a
flag and a def disagree and the entity silently loses a feature.

Instead, the two things the profile named:

1. **The seat lookup became an index.** `ownerSeatRecOf` scanned every entity;
   seats are keyed by CLIENT and clients are few, so `SimWorld` keeps a
   `Map<client, {ent, seat}>` rebuilt once per tick (after the ops that can
   change it, and on snapshot import — restore paths mirror init paths).
   0.40 ms → 0.017 ms at 200, and flat instead of quadratic.

2. **Detail became a function of DISTANCE.** `RigInst.far` marks a body
   outside the LOD's near band, and `pose()` reads it to drop exactly the
   passes whose cost is raycasts: the ground probe is reused for
   `GROUND_RECHECK` poses, and foot-plant IK is off. Feet then ride the gait
   the way an airborne body's do, and `ikBlend` eases them back when the body
   walks close again. Measured 10.1 → 8.0 ms/frame at 500.

The distinction that matters: **what a creature can never do is a def-shape
question and already free; what a creature does not need RIGHT NOW is a
distance question, and that is where the wins are.** A zombie two metres away
wants foot IK as much as the player does.

## Consequences

- New creatures need no capability declarations to be fast. They get the
  still-body skip, the seat index and the rig's distance LOD with no opt-in at
  all, and the doll hibernate (ADR 0009) with three lines from
  `content/creatures/kit.ts`.
- Foot IK and precise ground truth are silently unavailable beyond 25 m. If a
  future creature needs foot planting at distance (a giant, a boss framed from
  far away), the band is one constant, and the honest fix would be a
  per-body distance scale rather than a capability flag.
- The `custom` rig pose driver still bypasses the distance LOD entirely
  (`rig.ts` frame loop). No content uses it today; the first non-humanoid
  creature that does will want the same banding, and it is a one-line branch.
- This ADR is the record for "we considered capability flags and measured our
  way out of them". Re-open it with a profile, not an intuition.
