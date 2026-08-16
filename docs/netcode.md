# Netcode — the authoritative model (protocol v8)

> v5 added muscle TONE to the state lane — three bytes per entity, six 4-bit
> lanes, so the render blend between the animated and the physical pose reads
> the sim's number instead of guessing it
> ([decisions/0006](decisions/0006-tone-is-replicated.md)).

> v8 is the horde-in-a-match era ([decisions/0028](decisions/0028-interest-is-a-filter-on-the-state-lane.md)):
> per-client INTEREST filters the state lane (never the op lane) with
> hysteresis at the hub, and a per-entity encoding byte lets the one-part
> common case (a hibernating creature's unjointed walking capsule) ride a
> quantized ~32 B encoding while every multi-part list stays exact f32 —
> the v7 lesson intact. A silent stream parks its puppet asleep
> replica-side; ops keep existence and death globally consistent.
> (The part COUNT is a u16 carrying nothing but the count. Packing a flag
> into its high bit shipped an outage — `net/state.ts` has the post-mortem.)

> Lineage note: fy and tapestry ran a distributed-authority model (every
> client simulates, authority migrates per-entity, hash-based desync
> detection heals the drift). This kit replaced it;
> [decisions/0002](decisions/0002-authoritative-server.md) records why.

## The one seam

```
                    ┌──────────────────────────┐
   content ────────▶│      the Authority       │◀─── input frames
   (entities,       │  owns the world, steps   │
    scripts)        │  the sim, emits state    │───▶ ops + snapshots
                    └──────────────────────────┘
                          ▲                ▲
              ┌───────────┘                └────────────┐
     LocalAuthority                              RemoteAuthority
     in-process, 0 ms                            WebSocket → hub
     ── solo (NET:'solo') ──                     ── match (NET:'match') ──
```

The client never knows which one it's talking to
(`client/src/net/authority.ts`). Solo ships **zero netcode** — the session
is a dynamic import behind `net:'match'`, verified by grepping the built
bundle for a wire token. Flip `NET` in `site/config.ts` (or `?net=match`
per tab) and nothing in content changes.

## Which hub, and how a tab finds it

A **match code** is the whole join protocol
([ADR 0029](decisions/0029-a-match-is-a-durable-object.md)):

| URL | Hub |
|---|---|
| `?match=CODE` | `wss://<this origin>/match/CODE` — one Durable Object, shared by everyone holding the code. Implies `net:'match'`. |
| `?net=match` (no code) | `ws://<host>:8787` — the local `npm run dev:server` hub. |
| `?net=solo` | No hub. Wins over a code: an explicit mode is a deliberate override. |
| `?server=…` | The kit's manual override, ahead of all of it. |

`site/main.ts` resolves that into `hubUrl`, which the site passes to
`createApp` — deployment shape is the site's business, the protocol is the
kit's. The Multiplayer menu tab mints codes and shares the link.

## Who computes what

- **The hub owns the world.** `SimConfig.authoritative` makes
  `effectiveHolder` answer "me" for every entity, so every script runs
  hub-side — possessed pawns step with their client's freshest input
  frame — and `collectOwnedStates` collects the whole awake world.
- **Clients predict.** A client steps its own full sim every tick with its
  own input: its pawn is predicted by the same code the hub runs, and
  neutral entities advance smoothly between snapshots.

## The three lanes

1. **Input** (client → hub, JSON, one frame per tick): the ONLY channel
   from a player into the sim. Latest-wins per client — a lost frame just
   holds the previous one.
2. **Ops** (hub → clients, JSON, reliable): structural facts — spawns,
   possession, seats, gear, hits, joints — sequenced at the hub's own next
   tick. A client applies an op at its stamped tick or, when it arrives
   "late" (normal: one round trip), at its next tick in arrival order.
   Every op request is validated hub-side (`server/src/hub.ts` handleMsg).
3. **Snapshots** (hub → clients, binary, ~20 Hz): the awake world through
   the field-table codec (`engine/src/net/state.ts`), replayed through a
   jitter buffer. Tick ≠ snapshot: sim at 60 Hz, wire at 20 Hz, clients
   interpolate. An at-rest world streams nothing. Since v8 the lane is
   PER CLIENT (ADR 0028): the hub collects the awake world once, then
   filters by distance from each client's pawn (enter 100 m / drop 115 m —
   radii that must ENCLOSE the local population band, `HubConfig.interest`)
   and encodes per client. Pawns and possessed
   entities always stream; an entity that moved while a client wasn't
   watching gets one untrimmed corrective on approach; out-of-interest
   replicas freeze parked, never despawn — the op lane reaches everyone,
   always.

## Prediction + reconciliation

`client/src/net/predict.ts`: the Predictor keeps a pose-history ring for
the local pawn. Each snapshot's pawn state is compared against the pose
predicted for that same tick; inside the noise floor it is dropped —
**determinism makes the delta zero when nothing surprised us** (pinned by
the lockstep-parity test: client and server worlds stay `world.hash()`
-identical with snapshots disabled). When the server genuinely knew better
(a hit knockback, a collision with another player), the measured delta is
applied to the CURRENT pose — preserving motion predicted since — and the
visual error is banked so the render eases instead of popping.

Known wart, accepted for now: the hub applies each client's freshest frame
(latest-wins), so under real latency an input edge lands a few ticks later
hub-side than in the prediction — a small transient delta at every input
change. The exact fix (client runs ahead, hub buffers inputs by stamped
tick) is future work.

## Interaction ownership (claims and rests survive)

Clients still `reqClaim` entities they physically interact with. The hub
keeps simulating them regardless — the claim only marks `authHolder` so:

- the HOLDER's replica drops hub snapshots for them (your prediction owns
  the feel of a crate you're carrying), and
- the validated `reqRest` lane may publish the holder's exact rested pose
  and script state, released to neutral.

The rest op is **the one place a client writes world state** — bounded
(only what it holds, only at rest), hub-validated, and the same lane solo
uses through `LocalAuthority.wireFlows`. One shared truth at rest beats a
per-replica fork.

## What "just works" when content is added

Every entity picks a lane and never touches netcode:

| Lane | How | Example |
|---|---|---|
| Neutral deterministic | script runs on every replica, streams only while awake | props, crates |
| Physically interacted | contact take → prediction + rest release | a shoved drum |
| Possessed | input frames drive it hub-side, snapshots + prediction | the pawn, a driven truck |
| Worn / wielded | derived placement from the wearer's replicated state | the deagle in a hand |
| Hub-driven | `hubDriven: true` → hub claims holder 0, script runs hub-side only | the wisp |

And the central rule stands: **never stream what a replica can derive.**
Animation, audio, lamps, seated riders, worn gear are pure functions of
replicated state; poses ride the anim-intent lanes (AnimState/AnimFlags/
AnimAction), never a new stream.

## The doors

The hello handshake refuses, with a reason, on: protocol version, engine
version, the world CONTENT stamp (`site/config.ts`, enforced fresh by
`npm run check`), and **capacity** (`HubConfig.maxClients`; dead seats 6).
Saves gate on the structural `contentStamp` AND the behavior CONTENT hash.
Mixed builds fail at the door, not by drifting.

Capacity is the one door that refuses somebody who did nothing wrong, so its
message is written to be shown to a player verbatim, and it counts ADMITTED
clients — a socket that has connected but not said hello is not a player.

**Refusals reach the player.** `connectOnline`'s `onRefused` hands the hub's
sentence up to the app, which says "MATCH REFUSED — match full (6/6)" rather
than the generic unreachable banner. Until that existed the session dropped
every refusal on the floor: the welcome handler ignored anything that was not
a welcome, so a stale tab and a full match both read as "start the hub".
Pinned by `client/test/session-refusal.test.ts`.

The Durable Object deliberately does **not** check capacity itself. A 409
before the upgrade looked like a cheap saving and was a second definition of
"full" with a hole in it — `getWebSockets()` counts every accepted socket,
hello or not, so a handful that never introduce themselves would lock a match
out. One gate, hub-side.

Deployed, the CONTENT-stamp door **cannot fire**: the client and the DO ship
in one deploy, so a player can never be served one build and dial another. It
guards local dev, where the hub and the browser are two processes.

## Enforced by

`server/test/parity.test.ts` (lockstep bit-parity), `door.test.ts`,
`hub.test.ts` (input→motion, snapshot cadence), `join.test.ts`,
`site/test/wisp-online.test.ts` (hub-driven lane e2e), and the engine's
`determinism.test.ts` + `replay.test.ts` canary.
