# Multiplayer Horde Improvements — Revised Plan (2026-08-17)

> Supersedes `2026-08-15_multiplayer-horde-improvements.md`.
> That plan's three workstreams — interest management, joint-safe quantization,
> and chaos harness — have all shipped or been built. This plan reflects the
> actual bottleneck found by deep-reading spoint's `TickHandler.js` against our
> `hub.ts` snapshot lane.

## What's Already Done (from the original plan)

| Workstream | Status | Evidence |
|---|---|---|
| **Interest management** | ✅ Shipped (ADR 0028) | `encodeInterestPacket` in `hub.ts:425-510` — per-client distance filter with hysteresis (IN=100, OUT=115), stale-ledger correctives, always-relevant pawns |
| **Joint-safe quantization** | ✅ Shipped | `ENC_QUANT` / `ENC_EXACT` in `state.ts:272` — single-part entities get 16-bit quantized pos/rot, multi-part stays exact. Pawns ride `exactIds` (never quantized) |
| **Chaos harness** | ✅ Built (this session) | `packages/server/src/net/NetworkSimTransport.ts` — 7 presets (clean→brutal), loss/latency/jitter/reorder injection |
| **Input hardening** | ✅ Built (this session) | `packages/server/src/net/InputGuard.ts` — rate limiting + NaN/Inf sanitization + movement envelope |
| **Contact lane** | ✅ Shipped (ADR 0031) | Pawns + possessed stream at tick rate between snapshots |
| **Adaptive input timing** | ✅ Shipped (ADR 0030) | Per-client run-ahead, op-margin decay loop |

## The Actual Bottleneck

**3 clients should not make the sim struggle.** Spoint handles 30+, hyperfy handles 30+.
The problem is not interest management (that works), not bandwidth (quantization works),
and not input handling (InputGuard works). It's the **snapshot lane's per-client scaling**.

### Root Cause: O(N_entities × N_clients) encode cost

`hub.ts:350-367` — every snapshot tick:

```
for (const c of clients.values()) {
  const bytes = encodeInterestPacket(c, owned, tick)  // walks ALL owned entities
  if (bytes && bytes.length > 9) c.send(bytes)
}
```

`encodeInterestPacket` walks every awake entity (up to 200 zombies + pawns + props),
checks distance against this client's pawn, manages hysteresis sets, then calls
`encodeStatePacketFor` which serializes the filtered set to binary.

At 3 clients × 200 zombies = **600 entity-distance-checks + 3 full binary encodes per snapshot tick**.
At 20 Hz that's 12,000 entity checks/sec and 60 encodes/sec — on a single-threaded Node process
that also runs the physics step, the director, and every script.

### What Spoint Does Differently (5 patterns we don't have)

| Pattern | Spoint | Dead-mp-horde |
|---|---|---|
| **Cell-based payload sharing** | Clients in the same spatial cell share ONE encoded packet (`_spatialCache`, `computeRingRelevantIds`) | ❌ Every client gets its own full encode |
| **Entity priority budget** | `PRIORITY_ENTITY_BUDGET = 64` — cap entities per client, nearest first | ❌ No cap — all awake entities in interest radius |
| **Bandwidth budget** | `BANDWIDTH_BUDGET_BYTES_PER_TICK = 900` — trim farthest entities to fit | ❌ No byte budget |
| **Adaptive snapshot rate** | 30 Hz → 8 Hz under load, 4 Hz idle (`SNAP_RATE_*` constants) | ❌ Fixed 20 Hz (every 3rd tick at 60 Hz) |
| **Group staggering** | `snapGroups = ceil(playerCount / 50)` — not every player snapshots every tick | ❌ All clients snapshot same tick |

---

## Revised Workstreams

### Workstream A: Snapshot Group Staggering (QUICK WIN)

**Problem**: All clients get their snapshot on the same tick, creating a burst.
**Fix**: Spread clients across snapshot ticks in round-robin groups.

```
// Instead of: every 3rd tick, all clients
// Do: every 3rd tick, group N of clients (round-robin)
const snapGroups = Math.max(1, Math.ceil(clients.size / 3))
const curGroup = tick % snapGroups
for (const c of clients.values()) {
  if (c.snapGroup !== curGroup) continue  // skip this group's turn
  ...
}
```

| Aspect | Detail |
|---|---|
| **Files** | `packages/server/src/hub.ts` (snapshot lane, ~10 lines) |
| **Risk** | LOW — purely a scheduling change, no wire format change |
| **Effect** | At 3 clients: 1 encode/tick instead of 3. At 6 clients: 2 encodes/tick instead of 6. |
| **Trade-off** | Each client gets snapshots at ~20 Hz / snapGroups instead of 20 Hz. At 3 clients that's ~7 Hz — still smooth with interpolation. |
| **Test** | Existing parity + interest tests stay green (they use 1-2 clients, snapGroups=1) |

### Workstream B: Adaptive Snapshot Rate (QUICK WIN)

**Problem**: Fixed 20 Hz regardless of load. Under pressure, the sim burns time encoding snapshots it can't afford.
**Fix**: Scale the snapshot interval based on entity count + client count.

```
// Adaptive: more entities or clients → slower snapshots
const entityLoad = owned.length
const clientLoad = clients.size
const targetHz = entityLoad > 100 || clientLoad > 4 ? 10 : 20
const snapInterval = Math.max(3, Math.round(TICK_RATE / targetHz))
if (tick % snapInterval === 0) { /* snapshot */ }
```

| Aspect | Detail |
|---|---|
| **Files** | `packages/server/src/hub.ts` (snapshot lane, ~5 lines) |
| **Risk** | LOW — interpolation already handles 20 Hz → 10 Hz gracefully (playout buffer is 4-18 ticks) |
| **Effect** | Under load: 50% fewer encode passes. Idle: unchanged. |
| **Trade-off** | Remote motion is slightly less fresh under load — acceptable vs. sim struggling |

### Workstream C: Entity Priority Budget (MEDIUM)

**Problem**: No cap on entities per snapshot. A client near a horde of 200 gets all 200 encoded.
**Fix**: Cap entities per client to N nearest, decay priority for distant ones.

Spoint's approach (`getPlayerPriorityIds`):
1. Maintain a per-client priority accumulator (distance + velocity + decay)
2. Bucket into 4 priority tiers
3. Take top N (`PRIORITY_ENTITY_BUDGET = 64`)

| Aspect | Detail |
|---|---|
| **Files** | `packages/server/src/hub.ts` (in `encodeInterestPacket`, ~40 lines) |
| **Risk** | MEDIUM — must ensure the pawn's own entities and possessed entities are always included (already handled by `exactIds`) |
| **Effect** | Encodes are bounded at 64 entities/client regardless of horde size |
| **Trade-off** | Distant zombies don't snapshot to this client — but they're outside interest radius anyway, and the stale ledger already handles re-entry |

### Workstream D: Cell-Based Payload Sharing (BIG WIN)

**Problem**: Two clients standing near each other get completely separate encodes of the same data.
**Fix**: Hash clients into spatial cells; clients in the same cell share one encoded packet.

Spoint's approach (`computeRingRelevantIds` + `_spatialCache`):
1. Compute cell key from pawn position (`floor(x / cellSize), floor(z / cellSize)`)
2. Query relevant entities for the CELL (not the player) — cached per cell per tick
3. Encode once per cell; all clients in that cell get the same bytes
4. Use cell center (not player position) as the distance-tier origin → identical tier decisions

| Aspect | Detail |
|---|---|
| **Files** | `packages/server/src/hub.ts` (snapshot lane rewrite, ~80 lines) |
| **Risk** | MEDIUM — must preserve per-client hysteresis/stale ledger semantics. The shared encode is the entity SET; each client still needs its own stale-ledger corrective. |
| **Effect** | N clients in the same area = 1 encode instead of N. This is what makes spoint scale to 30+ players. |
| **Trade-off** | Cell size must be tuned — too small = no sharing, too large = everyone gets everything. Spoint uses `relevanceRadius` as cell size. |
| **Blocker** | Current `encodeInterestPacket` mixes "what's relevant" (sharable) with "what this client's stale ledger owes" (per-client). Must split: shared entity selection → per-client stale corrective → shared encode. |

### Workstream E: Bandwidth Budget Trim (LATER)

**Problem**: Even with entity budget, a single entity's payload can be large (multi-part doll with custom data).
**Fix**: Trim entities to a byte budget, farthest first. (Spoint: `trimEntitiesToBudget`, 900 B/tick)

| Aspect | Detail |
|---|---|
| **Files** | `packages/engine/src/net/state.ts` (post-encode trim, ~30 lines) |
| **Risk** | LOW — trim is a read-only post-process on the encoded array |
| **Priority** | LOW — entity budget (Workstream C) already bounds the common case |

---

## Implementation Order

```
A. Group Staggering ──┐
B. Adaptive Rate ─────┴──▶ Quick wins (1 session each, independent)
                      │
C. Entity Budget ─────┼──▶ Medium win (1 session, builds on A+B)
                      │
D. Cell Sharing ──────┴──▶ Big win (2-3 sessions, the real scaling fix)
                      │
E. Bandwidth Trim ───────▶ Polish (later, only if needed)
```

**A + B are the immediate priority.** They're 15 lines total, zero risk, and directly address the "3 clients struggling" symptom by cutting encode work 3× and 2× respectively.

**C is the next step** — it bounds the worst case so the encode cost is predictable regardless of horde size.

**D is the real fix** — it's what makes spoint scale to 30+ players. But it's a bigger refactor of `encodeInterestPacket` and should come after A+B+C are stable.

---

## What's Explicitly NOT In This Plan

- **Wireweave/Nostr P2P** — parked in `2026-08-17_wireweave-nostr-p2p-evaluation.md`
- **Nostr room discovery** — parked in `2026-08-17_nostr-room-discovery.md`
- **Region sharding** — parked in `2026-08-16_multiplayer-region-sharding.md` (spoint's `RegionRouter` maps 1:1 when ready)
- **SnapshotLOD tiers** (FULL/REDUCED/DOT) — the class exists (`snapshotLOD.ts`) but the tiered wire format needs a protocol bump; deferred until cell sharing proves the single-tier path scales
- **AckedBaseline round-trip** — the class exists and `recordSent` is called, but the client→hub ack message needs a protocol addition; deferred
- **Pawn quantization** — still deferred (13-part jointed, needs an ADR's worth of design)

---

## Acceptance Checklist

| Criterion | Verification |
|---|---|
| **3 clients, no struggle** | `?net=match` × 3 tabs, 200 horde — sim holds 60 Hz, no priority fighting |
| **6 clients, playable** | `?net=match` × 6 tabs (MAX_PLAYERS) — snapshots at ≥7 Hz/client, interpolation smooth |
| **Entity budget bounded** | Any single client's snapshot ≤ 64 entities regardless of horde size |
| **Cell sharing works** | 2 clients standing together share 1 encode (verify via log or byte-count) |
| **Parity test green** | `parity.test.ts` stays hash-identical (staggering/rate don't affect lockstep) |
| **Interest test green** | `interest.test.ts` — hysteresis, stale ledger, op-lane unfiltered all still hold |
| **No protocol bump needed** | A+B+C are scheduling/filtering changes only, no wire format change |

---

## Quick-Start

```bash
# Verify current state
npm test && npm run typecheck && npm run check

# After A+B land:
npm run dev:server
# Tab 1-3: localhost:5173/?net=match
# Feel test: 3 clients should be smooth, no sim struggle

# After C lands:
# Tab 1-3: localhost:5173/?horde=200&net=match
# Should still be smooth even with 200 zombies
```
