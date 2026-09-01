# Netcode — the authoritative model (protocol v10)

> **PARKED, 2026-08-25.** `MULTIPLAYER = false` in `site/config.ts` means the
> shipped game never dials a hub
> ([ADR 0053](decisions/0053-multiplayer-is-parked-not-deleted.md)). Everything
> in this document is still true, still compiled, and still asserted by
> `site/test/*-online.test.ts` on every `npm test` — which is exactly why it
> was parked behind a flag rather than deleted. Read it as current; flip the
> flag to use it.

> v10 is the second lag hunt (2026-08-19, ADRs [0037](decisions/0037-a-shot-is-resolved-once.md)–[0040](decisions/0040-a-corpse-tells-its-story-on-the-anim-lanes.md)):
> a shot is resolved ONCE, by the shooter's replica (the hub had been
> resolving the same trigger pull a second time — double damage, and a coin
> flip on whether both raycasts connected); a hit on a HUB-HELD target no
> longer rides the op lane at all (provably inert on every client, it was
> paying the full stamp margin — 217–400 ms — for nothing); the op margin
> DECAYS toward measured need instead of ratcheting (a LAN lobby now settles
> at ~8 ticks instead of parking at 13–15, and a mixed lobby recovers when
> its worst link leaves instead of pinning at the cap forever); stream
> puppets can LEAD their stream by a few eased root-rigid ticks
> (`SimConfig.puppetLead`, on for match sessions, NOT yet watched live); and
> a corpse's dissolve derives from `AnimFlags.DEAD` + detach ops instead of
> script state that never reaches a replica. The pong carries the live
> margin for the dev panel.

> The 2026-08-17 lag hunt ([ADR 0032](decisions/0032-the-doll-is-not-on-the-wire.md),
> proposed): the state lane's cost is entirely player dolls, and 91 % of a
> pawn's 742 B is limb poses a replica provably does not read at full tone
> (ghosted, rig-drawn). `HubConfig.trimPose` streams the capsule alone while
> that holds — 232 → 21.5 KiB/s per client at six players with the contact
> lane on — default OFF until the flinch edge is watched. The same hunt
> fixed four remote-playback bugs (the trimmed doll's carry, the playout cap
> below the run-ahead cap, retransmit strobing, self-stall pins) and taught
> the jitter buffer ADR 0030's taint doctrine: self-inflicted bursts are not
> network signal, on ANY lane.

> v5 added muscle TONE to the state lane — three bytes per entity, six 4-bit
> lanes, so the render blend between the animated and the physical pose reads
> the sim's number instead of guessing it
> ([decisions/0006](decisions/0006-tone-is-replicated.md)).

> v9 is the real-internet era ([decisions/0030](decisions/0030-input-timing-adapts-to-the-measured-connection.md)):
> the client's run-ahead and the hub's op stamp margin both ADAPT, driven by
> two measured feedback signals riding ping/pong (input-arrival lead down,
> op-arrival slack up). v8's fixed 3-tick run-ahead only survived RTT
> < ~66 ms; past it every input frame arrived late and the pawn
> rubber-banded on every mouse-look change — 15–20 corrections/second at
> internet latency, invisible on localhost. RTT is finally measured (and on
> the dev panel).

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
   Two hit-lane exceptions since v10 (ADR 0037): a shot whose SOURCE is
   client-held is resolved only by that client (`reqHit`, source-bound to
   the sender — the hub no longer duplicates it), and a hit whose TARGET is
   hub-held never becomes a broadcast op at all — it is inert on every
   replica, so the hub applies it locally at its next tick and the reaction
   rides the state lane, skipping the stamp margin entirely.
3. **Snapshots** (hub → clients, binary, ~20 Hz): the awake world through
   the field-table codec (`engine/src/net/state.ts`), replayed through a
   jitter buffer. Tick ≠ snapshot: sim at 60 Hz, wire at 20 Hz, clients
   interpolate. An at-rest world streams nothing.

   The jitter buffer's adaptation follows two rules learned live: it decays
   against the window MAX, never a percentile (TCP loss is recurring spikes
   on 1–2 % of packets — below p95, so the buffer forgot each one and the
   next retransmit strobed the watched player), and it goes BLIND across
   the client's own catch-up bursts (`JitterBuffer.taint` — a boot or GC
   stall otherwise measures as network delay and pins playout at its cap;
   observed at 32 ticks on a 12 ms link). Its cap is PAIRED with the
   run-ahead cap plus RTO headroom — the buffer's measured "delay" IS
   roughly the run-ahead, so a cap below it silently bypasses the buffer
   entirely (found at 180 ms RTT with zero corrections and zero late
   frames: every input-lane metric clean while playback lost its smoothing).

   Since ADR 0032 (behind `HubConfig.trimPose`): an entity declaring
   `EntityDef.poseTail` streams only its head parts while its tail is
   provably unread — tone full, not RAGDOLL, STAGGER clear, held for a
   12-tick dwell (tone is 4-bit quantized and the anticipation brace sits
   exactly on the boundary; without the dwell the gate chattered). A part
   RE-ENTERING the stream snaps to truth rather than interpolating from
   its stale carry — the interpolated sweep was the "zombie flails its
   arms" report, visible exactly when the tone dip made the doll drawable,
   because re-entry and the dip ride the same packet. Since v8 the lane is
   PER CLIENT (ADR 0028): the hub collects the awake world once, then
   filters by distance from each client's pawn (enter 100 m / drop 115 m —
   radii that must ENCLOSE the local population band, `HubConfig.interest`)
   and encodes per client. Pawns and possessed
   entities always stream; an entity that moved while a client wasn't
   watching gets one untrimmed corrective on approach; out-of-interest
   replicas freeze parked, never despawn — the op lane reaches everyone,
   always.

   Riding the same format since ADR 0031: **the contact lane** — OTHER
   clients' pawns and possessed entities also stream every tick
   (`HubConfig.pawnRate`) between snapshots, so the bodies players stand
   beside and shove carry ~2 ticks less latency and almost no puppet
   interpolation window. Your own pawn and possessions stay at 20 Hz (the
   predictor's lanes), the world never rides it, a lone client gets none.

   Since v10, match replicas also LEAD their stream puppets
   ([ADR 0039](decisions/0039-the-puppet-leads-the-stream.md),
   `SimConfig.puppetLead` — 4 ticks, session-enabled, default-off in raw
   worlds): one eased, root-rigid offset along the body's own measured slope
   claws back ~67 ms of the age a puppet always carries (transit + playout +
   up to a send interval — measured 150 ms at 120 ms RTT), which against a
   1.3 m attack window crossed at up to 7.2 m/s is the difference between
   dodging a lunge you can see and dying to one you can't. Playback itself
   still never extrapolates — the lead is an offset the ease walks back,
   zeroed on teleports and RAGDOLL, capped at 0.6 m. **Not yet watched on
   real hardware** — the ADR names what to watch and the one-line off
   switch.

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

Input timing is the load-bearing half: frames are stamped with the tick the
client simulated them for, the hub buffers each to apply exactly there, and
the client simulates AHEAD of the hub clock so its frames win the race at
any latency. Since v9 that run-ahead ADAPTS ([ADR 0030](decisions/0030-input-timing-adapts-to-the-measured-connection.md)):
the hub reports each client's measured input-arrival lead in the pong, and
`client/src/net/runahead.ts` slews to keep it in a small positive band —
floor 3 ticks (a LAN match runs the v8 timeline exactly), cap 20. The hub's
op stamp margin adapts in tandem off client-reported op slack (floor 6,
cap 24), because ops carry ONE exec tick for every replica and must stay
future for the client running furthest ahead. Since v10 the margin is a
tracking loop, not a ratchet ([ADR 0038](decisions/0038-the-op-margin-tracks-need.md)):
it widens instantly on a squeezed report (once per report — the fast
attack) and decays ≤ 2 t/s toward the largest fresh NEED
(margin − slack + a 4-tick headroom target), so a LAN lobby settles at
~8 ticks instead of parking at 13–15, and a lobby whose worst link leaves
recovers within seconds instead of never. The live margin rides the pong
onto the dev panel. A frame or op that still arrives late lands on the v4
fallback (apply now / next tick, streams heal) — degraded, never broken.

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
| Worn / wielded | derived placement from the wearer's replicated state — plus the item's OWN replicated animFlags via `WielderCtx.itemFlags` (ADR 0031: the remote reload pose) | the deagle in a hand |
| Hub-driven | `hubDriven: true` → hub claims holder 0, script runs hub-side only | the director, the zombies, a powerup |

And the central rule stands: **never stream what a replica can derive.**
Animation, audio, lamps, seated riders, worn gear are pure functions of
replicated state; poses ride the anim-intent lanes (AnimState/AnimFlags/
AnimAction), never a new stream. The corpse dissolve is the worked example
([ADR 0040](decisions/0040-a-corpse-tells-its-story-on-the-anim-lanes.md)):
it needed `health` and a rest clock, neither of which a replica has — so the
brain levels `AnimFlags.DEAD` and the view runs its own clock from first
observation, zero new bytes.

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
`claim-denial.test.ts` (a refused claim answers, never strands a latch),
the hub-driven lane through the entities that ship on it —
`site/test/zombie-online.test.ts` (claim → server-side hunt → the swipe's
hit op replicating), `director-online.test.ts` (the claim on a bodyless,
hub-driven entity) and `horde-online.test.ts` (hub-driven bodies streaming
to a replica). ⚠ `wisp-online.test.ts` was the lane's DEDICATED proof —
claim, server-side script and BODY STREAM in one test, on an entity that
existed for nothing else — until the 2026-09-01 level cleanup deleted the
wisp along with it. Nothing now walks the lane end to end on its own
account; PLAN carries putting a purpose-built one back.
Also `site/test/net-latency.test.ts` (the real stack over a lag pipe at 0–200 ms
RTT ± jitter, plus the playout-outrans-run-ahead pin),
`site/test/close-quarters.test.ts` (two LIVE-def pawns metres apart, both
moving, over the pipe with TCP-shaped loss — the production-default
scenario, and the only suite where the remote-playback machinery meets
latency at all), `site/test/pose-trim.test.ts` (ADR 0032: the trim, the
RAGDOLL guarantee, the carry, the re-entry snap),
`server/test/pawn-lane.test.ts` + `site/test/reload-remote.test.ts`
(ADR 0031's contact lane and item-flag derive seam),
`site/test/hit-once.test.ts` (ADR 0037: one trigger pull in a MATCH is one
resolution — zero broadcast ops for a hub-held target, exactly one for a
player, spoofed sources drop), `server/test/margin.test.ts` (ADR 0038: the
margin's fast attack fires once and the decay returns to need, measured
through op stamps on the wire), `site/test/puppet-lead.test.ts` (ADR 0039:
a led replica tracks closer without yanks),
`site/test/corpse-remote.test.ts` (ADR 0040: DEAD reaches the watcher, the
derived dissolve runs on frozen script state), and the engine's
`determinism.test.ts` + `replay.test.ts` canary.

**The measured ceilings, so nobody re-derives them** (taken 2026-08-19, the
last live session before the park): the input lane is clean to **280 ms RTT**
and gone by 340 (`NET_SWEEP=1`) — under 280, the predictor is not what is
wrong. The state lane is **entirely player dolls**; the world at rest costs
nothing. The hub is **not** the constraint: 1.23 ms/tick at six players with
the contact lane on, ~7 % of budget. And **a deploy ends every live match** —
the DO has no persistence, so pushing to `main` during a session drops
everyone into a fresh world.

Diagnostics that ship: the dev panel (backtick — ping, run-ahead, playout,
corrections, and since v10 the hub's live op margin), `?smoothdebug` (clock jumps, error banks), the `[jitter]`
playout-pin warn (any big fast-attack names the stall it absorbed), and
`?netcap` — a flight recorder with an on-screen badge; click it (or F9)
the moment an artifact is seen and the last ~5 s of playback state land in
Downloads as JSON. Opt-in instruments: `NET_SWEEP=1` (the RTT cliff table),
`NET_CQ=1` (the loss sweep), `NET_BENCH=1` (contact-lane bytes + hub ms on
the shipped world).
