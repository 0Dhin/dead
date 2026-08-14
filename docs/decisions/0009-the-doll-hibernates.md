# 0009 — The doll hibernates: an audience-aware LOD for the standing doll

**Status:** accepted · 2026-08-12

## Context

The zombies branch made the standing doll a *population*: thirty walking
NPCs, each carrying the pawn's full 13-part, 12-joint motored ragdoll.
Measured headless (node, 60 Hz ticks): a walking zombie costs **~0.23
ms/tick**, linear in count — 60 of them alone spend 12.7 ms of the 16.7 ms
frame budget, and the target is 200–500. A capsule-only walker with the
identical brain (raycasts, crowd separation, velocity writes) costs
**0.014 ms/tick**: the doll — motor writes waking the island, the solver
integrating 13 bodies and 12 motored joints — is **~94 %** of the price,
paid every tick for bodies nobody is near enough to see flinch.

The doll already had one economy: parked dormancy (settle out, go silent,
let the island sleep), which `ac76d5b` restricted to *still* bodies after
the walking-zombie doll departed its capsule. A walking NPC therefore had
no cheap mode at all — dormancy requires stillness, and a zombie is never
still.

## Decision

**Split the decision from the mechanics.** Content knows who is watching;
the doll knows what it is doing. So:

- `DollState.hibernate` is a **request**, written by the entity's script.
  The zombie raises it when no pawn is inside `DOLL_SLEEP_DIST` (20 m,
  waking again at 16 m — hysteresis so a pacing pawn doesn't strobe it),
  it has no swipe in flight and no last-seen trail worth walking with a
  live body. The radius comfortably exceeds `SENSE_RANGE` 12: the doll is
  always awake — arms out — before a zombie can ever see anyone.
- `DollState.hibernating` is the **grant**, owned by `driveDoll`. It is
  honored only while nothing doll-worthy is happening: mode 0, no
  stagger, no clutch, no brace, **tone fully recovered** (a mid-flinch
  doll finishes flinching first). On entry the parts are parked asleep in
  place — velocities zeroed so a later wake resumes from rest (the exact
  failure dormancy-requires-stillness closed, killed at the source) — and
  the tone word publishes all-1, so the rig owns the drawn pose outright
  and the parked, ghosted parts never render. While granted, driveDoll is
  five field reads and a return.
- **Exits are the guard re-evaluating**, not an event: a pawn walks in
  (request lapses), a hit dips tone (`dollImpact`), a stagger or crash
  lands — any of these breaks the condition, the parts are explicitly
  woken (an island does not wake through its joints), and the normal
  path's `SNAP_DIST` pin re-lays the doll at wherever the capsule walked
  to. `dollCrash` wakes the parts itself: `relayIfStale` only touches a
  *drifted* doll, and a crash caught within `STALE_DIST` of a
  freshly-parked one would otherwise tumble sleeping bodies.
- One new ctx capability, the inverse of `wake`: **`BodyCap.sleep()`** —
  a cost decision, not an interaction, so it never takes authority.
- Two companion strides ride the same signal: the zombie's **far brain**
  runs its full think every 3rd tick while hibernating (staggered by id;
  the capsule holds course on its own momentum between thinks), and the
  render rig re-poses far bipeds (> 25 m from the camera) every 4th frame
  — `RigRenderer.frame` grew an optional `lodCenter`; omitting it (the
  golden tests do) keeps every rig full-rate, byte-for-byte.

Measured after (same bench): 30 zombies **0.52 ms/tick** (was 6.6), 240
→ **4.6 ms** (was 54), 480 → **12.6 ms** (was 115). The ceiling moved
from ~70 to ~600.

## Consequences

- Pawns never hibernate (`hibernate` defaults false; a possessed or
  seated body is refused by the guard), so every pre-existing behavior —
  and the goldens — is byte-identical.
- The arms-out reach is *physical*, so a hibernated zombie's drawn arms
  are the rig's plain gait swing. Past 16–20 m at prim scale this is
  near-invisible; the trial verdict on the reach is unaffected.
- A hit landing **mid-hibernate** wakes the doll through the tone dip,
  but the wake-tick SNAP re-lay eats the flinch impulse: a sniped far
  zombie shows the tone-blend dip, not the physical whip. Judged
  acceptable — the read matters up close, where dolls are always awake.
  (The `seen` mark a hit plants also drops the request, so the follow-up
  hits play fully.)
- Match mode is *hub-side* better only: snapshots still carry all 14
  parts of every awake entity (~740 B/zombie at exact-f32, protocol v7),
  and replicas still re-seat streamed parts. Interest management /
  sleeping-part masking is the netcode's own ADR when multiplayer hordes
  matter.
- `world.step` cost at 480 hibernating zombies is ~12.6 ms/tick headless
  — the next ceiling is the brain stride + Rapier's per-body bookkeeping,
  not the doll.
