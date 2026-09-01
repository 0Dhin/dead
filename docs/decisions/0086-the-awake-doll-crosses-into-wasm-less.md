# 0086 — The awake doll crosses into wasm less, and the engine stops asking sleepers if they are asleep

**Status:** accepted, 2026-09-01 (branch `dhin`). Every change here is
behaviour-preserving: the goldens are byte-identical, `npm test` unchanged
at 1,632.

**Where:** `packages/engine/src/sim/world.ts` (the post-step active set,
the motor cap, the contact-hook bit, the wield-pair memo),
`packages/body/src/muscle.ts` + `doll.ts` (the parked arm writes),
`content/creatures/zombie-brain.ts` (the reads below the stride gate, the
reach taking the arms).

## What the profile said

A same-sitting V8 profile of the headless bench (2026-09-01): Rapier's
`stepWithEvents` is 64 % of a crush-240 tick, 70 % of approach-100, 41 % of
rest-800. Of the JS third, an audit of the motor path counted the crossings
an awake upright doll makes into wasm per tick — about 130 — and found
roughly half of them re-deriving facts that do not change or re-doing work
already done that tick:

- `trackRotation` asked wasm for the joint's TYPE before checking its own
  identical-write latch, every joint, every tick.
- Every motor write that changed woke both joint bodies: two handle fetches
  and two `wakeUp()` per joint, 12 joints over 13 bodies — the second wake on
  a body resets a timer that is already zero.
- `ctx.motor()` allocated a fresh three-method cap and a `wake` closure per
  call, 12–16 per doll per tick, where `ctx.part()` was already memoized.
- The zombie's reach overlay rewrote all four arm joints after `driveDoll`
  had just written them from the drive pose: four dead writes per awake
  zombie per tick.
- The post-step still pass verified every sleep-hinted non-phantom body with
  an `isSleeping()` crossing — ~2,500 per tick in a 240 crush, whose hidden
  ranks sleep but are not phantom — and the kill-floor loop asked
  `isSleeping()` again for every awake body just before it.
- The zombie brain read the capsule's position and velocity above its stride
  gate; a hibernating body on a skip tick used neither.
- The warehouse is `selfCollide: false` for its door stack, and the hook bit
  that routes same-entity pairs through JS was set on its FIXED walls too, so
  every zombie, pawn and prop touching a wall crossed into JS to hear the
  default.
- `wieldPairs()` was rebuilt from two full entity walks and three allocations
  once per tick by the derive-pin pass and again per frame by the rig, the
  models pass and the aim probe.

## The decisions

1. **NOT the active set — built, measured, reverted the same sitting.**
   The plan was `World.forEachActiveRigidBody` once per step into a
   `BodyRec.activeEpoch`, so the still pass, the kill floor and
   `allPartsSleeping` could compare a field. It is exact — probed over
   509,894 dynamic-body checks, the active set and `!isSleeping()` never
   disagreed — and it is slower: interleaved 3× A/B, rest-800
   5.85–6.01 → 5.98–6.37 ms (**+4–7 %**), crush-240 flat. One wasm→JS
   callback per AWAKE body costs more than one JS→wasm boolean per SLEEPING
   body: `isSleeping()` returns no wrapper object, and the crossings that
   cost are the ones that do (`translation()`'s `__wrap`/`__destroy_into_raw`
   are the ones the profile shows). Same lesson as ADR 0045's contact-pair
   poll: a callback out of wasm is the expensive direction. The
   `isSleeping()` verifies stay.
2. **Wake a body once per tick** (`BodyRec.wokeTick`): the motor wake and
   `cap.wake` stamp it; `cap.sleep` clears it so wake → sleep → wake still
   lands. The stamp is only ever set by an actual `wakeUp()`, never inferred
   from a cap write whose wake is conditional in Rapier.
3. **Cache what a joint is** (`jointInfo`: spherical or not, its two body
   records) keyed by the joint object like the latch, so importState's fresh
   joints get fresh entries; memoize `ctx.motor()` per joint name like
   `ctx.part()`, looking the joint up live on each call.
4. **Park the pose's arm writes for a caller that will write the arms**
   (`MuscleOpts.arms` → `ArmSlot`, `flushArms`). `driveDoll` parks only when
   none of its own arm overlays fires this tick — the same predicates the
   reach gate excludes, evaluated once — and the brain either takes all four
   or flushes them on every path out of the tick. Values are copied at park
   time so a tone edited afterwards cannot leak into the flush.
5. **The contact-hook bit goes on non-fixed parts only.** Two fixed bodies
   never pair, so every pair a fixed part is in involves a non-fixed part —
   which carries the bit if it belongs to a `selfCollide:false` entity.
   The hook fires for exactly the same pairs and returns what Rapier's
   default would have been.
6. **`wieldPairsForTick()`** memoizes the map per (tick, entity revision)
   for the derive-pin pass and the render systems; the replica's
   `applyEntityState` keeps the live builder because a packet lands between
   ticks.
7. The brain reads position and velocity below the stride gate.

## Measured

Interleaved 3× A/B, same sitting, headless (`git stash` the baseline, run,
pop, run — three times; node, the browser runs ~0.6× of these), after the
active-set revert above:

| scene | baseline, 3 runs | this ADR, 3 runs |
|---|---|---|
| crush-240 | 5.42 · 5.44 · 5.48 ms | 5.51 · 5.41 · 5.37 |
| approach-100 | 6.15 · 6.20 · 6.17 | 6.23 · 6.27 · 6.19 |
| rest-800 | 5.54 · 6.00 · 5.97 | 5.94 · 5.73 · 5.58 |

**Neutral, inside run-to-run drift, and that is the honest finding.** The
audit counted crossings correctly; a boolean crossing costs tens of
nanoseconds, and the few thousand removed per tick are a few hundred
microseconds against a tick whose majority is the solver. Kept because
every change is exact, because two of them remove work the flat bench
scenes cannot show (the contact hook no longer fires for every body
touching the warehouse; `ctx.motor()` no longer allocates ~15 objects per
awake doll per tick, which is GC pressure the browser pays and node's
bench does not), and because a claim of a tick win here would be false.
The lever the profile actually points at is the solver iteration count
([0087](0087-eight-solver-iterations.md)).

## What it does not touch

Rapier's step, the goldens (byte-identical), the CONTENT stamp's
semantics (it moves, as any sim-domain edit does), the hub's wire encoders
(they still ask `isSleeping()` per part — the same flag would serve them
when multiplayer is un-parked).
