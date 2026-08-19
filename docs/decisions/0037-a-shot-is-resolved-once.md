# 0037 — A shot is resolved once, and scheduled where it matters

**Status:** accepted · 2026-08-19 · protocol v10 · the hit-lane half of the
second lag hunt (the margin controller is [ADR 0038](0038-the-op-margin-tracks-need.md))

## Context

Two live reports against the same lane: "there's too much delay between
machines when we shoot zombies", and shot damage that read as inconsistent
between runs. Measured headlessly against the shipped world, the lane had two
independent defects stacked on top of each other.

**Every connecting shot was resolved twice.** The hub is authoritative, so it
runs the shooter's possessed pawn script — `useWielded` → the weapon's
`onUse` → `fireShot` → `ctx.requestHit`, wired to `scheduleAndBroadcast`. The
shooter's own replica predicts with the SAME script and sends `reqHit`, which
the hub validated and sequenced with no memory of the hit it had already
produced itself. One trigger edge, two hit ops, double damage — measured:
2 ops / 100 damage as shipped, 1 op / 50 with either resolver suppressed
(instrumenting the def showed 12 fire edges per side for 6 trigger presses).
Worse than the doubling: the two raycasts ran against two different worlds
(the client's view of a zombie trails the hub's by 150–280 ms at internet
RTT), so they only *sometimes* both connected — a round's damage was a coin
flip on the network. Solo has one world and was always correct, and every
combat test was either solo (`hit.test.ts`), sent a raw `reqHit`
(`match-world.test.ts`), or pulled the trigger but asserted about a pose
(`reload-remote.test.ts`) — nothing counted damage from a trigger pull in a
match.

**Every hit paid the op stamp margin for nothing.** `applyOp`'s hit dispatch
runs `onHit` on the target's authority only:

```ts
const holder = this.effectiveHolder(ent)
if (holder !== null && holder !== (this.cfg.localClient ?? 0)) break
```

A zombie is hub-driven — possessed by nobody, `authHolder 0` — so on every
client that guard breaks and the op does literally nothing (verified: four
seconds after a kill the hub read `{health: 0, gone: 237}` while both
clients still read `{health: 100, gone: 0}`). An op nobody else can act on
has nothing to be tick-exact about, yet it was stamped
`world.tick + opMargin` like every other: 217–233 ms measured on a 3×20 ms
LAN lobby, 400 ms (the cap, permanently) in a mixed one — the single largest
number in the shooter's feedback loop.

## Decision

**The shooter's replica is the one resolver for a client-held source.** The
hub's `onLocalHitRequest` wire drops a hit whose `source` entity is possessed
or claim-held by a connected client — that client's replica runs the same
script and reports the shot via `reqHit`. The hub keeps resolving for sources
nobody holds (hub-driven NPC melee) and for a holder that vanished mid-flight.

This choice is also the lag compensation this model gets for free: the
client's raycast runs against the world the player was actually aiming at,
instead of the hub's world where the target has already moved on. It is the
favor-the-shooter trade every client-witnessed hitscan makes; the accepted
cost is that the hub now believes a report it cannot re-derive. The binding
that keeps it honest: `reqHit.source` must name an entity the SENDER
possesses or holds, or the request drops — one client can no longer speak
for another player's gun (or for a crate). Amount/impulse sanity and the
`onHit` opt-in gate stay as they were. (A hostile client can still lie about
`point`/`amount` within those bounds — true before this ADR too, since
`reqHit` always carried baked facts; the fix for that is a rate/geometry
validator, deliberately out of scope here.)

**A hit on a hub-held target is not a broadcast op.** `sequenceHit` — the one
gate both `reqHit` and hub-side `ctx.requestHit` now go through — classifies
the target by its client-side holder (`possessedBy ?? authHolder`). Hub-held
(`0`) means provably inert on every replica: the hit is scheduled on the
hub's own driver at `world.tick + 1` and never sent. Everything else (neutral
targets, possessed pawns) keeps the margin and the broadcast — those
genuinely need one agreed exec tick, because remote replicas run their
`onHit`.

Not broadcasting is load-bearing, not an optimisation: a broadcast op stamped
near-now arrives already-late at every client running ahead, and one late op
is exactly what pins the shared adaptive op margin at its cap (the hub's
losing-claim path learned that wound first — see the comment in
`handleMsg`). The reaction the shooter is waiting on rides the state lane,
which is where a hub-held body's truth lives anyway.

The local-only op still consumes a `seq` (globally unique ids keep
`exportPendingOps`' welcome hand-off sane; a joiner that receives one in the
pending list applies a no-op) but does not advance `lastExecTick` — the
monotonic floor orders the REPLICA-visible stream, and this op has no
replica life.

## What it buys

The shooter-visible loop for a shot at a creature loses the whole margin
(217–400 ms) plus the second resolution's coin flip. What remains is
one-way transit + one hub tick + the state lane (≤ 50 ms send interval +
jitter playout) — the lanes that were always going to be there.

## Alternatives rejected

- **Hub resolves, client's reqHit deduped.** Two independent raycasts against
  two different worlds produce different targets/points — there is no key to
  dedup on. And hub resolution aims at the hub's world, not the player's:
  every shot at a strafing target feels wrong by exactly the view lag.
- **Broadcast hub-held hits stamped at the hub's next tick.** Late-on-arrival
  at every run-ahead client → op-slack reports crater → the margin pins at
  its cap for the whole lobby. Measured as a hazard, not speculated.
- **Skip the op entirely and mutate mid-message.** Ops execute at tick
  boundaries; a mid-handleMsg mutation would fork the hub's own step
  determinism for a saving of one tick.

## Enforced by

`site/test/hit-once.test.ts` — one trigger edge in a MATCH: exactly one
round of damage on a zombie with zero hit ops broadcast; exactly one
broadcast hit op on a player target; a spoofed `source` drops. The suite
this closes over: `hit.test.ts` stays the solo content pin,
`match-world.test.ts` the raw-lane pin.
