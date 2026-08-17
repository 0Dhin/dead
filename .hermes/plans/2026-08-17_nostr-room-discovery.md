# Nostr Room Discovery — Authoritative Hub + P2P Matchmaking

> **For Hermes:** plan mode only. No code edits in this turn.
>
> **Goal:** Add spoint's room UX (room codes, server browser, join/host flow) on top of
> dead-mp-horde's existing authoritative hub — WITHOUT the P2P trust model shift.
> The hub stays the trust root; Nostr handles discovery only.

---

## The Problem

Currently:
- `?net=match` connects to `localhost:8787` — hardcoded, one hub, no room concept
- `?match=TEST` connects to a Durable Object — room code is a DO shard key, not discoverable
- No way for a player to "create a room" and share a link
- No server browser, no presence, no "who's online"
- The lead maintainer has to hand-deliver a test link

## The Solution (Stolen from Spoint)

Spoint uses **Nostr kind:30078 addressable events** as room advertisements. Anyone
publishes a "room exists" event to a Nostr relay; anyone subscribing to the same
relay sees it. This is pure **discovery** — it says nothing about how gameplay traffic
flows after the room is found.

We steal the discovery layer and keep our authoritative hub as the gameplay transport:

```
┌──────────────┐     Nostr relay      ┌──────────────┐
│  Player A    │◄───────────────────►│  Player B    │
│  (host)      │   room advertisement │  (joiner)    │
└──────┬───────┘                      └──────┬───────┘
       │                                     │
       │  WebSocket (existing hub)           │  WebSocket (existing hub)
       │                                     │
       └──────────────┬──────────────────────┘
                      │
              ┌───────▼───────┐
              │  Authoritative │
              │     Hub        │
              │  (DO or Node)  │
              └───────────────┘
```

**Trust model: UNCHANGED.** The hub is still the trust root. Nostr is a bulletin
board for "room X exists at URL Y" — nothing more. No P2P gameplay traffic, no
host migration, no browser-as-server.

---

## Architecture

### Room Advertisement (Nostr kind:30078)

```
{
  kind: 30078,              // NIP-33 addressable event (parameterized replaceable)
  pubkey: <host-npub>,      // who created the room
  created_at: <unix>,
  tags: [
    ["d", "dead-room:<code>"],  // room code as the addressable "d" tag
    ["r", "<hub-url>"],         // where to connect (ws://host:8787 or wss://prod-url)
    ["s", "<status>"],          // "open" | "playing" | "full" | "ended"
    ["p", "<player-count>"],    // current players
    ["m", "<max-players>"],     // max players (from site/config.ts MAX_PLAYERS)
    ["w", "<world-name>"],      // world/content hash for display
  ],
  content: "<room-display-name>"
}
```

### Room Lifecycle

| Phase | Nostr Event | Trigger |
|-------|-------------|---------|
| **Create** | Publish kind:30078 with `s=open` | Player clicks "Create Room" |
| **Join** | Subscribe to `d=dead-room:<code>` | Player enters code or clicks link |
| **Update** | Re-publish with updated `p` count | Hub reports player count on join/leave |
| **Full** | Re-publish with `s=full` | Player count reaches MAX_PLAYERS |
| **Playing** | Re-publish with `s=playing` | Match starts (Director triggers) |
| **End** | Re-publish with `s=ended` | Match ends or host leaves |
| **Expire** | Relay TTL / manual delete | Room abandoned > 5 min |

### Connection Flow

1. **Host creates room:**
   - Generate 6-char room code (e.g., `EQXWED`)
   - Publish Nostr event: `d=dead-room:EQXWED, r=ws://host:8787, s=open, p=1, m=6`
   - Connect to hub via existing `?net=match` (or `?match=EQXWED` for DO)
   - Share link: `https://deadaxe.com/?match=EQXWED`

2. **Joiner enters code / clicks link:**
   - Subscribe to Nostr relay: `#d=["dead-room:EQXWED"]`
   - Receive room event → extract `r` tag → hub URL
   - Connect to hub at that URL
   - Room host's Nostr event updates `p` count

3. **Both connected to same authoritative hub:**
   - Existing hub code handles everything from here
   - Nostr is NOT in the gameplay loop — only discovery + presence

---

## Components

### 1. `site/rooms/RoomAdvertiser.ts` (client-side)

```ts
export interface RoomInfo {
  code: string           // "EQXWED"
  hubUrl: string         // "ws://localhost:8787"
  status: 'open' | 'playing' | 'full' | 'ended'
  playerCount: number
  maxPlayers: number
  worldName: string
  hostPubkey: string     // Nostr npub
  displayName: string
}

export class RoomAdvertiser {
  constructor(relay: NostrRelay, hubUrl: string, maxPlayers: number)

  /** Create a new room — publishes kind:30078 and returns the shareable code. */
  async createRoom(displayName: string): Promise<string>

  /** Update room status (called on join/leave/start/end). */
  async updateStatus(status: string, playerCount: number): Promise<void>

  /** End the room — publishes s=ended. */
  async endRoom(): Promise<void>
}
```

### 2. `site/rooms/RoomBrowser.ts` (client-side)

```ts
export class RoomBrowser {
  constructor(relay: NostrRelay)

  /** Subscribe to all open dead rooms — for the server browser UI. */
  subscribe(callback: (rooms: RoomInfo[]) => void): () => void

  /** Subscribe to a specific room by code — for the join flow. */
  subscribeRoom(code: string, callback: (room: RoomInfo | null) => void): () => void
}
```

### 3. `site/rooms/nostr.ts` (thin Nostr wrapper)

```ts
/** Minimal Nostr relay client — publish + subscribe to kind:30078 events only. */
export class NostrRelay {
  constructor(urls: string[])  // e.g., ["wss://relay.damus.io", "wss://nos.lol"]

  async publish(event: NostrEvent): Promise<void>
  subscribe(filter: NostrFilter, callback: (event: NostrEvent) => void): () => void
}
```

### 4. UI: `content/ui/` — Room create/join/browser screens

Minimal HTML overlay (existing UI pattern):
- "Create Room" button → generates code, publishes, shows shareable link
- "Join Room" input → enters code, subscribes, connects to hub
- "Browse Rooms" list → live room list from Nostr relay
- Room status badge in HUD (open/playing/full)

---

## Nostr Relay Strategy

| Relay | Purpose | Notes |
|-------|---------|-------|
| `wss://relay.damus.io` | Primary public relay | Free, reliable, widely used |
| `wss://nos.lol` | Secondary public relay | Redundancy |
| Self-hosted (future) | Low-latency for prod | Optional; only if public relays are slow |

**No Nostr account needed:** Ephemeral keys generated per session. The pubkey is
just a room identity, not a player identity. No login, no wallet, no profile.

---

## URL Scheme

| URL | What happens |
|-----|--------------|
| `/?match=EQXWED` | Join room `EQXWED` — subscribe to Nostr, connect to hub |
| `/?match=EQXWED&hub=ws://host:8787` | Override hub URL (for dev/testing) |
| `/?create=1` | Create a new room (generates code, shows link) |
| `/?browse=1` | Show server browser |

**Backward compatible:** `?net=match` still works (connects to default hub, no room code).

---

## Dependencies

| Package | Source | Purpose |
|---------|--------|---------|
| `nostr-tools` | npm | Key generation, event signing, relay WebSocket |
| Nostr relays | Public (damus, nos.lol) | Room discovery, presence |

**`nostr-tools` is ~15KB gzipped, runs in the browser, no build step.**

---

## What Does NOT Change

- ✅ Hub is still the trust root (authoritative sim, hit reg, movement)
- ✅ Hub code is unchanged (no Nostr code in `packages/server/`)
- ✅ `?net=match` still works as before
- ✅ No P2P gameplay traffic
- No host migration, no browser-as-server, no trust shift
- No wireweave, no WebRTC, no ICE negotiation
- No changes to the sim, the protocol, or the snapshot lane

## What the Player Sees

1. **Create Room** → get a 6-char code → share link
2. **Join Room** → enter code or click link → connect to hub → play
3. **Browse** → see open rooms → click to join
4. **HUD** → room code, player count, room status

---

## Implementation Phases

### Phase 1: Room Create + Join (2-3 days)
- [ ] `npm i nostr-tools` in `site/`
- [ ] `site/rooms/nostr.ts` — minimal relay client
- [ ] `site/rooms/RoomAdvertiser.ts` — create/update/end room events
- [ ] `site/rooms/RoomBrowser.ts` — subscribe to room by code
- [ ] URL parsing: `?match=CODE` resolves room → hub URL → connect
- [ ] UI: create button, join input, share link display
- [ ] Test: two tabs, one creates, one joins via code

### Phase 2: Server Browser (1-2 days)
- [ ] `RoomBrowser.subscribe()` — live list of open rooms
- [ ] UI: room list with player count, status, world name
- [ ] Click to join (constructs `?match=CODE` URL)
- [ ] Auto-refresh / live updates via Nostr subscription

### Phase 3: Presence + Status (1-2 days)
- [ ] Hub reports player count → advertiser updates Nostr event
- [ ] Room status transitions: open → playing → ended
- [ ] Auto-end room on host disconnect (relay TTL + heartbeat)
- [ ] Max players enforcement (hub already has `maxClients`)

### Phase 4: Polish (optional)
- [ ] Room display names / custom names
- [ ] Password-protected rooms (Nostr content encryption)
- [ ] Region tagging (tag relay with geographic hint)
- [ ] Auto-cleanup of stale rooms (relay TTL)

---

## Risks

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| **Public relay latency** | Low (Nostr is fast) | Room list takes 1-2s to load | Use 2+ relays; cache last-seen locally |
| **Relay drops events** | Low | Room disappears from browser | Re-publish every 30s while room is live |
| **Room code collision** | Low (6 chars = 1.7B) | Two rooms with same code | Check existing subscription before create |
| **Nostr spam / fake rooms** | Medium | Browser shows fake rooms | Verify host pubkey has an active hub connection |
| **`nostr-tools` bundle size** | Low (~15KB) | Slightly larger client | Acceptable; tree-shake unused parts |

---

## Out of Scope

- Full P2P gameplay (that's the wireweave plan, separate)
- Host migration (hub stays authoritative)
- Cross-game identity / reputation
- Nostr relay self-hosting (use public relays first)
- WebRTC / ICE / TURN
- Chat (could be a future Nostr kind:1 addition)

---

## Next Steps

1. **Approve this plan** → I'll start Phase 1
2. **Pick a room code length** — 6 chars (spoint default) or shorter for easy sharing?
3. **Pick default relays** — `wss://relay.damus.io` + `wss://nos.lol`, or others?
4. **Decide on UI placement** — main menu overlay, or a new `content/ui/` panel?

---

**Recommendation:** Start with Phase 1 only. The room create/join flow is the
core UX win — the server browser (Phase 2) is nice but secondary. Once two tabs
can create/join via a code, you have the spoint room experience without touching
the trust model.
