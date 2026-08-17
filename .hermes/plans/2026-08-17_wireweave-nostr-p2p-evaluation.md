# Wireweave/Nostr P2P Stack — Evaluation Plan

> **For Hermes:** plan mode only. No code edits in this turn.
>
> **Goal:** Decide whether, when, and how to integrate wireweave/nostr P2P as an *optional* transport mode alongside the existing authoritative hub — not a replacement.

---

## Current Architecture (Dead-MP-Horde)

| Layer | Implementation |
|-------|----------------|
| **Transport** | WebSocket (WS) + WebTransport (planned) |
| **Topology** | Star: clients ↔ authoritative hub (single process) |
| **Trust** | Hub = trust root (authoritative sim, hit reg, movement) |
| **Identity** | Numeric `playerId` assigned by hub |
| **Nat Traversal** | Not needed — hub has public IP |
| **Scale** | Limited by single hub CPU (tick + physics + encode) |

---

## What Wireweave/Nostr Brings

| Capability | Source | Notes |
|------------|--------|-------|
| **P2P mesh** | wireweave DataSession | Every peer ↔ every peer via WebRTC data channels (ordered+reliable SCTP) |
| **No central server** | Nostr relays for discovery/signaling | Room = Nostr kind:30078 addressable event; peers connect via relay, then mesh directly |
| **Host migration** | spoint `HostMigration.js` | Deterministic lowest-RTT election; winner boots in-Worker `BrowserServer` |
| **Snapshot relay** | spoint `SnapshotRelay.js` | Joiner-joiner edges carry redundant snapshots when host link degrades |
| **Rollback transport** | spoint `RollbackInputTransport.js` | GGPO-style input broadcast over mesh (no hub) |
| **Lockstep transport** | spoint `LockstepInputTransport.js` | Bit-exact P2P lockstep with `ConsensusVoter` cheat detection |
| **Identity** | Nostr pubkeys (npub) | Cryptographic, portable, no central auth |

---

## Critical Architectural Differences

| Dimension | Authoritative Hub (Current) | Wireweave P2P |
|-----------|----------------------------|---------------|
| **Trust root** | Hub process (you control) | **One player's browser** (host) |
| **Cheat surface** | Input flooding, impossible movement | **Host = god mode / wallhack / fake hits / silent state manipulation** (see spoint `docs/anticheat.md` §P2P) |
| **Scale** | Hub CPU bound | Mesh bandwidth bound (O(N²) data channels) |
| **NAT traversal** | Not needed | STUN/TURN via WebRTC ICE (works mostly, fails sometimes) |
| **Reconnection** | Simple WS reconnect | Host migration election + mesh re-point |
| **Persistence** | Hub owns world state | Host owns world state; migration = state transfer |
| **Moderation** | Hub bans/kicks | **No central authority** — consensus vote or reputation only |

**Bottom line from spoint's own anticheat.md:** *"This is not a bug to fix — it is the P2P model's structural shape. Every peer-hosted game with this topology has the same property."*

---

## Integration Options (Not Mutually Exclusive)

### Option A: P2P as *Alternative Room Type* (Recommended First)
- **Dedicated hub rooms** = competitive, ranked, persistent, moderated
- **P2P rooms** = private, co-op, building, trusted-friend sessions
- **Server browser** distinguishes them (UI trust signal)
- **Zero hub code change** — wireweave runs in client only

### Option B: Hybrid — Hub + P2P Relay
- Hub remains authoritative for sim/hits
- Wireweave mesh carries *redundant snapshot relay* (spoint `SnapshotRelay.js` pattern)
- Joiner with bad hub link gets snapshots via healthy joiner-joiner edge
- **Hub still trust root**; P2P only improves delivery reliability

### Option C: Full P2P for Specific Modes
- Duels, 1v1, small-party co-op where host-trust is acceptable
- Host migration + consensus voter for cheat detection
- **Not for persistent/competitive worlds**

---

## Evaluation Phases

### Phase 0: Spike (1-2 days) — *Can we even connect?*
- [ ] `npm i github:AnEntrypoint/wireweave` in a test branch
- [ ] Boot two local tabs with `?room=test` via wireweave
- [ ] Verify: mesh forms, data channels open, `bridge.data.broadcast()` works
- [ ] Test: NAT traversal (same LAN, different LAN, mobile hotspot)
- [ ] Measure: connection time (Nostr relay round-trips + ICE negotiation)
- **Gate:** If ICE fails >20% of real-world pairs, P2P is not viable for general use.

### Phase 1: Transport Parity (1 week) — *Does it carry our protocol?*
- [ ] Implement `WireweaveTransport` implementing your `TransportWrapper` interface
- [ ] Carry existing binary snapshot protocol (msgpack) over data channel
- [ ] Verify: snapshot delivery, input send, ack/sequence numbers work
- [ ] Add `NetworkSimTransport` wrapper for WAN testing
- **Gate:** Binary protocol works identically over wireweave vs WS.

### Phase 2: Host Migration + State Transfer (2 weeks) — *Can a room survive host loss?*
- [ ] Port `HostMigration.js` logic: RTT table, median-RTT election, `BrowserServer` boot
- [ ] Port migration snapshot: player states + entity states from `SnapshotProcessor`
- [ ] Test: host closes tab → election → new host boots → joiners re-point → gameplay continues
- [ ] Test: double migration (new host also leaves)
- **Gate:** Seamless migration in >95% of test runs.

### Phase 3: Trust Model Decision (Ongoing)
- [ ] Define room types: `DEDICATED` vs `P2P_HOSTED` vs `HYBRID_RELAY`
- [ ] Server browser UI: trust badges, host pubkey display, player count
- [ ] Moderation tools: reputation, vote-kick, consensus voter (spoint `ConsensusVoter.js`)
- [ ] Policy: which game modes allow which room type

---

## Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **ICE/NAT failure** | High (mobile, corporate, symmetric NAT) | Room can't form | Option B (hybrid relay) keeps hub as fallback; TURN relay as last resort |
| **Host cheating** | Certain if P2P competitive | Trust collapse | Restrict P2P to non-competitive modes; Option B keeps hub authoritative |
| **Mesh bandwidth O(N²)** | Medium (N>20) | Client saturates upload | LOD tiers + snapshot relay + max 16-20 per P2P room |
| **Nostr relay dependency** | Low (multiple public relays) | Discovery fails | Run own relay; cache room events locally |
| **Mobile WebRTC limits** | High (iOS Safari restrictions) | Mobile can't host | Mobile = joiner only; host = desktop |
| **State transfer on migration** | Medium | Visible glitch/desync | Ghost-margin handoff (spoint pattern); test extensively |

---

## Dependencies & Version Lock

| Package | Source | Policy |
|---------|--------|--------|
| `wireweave` | `github:AnEntrypoint/wireweave` | Pin to commit/tag; no npm |
| `nostr-tools` | Peer dep (injected) | Vendor `client/vendor/nostr-tools.mjs` per spoint AGENTS.md |
| Nostr relays | `wss://relay.damus.io`, `wss://nos.lol`, etc. | Configurable list; at least 2 for redundancy |

---

## Decision Matrix

| If… | Then… |
|-----|-------|
| ICE success rate < 80% in real tests | **Stop at Phase 0** — P2P not viable for general audience |
| Phase 1 binary protocol works but migration flaky | **Stop at Phase 1** — Use Option B (hybrid relay) only |
| Migration solid, but competitive modes needed | **Adopt Option A** — Dedicated hub for competitive, P2P for private |
| Full P2P works for duels/co-op | **Adopt Option C** — Specific modes only, clear UI trust signals |
| You want persistent worlds with no server cost | **Don't** — P2P host migration ≠ persistence; state lives in one browser |

---

## Out of Scope for This Evaluation

- Replacing the authoritative hub entirely
- Building a Nostr relay / indexer
- WebRTC TURN server deployment
- Cross-game identity / reputation system
- WebGPU/WebTransport integration in wireweave (upstream concern)

---

## Next Steps

1. **Approve this plan** → I'll create a `spike/wireweave-p2p` branch for Phase 0
2. **Set success criteria** — e.g., "ICE connects 2/3 real-world pairs (home, mobile, office)"
3. **Timebox** — Phase 0 = 2 days max; hard stop if ICE fails
4. **Document findings** — Update this plan with real measurements

---

**Recommendation:** Start with **Phase 0 spike only**. The trust model shift is irreversible for any room that uses it. Prove the transport works in your real network conditions before committing architecture time.