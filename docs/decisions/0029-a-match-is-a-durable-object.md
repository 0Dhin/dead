# 0029 — A match is a Durable Object

**Status:** accepted · 2026-08-16 · supersedes the "Next" half of
[platform.md](../platform.md)

## Context

The hub (`@schizo/server`) has been runtime-agnostic by rule since it was
written — RULES N6 says so, and names "a DO entry" as the proof it was waiting
for. `site/server.ts` was the only file allowed to touch `node:`/`ws`. The
2026-08-07 spike had already measured the hard part: the real world, engine
plus full site content, boots in 47 ms inside a Durable Object, steps 319
bodies in 1.98 ms against a 16.7 ms budget, and hashes **bit-identical** to
the same run in node after 600 ticks.

What was missing was the ~150 lines that host it, a way for two people to
reach the same one, and a decision about what a match IS.

## Decision

**One Durable Object per match, addressed by a code.** `getByName(code)`
resolves to one live instance anywhere on earth. That is the entire
matchmaker: no directory, no lobby service, no consistency problem, nothing to
moderate. It suits the game — 1–6 players who know each other — and the thing
we did not build cannot break.

### One worker, not two

The static client and the match front door ship in the same Worker, with
`assets.run_worker_first: ["/match/*"]` carving out the only path that runs
code. Two workers would have meant a second hostname, a port or a CORS story,
and two deploys.

The property that argued loudest for it: **the client and the hub ship in the
same deploy**, so a player cannot be served one build and dial another. The
CONTENT-stamp mismatch the hello door exists to catch is now *impossible* in
production. It survives only in local dev, where `npm run dev:server` and the
browser are two processes you restart by hand — which is where that friction
belongs.

### A match is fresh, and it ends when the last player leaves

`persist: null`. No `ctx.storage`, no autosave, no retention policy, no
storage bill, and no save-versus-CONTENT-stamp problem when sim code changes.
The base you build is the base you defend for that run.

Stopping the pump loop when the last socket closes is the same decision in
code: the DO hibernates, so **only populated matches cost anything**, and a
code you come back to starts a new world.

**The cost, stated rather than discovered:** a DO restart mid-match (a deploy,
a machine failure) ends that match. The constructor closes any sockets that
outlived the isolate with a reason, the client's `onClosed` reloads, and the
party rejoins a fresh world. Accepting persistence's absence means accepting
that; a crash-recovery snapshot is a separate decision if it ever hurts.

### The clock is ours, not the wall's

Workers freeze `Date.now()` between I/O as a Spectre mitigation — it returns
the time of the last I/O and does not advance while code runs. `hub.pump`
derives its tick target from elapsed time, so a frozen clock would not make
the sim slow, it would make it **stop**, with every client connected and
nothing moving.

A populated match is a firehose of inbound I/O (every client sends an input
frame every tick), so it should advance. But "should" is not a foundation for
a fixed-timestep sim, and **local development cannot check it**: under
`wrangler dev` timers advance regardless of I/O, which is why the spike could
not have caught this and did not.

So `MatchDO.pump()` keeps its own monotonic clock: the real delta when the
wall clock moved, the interval's nominal period when it did not. Correct under
either behaviour, and the fallback's failure mode is the right one for a
deterministic co-op sim — everyone runs slow together, nobody desyncs. A
one-shot probe logs which clock we actually got, ~1 s into each match, so the
question is answered from production logs instead of left open.

**Answered, on the first deployed match (2026-08-16):**

```
[match] clock probe: 250 pumps, wall 996 ms, nominal 1000 ms, sim 1000 ms
```

The wall clock is **not** frozen: 250 pumps at a 4 ms nominal period elapsed
996 ms of real time, so `Date.now()` tracked the timer to within 0.4 %. The
predicted reason holds — a populated match is a constant stream of inbound
input frames, and every one of them is the I/O that advances the clock. The
same run measured 689 of ~720 ticks in 12 s (the shortfall is the 30-tick
clock-broadcast quantum the client samples through, not drift) and a 19.7 Hz
snapshot rate against a designed 20.

The fallback therefore never fires in a populated match. It stays, because
what it costs is six lines and what it insures against is a sim that stops
dead with everyone connected — and because the one situation nobody has
measured is a match whose players are all idle at once.

### One door for the player cap

The hub's hello door (`HubConfig.maxClients`) owns it, alone. It counts
ADMITTED clients — a socket that has connected but not said hello is not a
player, and treating it as one would let half-open connections lock a match
its friends are trying to join.

**This shipped with two doors and was cut back to one on review.** The DO also
returned a 409 before the upgrade, to spare a seventh player a socket
handshake. That saving was one round trip, and it cost a second definition of
"full" that contradicted the first: `ctx.getWebSockets()` counts every accepted
socket, hello or not, which is precisely the lock-out the hub's rule was
written to avoid. It was also the worse answer to give — an opaque status code
where the hub has a sentence.

Which only mattered once the sentence could be read, and it could not:
`connectOnline` ignored every non-welcome message, so the hub's careful
refusals — content mismatch, engine skew, and now capacity — all surfaced to
the player as "MATCH SERVER UNREACHABLE — start the hub". It survived because
until capacity existed, every refusal was a developer's own stale tab. Fixed
with `onRefused`; pinned by `client/test/session-refusal.test.ts`.

### The auth seam exists before the auth does

`resolvePlayer()` in `site/worker.ts` is one function with one job: decide who
is asking. Today it mints an anonymous id. When Privy lands it verifies a JWT
against their JWKS and returns a DID; the 401 path is already wired, the id
already rides into the DO and parks on the socket's attachment. The remaining
work at that point is teaching `HubConfig.identity` to read it, rather than
re-cutting the join path.

Until then, **the code is the only privacy**, which is why it is six characters
from a 32-symbol alphabet (~10⁹) rather than four (~10⁶), and why match
creation is rate-limited.

## Consequences

- `site/hub-config.ts` now holds the world's policy, because two entries host
  it and a second copy would let dev and production drift into different games
  invisibly. `site/server.ts` keeps only transport, clock and its save file.
- Rapier needs `site/rapier-workerd.ts`; neither stock build boots in workerd,
  for two different reasons the file documents. Aliased in `wrangler.jsonc`, so
  `engine/src/sim/physics.ts` stays the only importer of rapier and needs no
  change.
- The worker entry cannot be typechecked in its own no-DOM program:
  `content/pawn/entity.ts` → `@schizo/body` type-only-imports the client
  barrel, so the sim graph needs the DOM lib, and `@cloudflare/workers-types`
  is a global script that collides with it. `site/workers.d.ts` declares the
  narrow workerd surface instead. Wrangler never typechecks anyway.
- A `?match=CODE` URL is the whole join protocol, and the Multiplayer tab
  mints and shares one. Typing a code in-game is deliberately not built — the
  menu has no text-entry row kind, and doing it properly means an on-screen
  keyboard so a pad player can reach it too.

## Alternatives rejected

- **A lobby / quick-play directory.** Wanted a second DO class and a
  join/leave heartbeat to keep it honest. For a game you play with people you
  know, a shared link is the feature.
- **Per-match persistence.** Cheap to build (`HubPersist` over `ctx.storage`,
  the shape `site/server.ts` already has over fs) and rejected on game design:
  a run is a run.
- **Alarms instead of `setInterval`.** An alarm is a storage write; at 60 Hz
  that is absurd. The interval keeps the DO resident, which is what a live
  match wants and exactly what we stop when it empties.
- **Serving the match from a second worker.** See above — one deploy is what
  makes the stamp mismatch impossible.
