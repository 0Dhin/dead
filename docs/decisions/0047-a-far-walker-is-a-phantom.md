# 0047 — A far walker is a phantom

**Status: ACCEPTED** (2026-08-24). Engine mechanism in
`packages/engine/src/sim/world.ts` (`setEntityPhantom`, the `phantom` cap
routing, the opt-in phantom ray sweep); policy in
`content/creatures/zombie-brain.ts` (distance hysteresis + promotion budget).
Pinned by `packages/engine/test/phantom.test.ts` and
`site/test/zombie-phantom.test.ts`.

**Measured, same sitting** (node bench, docs/horde.md for the harness):

| scene | before | after | Δ | phantoms |
|---|---|---|---|---|
| rest-800 | 12.96 ms | 5.86–6.75 ms | **−48…−55 %** | 772 / 800 |
| rest-200 | 6.26 | 4.61 | −26 % | 148 / 200 |
| crush-400 | 9.13 | 9.11 | ~0 | 0 (by design) |
| crush-240 | 5.69 | 5.64 | ~0 | 0 |
| arc-100 | 5.12 | 5.29 | +3 % (p95 8.5→9.0) | 0 at window end |
| driving-200 | 5.37 | 4.83–4.88 | −10 % | 30 |

Driving's `peakRag` moved 1 → 0 — investigated, NOT a pass-through: the
bench pawn chases the truck, so its promote ring shields the whole path and
the single knockdown was a marginal graze that trajectory drift removed.
The case the bench cannot stage — an unmanned runaway — is pinned by its
own test (below).

## The wall

After ADR 0045 (island poll) and the ray caches, the remaining cost of a far
zombie is the zombie itself: an awake dynamic capsule in Rapier — broadphase
updates every tick it walks, ground contacts against the static world, an
island of its own for the solver to visit, an `isSleeping` poll in the
authority pass. At rest-800 that is ~800 walking capsules doing physics whose
only observable output is "position moved along a straight line" — a fact the
brain already knows, because the brain chose the line.

Phase 3 of the horde plan: a far walker stops being a dynamic Rapier body.

## What a phantom is

A **phantom** keeps its `RigidBody` but the body is **fixed-type and
colliderless** — a free transform holder. Everything that reads
`rb.translation()/rotation()` (the renderer, the wire, the hash, the peer
index mirror) is untouched. What is gone: broadphase presence, islands,
contact pairs, solver work, ray visibility.

- The **brain** keeps its entire think path (wander legs, wall cache, ground
  cache, crowd separation, heading blend) verbatim — crowd separation still
  works because the peer index reads the JS `currPos` mirror, never the
  broadphase. `body.velocity()` /
  `setVelocity()` route through `rec.phantomVel` — a JS mirror, no wasm — and
  a small per-tick block integrates `pos += vel · DT` via `setTranslation`.
  Content moves the body; the engine only provides the routing. Determinism
  is free: the inputs are the same hashed state the dynamic path used.
- **Grounding** is the brain's cached ground probe (rays still see the static
  world). While grounded the phantom holds the stand height captured at
  demote; airborne it integrates the same gravity droop the strided path
  already applied. One mandatory re-probe on a bounded clock
  (`PHANTOM_GROUND_THINKS`), because nothing physical can catch a phantom
  whose cached floor was despawned — the plank test's catastrophe, which the
  vy tell alone cannot fire for a body that gravity no longer touches.
- **Doll parts** ride along: they were already asleep in place under
  hibernation (ADR 0009), so demote just strips their colliders too. Promote
  restores them dynamic **without waking** (verified: fixed→dynamic with
  `wake=false` stays asleep); the SNAP re-lay at doll wake covers them
  exactly as before.

## Demote / promote

`ctx.setPhantom(on)` — entity-level capability, holder-side scripts only.

- **Demote** (per non-fixed part): remove the collider(s), flip fixed. No
  state capture needed: collision groups and friction are re-asserted every
  tick by the owning regime (the `BodyRec.groupBits` doctrine), so promote
  restores the def baseline and lets the next derive write the truth.
- **Promote**: flip dynamic, rebuild the collider from the def (the same
  builder spawn uses — extracted, not duplicated), re-apply the def's lock
  flags and self-collide hook, clear the write-latches. **Wake iff
  `phantomVel` is nonzero** — a walking phantom carries its momentum back
  into the solver; a loitering one arrives asleep and the next
  `setVelocity` wakes it. This one rule also makes snapshot restore honest:
  nothing about wakefulness needs remembering.

The trigger is **distance with hysteresis**: demote past `PHANTOM_ON` (34 m
from the nearest pawn — `best`, which every think already computes), promote
inside `PHANTOM_OFF` (26 m), promotions spread by a shared per-tick budget in
the creature kit (`claimPhantomFlip`; `PHANTOM_URGENT` bypasses it). 26 m
keeps 6 m of margin over the doll LOD's own `sleepDist` (20 m), so the tier
chain is strictly ordered: phantom → physical capsule + sleeping doll →
woken doll.

One promote trigger is not a pawn: a **heavy mover** (the doll brace's own
`THREAT_MASS`, moving above walking pace) within `PHANTOM_HEAVY_R` promotes
past the budget. Every *driven* vehicle is already covered — the driver's
pawn rides in it and drags the distance ring along — so this is the unmanned
runaway, which must not plow through bodies the broadphase cannot show it.
The heavy index answers it in JS; a parked truck beside a resting field
promotes nothing, because stillness fails the speed gate.

**Why distance, when hibernation already exists as a signal:** the
`setEnabled` probe (PLAN §4, killed 2026-08-16) tried "not physically
present" keyed on hibernation and lost crush-400 by 33 % — a crush CHURNS
hibernation, and the broadphase remove/re-insert transition is the real
cost. Phantom pays the same transition cost per flip; it survives because a
crush is by definition *near* a pawn, inside `PHANTOM_OFF`, where zombies
never phantom at all. Transitions happen only when a pawn crosses the field,
wide-banded and budgeted. Driving (the fastest field-crosser) is the bench's
regression gate.

One behaviour the dynamic path got for free needed a line: a rester is
stopped by FRICTION, and the mirror has none — velocity residue under the
still threshold would walk a resting phantom forever (found by the wander
test's loiter assertion, at 0.07 m/s). The brain zeroes the mirror when
resting; that is the whole friction model a phantom needs.

## The wire, the hash, the rays

- **Wire:** the awake gate cannot read `rb.isSleeping()` — a fixed body
  reports awake forever (probed) — so a phantom part counts awake while its
  `still` counter is inside `STREAM_STILL_HOLD`. Packet velocity is
  `phantomVel`, so replicas (whose bodies stay dynamic in 3a) integrate
  smoothly between snapshots.
- **Hash:** one byte per body (`phantom` flag). `phantomVel` is a pure cache
  of already-hashed script state and is not hashed.
- **Still pass:** the sleep-hint fast path takes a phantom clause —
  `rec.phantom` short-circuits the wasm `isSleeping` verify — which makes a
  resting phantom part cost **zero** boundary crossings per tick, better
  than the sleeping dynamic part it replaced (one).
- **Rays:** colliderless means hitscan misses, and rifles reach 160 m. The
  fix is an opt-in JS sweep: `raycast(..., { phantoms: true })` tests the
  ray against every phantom part's primitive (capsule exact, others by
  bounding sphere) off the `currPos/currRot` mirror — zero wasm, ordered by
  (distance, bodyId) for determinism. The weapons kit opts its aim and fire
  rays in; probes (ground, walls, sight) stay out by design — a phantom is
  30 m+ from every pawn, so it cannot stand between a zombie and its target,
  under a wheel, or under a near zombie's feet.
- **A hit promotes**: `onHit` flips the zombie physical inline (bypassing
  the budget) before it applies the hit — the engine's hit op carries no
  impulse of its own, the handler does, so promoting first means the shove
  lands on a dynamic body and nothing is lost.

## What Phase 3a does NOT cover

- **Replicas still hold dynamic bodies.** Brains run on the holder, so only
  the holder (solo, or the hub — where the cost lives) phantoms. Extending
  phantom-ness over the wire (a per-entity bit + collider drop on replicas)
  is Phase 3b and needs a protocol bump.
- **Explosions and other `nearby()`-based effects skip phantoms** — the
  broadphase cannot see them. Promote-on-blast is content's to add when a
  far-field explosion exists.
- **`?…` flag: none.** Phantom changes sim trajectories, so it is always-on;
  a per-client toggle would desync the one world it was allowed in.
