# Multiplayer Horde Improvements — Research + Action Plan

**Context**: `dead` game kit (WebGPU + deterministic Rapier + active ragdoll + authoritative multiplayer). Horde Phases 0–5 landed; Phase 6 (multiplayer hordes) is deliberately deferred. PLAN.md §1 lists: interest management, joint-safe quantization for the pawn, real-internet play. horde.md Part 4 Phase 6 specifies the same two workstreams.

**Gate**: The live pre-flight sweep (horde.md Part 6) is owed — Director played, loiter look, waves around warehouse, boost drive-through, **two-player localhost match** — before multiplayer work begins. This plan assumes the sweep passes.

---

## 1 — Interest Management (Per-Client Awake Filter)

### Current State
- `hub.ts:271-275` — on every 3rd tick (`STATE_SEND_INTERVAL_TICKS`), `encodeStatePacket(0, tick, world)` fans **one binary snapshot to ALL clients**.
- `engine/src/net/state.ts:144-158` — `collectOwnedStates()` returns the entire awake world; no per-client filtering.
- hibernating zombies already stream at 65 B (STREAM_STILL_HOLD), but **every client gets every awake entity**.

### Target Design
Per horde.md: "Phase 2's active set IS the natural interest set — one design, two consumers." The Director's active set (pawn-centered band + marked waves) is exactly what a client needs to see.

**Mechanism**: `collectOwnedStates()` gains an optional `interestCenter: V3` + `interestRadius: number` (or reuses the Director's active-set logic). Per-client snapshot encodes only entities inside that volume.

### Implementation Steps

| Step | Location | Work |
|------|----------|------|
| 1.1 | `engine/src/sim/world.ts` | Add `collectOwnedStates(filter?: { center: V3; radius: number })` — spatial query over `ctx.peers` grid (already O(1) per query). Return subset. |
| 1.2 | `engine/src/net/state.ts` | Update `encodeStatePacket` to accept filter; thread through to `collectOwnedStates`. |
| 1.3 | `packages/server/src/hub.ts` | In `driver.onPostStep` snapshot broadcast: compute each client's pawn position → per-client filter → per-client `encodeStatePacket` → send individually. |
| 1.4 | `engine/src/net/state.ts` | Add wire protocol version bump (PROTOCOL_VERSION) — interest management is a wire format change. |
| 1.5 | `packages/server/test/hub.test.ts` | Add test: two clients at distant positions receive disjoint entity sets; entities at boundary appear for both. |
| 1.6 | `site/test/*.test.ts` | Add `interest-management.test.ts` — multi-client vitest with loopback transport verifying filter correctness. |

### Estimates
- **Code**: ~150 lines across 3 files (engine + hub + test).
- **Risk**: LOW — spatial hash (`ctx.peers`) already exists; filtering is a read-only query. No determinism surface (filter runs hub-side only).
- **Gate**: Requires `PROTOCOL_VERSION` bump; hello door already enforces it.

### Acceptance
- 2 clients at opposite sides of world: each receives ~1/10th the entities.
- Wire bytes/client drops from `awake_count × ~200 B` to `local_awake × ~200 B`.
- Lockstep parity test (`server/test/parity.test.ts`) stays green.

---

## 2 — Joint-Safe Quantization (Single-Part Common Case)

### Current State
- Protocol v6 tried 16-bit quantization on **all parts** → blew up on jointed assemblies (13-part doll re-seated into constraint violation, motors pumped energy → exponential error).
- Protocol v7 (current) retreated to **exact f32** for all parts — safe but 741 B per hibernating zombie, 65 B with STREAM_STILL_HOLD.
- horde.md: "the horde's dominant case is now ONE unjointed capsule at 65 B — quantizing single-part entities is joint-safe by construction, ~2.4× on the common case."

### Target Design
Split the codec by **entity archetype**:
- **Single-part (capsule-only)**: quantized position/rotation (16-bit or 21-bit), quantized linear velocity.
- **Multi-part (doll, vehicle, pawn)**: exact f32 (current behavior).

The hub knows the archetype from `EntityDef.parts.length === 1 && !hasJoints`.

### Implementation Steps

| Step | Location | Work |
|------|----------|------|
| 2.1 | `engine/src/net/state.ts` | Add `isSinglePart(entityDef)` helper. Split `PART_FIELDS` into `SINGLE_PART_FIELDS` (quantized) + `MULTI_PART_FIELDS` (exact). |
| 2.2 | `engine/src/net/state.ts` | Quantization scheme: position = 21-bit fixed-point (world bounds ±1024 m → 1 mm resolution), rotation = 16-bit smallest-three (same as v6), linvel = 16-bit. Angvel = 0 for single-part (capsules don't spin meaningfully). |
| 2.3 | `engine/src/net/state.ts` | Encode: per-entity header byte `partCodec: 0=exact | 1=quantized` → decoder branches. Protocol version bump. |
| 2.4 | `packages/server/src/hub.ts` | No change needed — `collectOwnedStates` already returns entity def name; hub passes def to encoder. |
| 2.5 | `engine/test/quantization.test.ts` | New test: single-part entity round-trips with error < 2 mm pos / 0.001 rad rot / 0.01 m/s vel. Multi-part unchanged (exact). |
| 2.6 | `engine/test/predict-online.test.ts` | Extend: verify prediction reconciliation with quantized single-part entities — error stays inside noise floor. |
| 2.7 | `packages/server/test/hub.test.ts` | Add mixed-entity snapshot test (pawn + zombie + crate + vehicle). |

### Quantization Math (proven in v6 post-mortem)
```ts
// Position: ±1024 m, 1 mm resolution → 21 bits per axis
const POS_MAX = 1024
const POS_SCALE = (1 << 21) / (2 * POS_MAX)  // ~1,024,000
encPos = (v: number) => Math.round((v + POS_MAX) * POS_SCALE)
decPos = (i: number) => i / POS_SCALE - POS_MAX

// Rotation: smallest-three 16-bit (v6 codec, verified exact for single-part)
encRot = (q: Q4) => { /* smallest-three packing */ }
decRot = (u16: number) => { /* unpack */ }

// Linvel: ±32 m/s, 0.001 m/s → 16-bit
```

### Estimates
- **Code**: ~200 lines in `state.ts` (codec split + quantization math).
- **Risk**: MEDIUM — must not regress multi-part exact path. Goldens (`predict-online` all-parts observer) are the guard.
- **Wire savings**: Single-part (zombies, crates, props) drop from 65 B → ~27 B (~2.4×). At 200 awake zombies: 13 KB → 5.4 KB per snapshot.

### Acceptance
- `quantization.test.ts`: single-part round-trip error bounds met.
- `predict-online.test.ts`: parity test green (client/server hash identical).
- Bandwidth measurement: `?horde=200` + `?net=match` shows ~2.4× reduction on zombie-heavy snapshots.

---

## 3 — Real-Internet Play (Latency/Jitter/Loss Validation)

### Current State
- Everything verified on **localhost only** (loopback transport, zero RTT).
- `JitterBuffer` (state.ts:194-240) has adaptive playout (4–18 ticks, 66–300 ms) but never tested against real jitter.
- Input lane: "latest-wins per client" — hub applies freshest frame at its next tick. Under real latency, input edge lands hub-side a few ticks later than prediction (netcode.md: "small transient delta at every input change").
- No packet loss simulation, no RTT variance, no bandwidth throttling.

### Target Design
Build a **network chaos harness** that wraps the loopback transport and injects:
- Configurable RTT (constant + jitter)
- Packet loss (independent per direction)
- Reordering
- Bandwidth cap (bytes/tick)

Run the existing test suite + multiplayer horde scenarios through it.

### Implementation Steps

| Step | Location | Work |
|------|----------|------|
| 3.1 | `packages/server/test/chaos-transport.ts` | New file: `ChaosTransport` wrapping any `HubConnection` — injects latency/jitter/loss/reorder. Config via env: `CHAOS_RTT_MS`, `CHAOS_JITTER_MS`, `CHAOS_LOSS_PCT`, `CHAOS_REORDER_PCT`, `CHAOS_BPS`. |
| 3.2 | `packages/server/test/hub-chaos.test.ts` | New test suite: run `join.test.ts` + `wisp-online.test.ts` + `parity.test.ts` scenarios under chaos (100 ms RTT ± 30 ms, 2% loss). Assert: no desync (parity holds), join succeeds, reconnection works. |
| 3.3 | `site/test/horde-chaos.test.ts` | Multi-client horde scenario: 2 players, 200 zombies, chaos transport. Measure: snapshot receive rate, prediction error magnitude, rubber-band frequency. |
| 3.4 | `docs/netcode.md` | Document the known wart: "hub applies latest-wins; under real latency input edge lands a few ticks late." Track as future work (client runs ahead, hub buffers by stamped tick). |
| 3.5 | CI (optional) | Add a nightly chaos run if GitHub Actions supports it; else document manual `npm run test:chaos`. |

### Chaos Transport Sketch
```ts
// packages/server/test/chaos-transport.ts
export class ChaosTransport {
  constructor(private inner: HubConnection, private config: ChaosConfig) {}
  message(data: string | Uint8Array | ArrayBuffer) {
    // Schedule delivery with RTT + jitter, maybe drop, maybe reorder
  }
  closed() { this.inner.closed() }
}
```

### Estimates
- **Code**: ~150 lines (transport + test wiring).
- **Risk**: LOW — test-only infrastructure. Does not touch production code paths.
- **Time**: 1 session to build harness; 1 session to run scenarios and document findings.

### Acceptance
- Parity test passes under 100 ms RTT + 2% loss.
- Horde scenario: 2 players survive a BuildUp wave under chaos — no desync, prediction error < noise floor.
- Documented baseline: "at 100 ms RTT, input delta is N ticks; at 200 ms, M ticks."

---

## 4 — Dependencies & Ordering

```
Live pre-flight sweep (OWED) ──▶
    │
    ├─▶ 1. Interest Management (engine + hub) ──▶ hub.test.ts + interest-management.test.ts
    │
    ├─▶ 2. Joint-Safe Quantization (engine/net/state.ts) ──▶ quantization.test.ts + predict-online.test.ts
    │
    └─▶ 3. Chaos Harness (test-only) ──▶ hub-chaos.test.ts + horde-chaos.test.ts
```

**All three can proceed in parallel** once the live sweep is green. They touch disjoint files:
- #1: `engine/src/sim/world.ts`, `engine/src/net/state.ts`, `packages/server/src/hub.ts`
- #2: `engine/src/net/state.ts` (different section)
- #3: Test files only

---

## 5 — Acceptance Checklist (Definition of Done)

| Criterion | Verification |
|-----------|--------------|
| **Live pre-flight green** | `?horde=N` sweep at 200/800, Director played, loiter looks right, waves route around warehouse, boost drive-through works, 2-player localhost match stable |
| **Interest management** | Two distant clients receive disjoint entity sets; wire bytes/client ≈ local awake × 200 B; parity test green |
| **Quantization** | Single-part round-trip error < 2 mm / 0.001 rad / 0.01 m/s; multi-part exact; predict-online parity green; bandwidth ~2.4× better on zombie snapshots |
| **Chaos harness** | Parity test passes at 100 ms RTT + 2% loss; 2-player horde scenario survives BuildUp under chaos; findings documented in STATUS.md |
| **Protocol version** | `PROTOCOL_VERSION` bumped; hello door refuses stale clients; no silent desync |
| **STATUS.md updated** | Replace (don't append) with measured numbers; findings graduate from this plan |

---

## 6 — What's Explicitly NOT In This Plan

- **Accounts / matchmaking / cloud saves / portal** — documented out of scope in platform.md and PLAN.md.
- **Pawn quantization** — the pawn is 13-part jointed; joint-safe scheme is "an ADR's worth of design" (netcode.md, state.ts:98-99). Deferred.
- **ORCA / GPU steering / continuum crowds** — conflicts with determinism (horde.md Part 3 verdict).
- **Render-only far horde (GPU)** — horde-procgen.md #4, gated on live sweep saying GPU is the wall.

---

## 7 — Quick-Start Commands

```bash
# Live pre-flight (manual, eyes-on)
npm run dev:server
# Tab 1: http://localhost:5173/?horde=200&net=solo
# Tab 2: http://localhost:5173/?horde=200&net=match
# Tab 3: http://localhost:5173/?net=match  (second player)

# After pre-flight passes:
# 1. Interest management
npm test -- --filter=hub.test.ts
npm test -- --filter=interest-management.test.ts

# 2. Quantization
npm test -- --filter=quantization.test.ts
npm test -- --filter=predict-online.test.ts

# 3. Chaos
CHAOS_RTT_MS=100 CHAOS_JITTER_MS=30 CHAOS_LOSS_PCT=2 npm test -- --filter=hub-chaos.test.ts
CHAOS_RTT_MS=100 CHAOS_JITTER_MS=30 CHAOS_LOSS_PCT=2 npm test -- --filter=horde-chaos.test.ts

# Full green gate
npm run green
```

---

## 8 — Files to Touch (Summary)

| File | Change Type |
|------|-------------|
| `engine/src/sim/world.ts` | Add filtered `collectOwnedStates` |
| `engine/src/net/state.ts` | Filter threading + quantization codec split + PROTOCOL_VERSION bump |
| `packages/server/src/hub.ts` | Per-client snapshot encode + send |
| `packages/server/test/chaos-transport.ts` | **NEW** — chaos transport wrapper |
| `packages/server/test/hub-chaos.test.ts` | **NEW** — chaos test suite |
| `packages/server/test/hub.test.ts` | Add interest management + quantization tests |
| `site/test/interest-management.test.ts` | **NEW** — multi-client filter verification |
| `site/test/horde-chaos.test.ts` | **NEW** — horde under chaos |
| `engine/test/quantization.test.ts` | **NEW** — quantization bounds |
| `docs/netcode.md` | Document input-latency wart + protocol vX notes |

---

**Next action**: Run the live pre-flight sweep. If it passes, dispatch three parallel workers (code/seeker/code) for the three workstreams above. Each is independently shippable and guarded by existing test infrastructure.