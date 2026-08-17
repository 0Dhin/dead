# 0031 — The contact lane, and the visible reload

**Status:** accepted · 2026-08-16 · rides protocol v9 (no wire-format change)
· follows [0030](0030-input-timing-adapts-to-the-measured-connection.md)

Two polish decisions with one theme: **the bodies and gestures players
actually look at deserve more of the wire than the ones they don't.**

## 1 · The contact lane: pawns stream at tick rate

The state lane runs at 20 Hz for everything, sized for a horde of hundreds.
But a remote PLAYER is not a horde body — it is the thing you stand beside,
shove, follow, and fight around, and at 20 Hz it wears three ticks of sample
age plus a full send interval of puppet interpolation latency.

The hub now streams **other clients' pawns and possessed entities every
tick** (`PAWN_SEND_INTERVAL_TICKS`, `HubConfig.pawnRate`, `false` to
disable) between the regular snapshots. Three properties made this nearly
free to build:

- **The wire format doesn't change.** A packet is a packet; the cadence is
  the hub's choice per tick. Old decoding, old jitter buffer, no bump.
- **The puppet interpolates over the ACTUAL sample gap** (`deriveRemoteState`
  reads its track's tick span), so faster samples automatically shrink the
  deliberate one-interval latency from ~3 ticks toward ~1. Nothing to
  retune.
- **The always-relevant set already exists** (interest never filters pawns),
  which is also what keeps the settled-tail trim's "receiver saw every
  settle" assumption true on this lane.

What deliberately does NOT ride it: the receiving client's own pawn (the
predictor's reconcile cadence stays at 20 Hz — its corrections already
measure zero under ADR 0030) and its own possessions (`reconcileHeld`
likewise), and the world (the horde must never graduate to 60 Hz by
accident). A lone client gets no lane at all. Cost: ~30 KiB/s per remote
pawn per client — bounded by the player cap, not by world population.

Pinned by `packages/server/test/pawn-lane.test.ts`: a remote pawn arrives at
~tick rate, your own pawn and a crate never ride the lane, a lone client
sends nothing extra, `pawnRate: false` restores the old wire.

## 2 · The visible reload: an item's replicated flags reach its derive path

A teammate's reload was **audible and invisible** — the action lane carries
the mag click everywhere, but the reload POSE is a pure function of the
magazine countdown, which is script state, which never rides the wire. The
deagle's own comment called the fix: "a way to read the item's OWN
replicated flags."

That is now a seam, shaped to stay safe:

- The holder's script streams a **RELOAD level on the gun's own animFlags**
  (`WeaponFlags.RELOAD`, set beside the flashlight latch — same trick, same
  lane, nothing new on the wire).
- `applyDerivedPlacements` hands the item its own replicated flags via
  **`WielderCtx.itemFlags`** — present ONLY on the derive path. Deliberately
  NOT a `Ctx` read capability: replicated lanes land at wire-arrival ticks,
  which differ per replica, and a neutral script's sim state reading them
  would desync. Confined to the derive call, whose output is a
  non-holder-only pin the streams already own.
- The guns ease a derive-side weight toward the flag
  (`kit.remoteReloadWeight`), banked in the replica's script-state bag — the
  same scratchpad the derive-side aim ease already uses, and never touched
  on the holder, so holder state, hashes, and goldens are unreachable by
  construction. The ramp-out trails the holder's anticipatory one by ≤ 8
  ticks; on a body across the room that reads as nothing.

The rig needs no work: the hands already chase the gun's pinned body, so
when the derived gun swings to the magwell, the arms follow.

### The bug the test found: a claim can outrun its spawn

Driving the real route (spawn a gun → auto-pickup → reload) exposed a
LATENT race, silent since v7: clients simulate AHEAD of the hub clock, so a
script reacting to a spawn op the moment it applies — the auto-pickup of a
just-dropped gun — sends its `reqClaim` ticks before the hub applies that
same spawn. The hub's `!ent` guard dropped it silently, and
`takeAuthority`'s optimistic latch is one-shot, so the replica held a
phantom the hub never confirmed (and stopped applying the gun's stream —
permanently). ADR 0030's honest input lead makes the race *guaranteed* for
spawn-then-take flows at any RTT.

Fix, in the hub's `reqClaim`: an unknown id that matches a spawn still in
the pending op list — **owned by the requester** — gets its claim scheduled
just behind that spawn. The owner gate is the security half: nobody may
pre-claim an entity another client is spawning. Pinned by the remote-reload
test's wield-pair vacuity guard, which fails without it.

## Alternatives rejected

- **60 Hz for everything.** The horde bench exists because the state lane
  was measured at 85 KiB/s per client; tripling it buys nothing a player
  looks at.
- **Capsule-only fast packets.** Mixing per-part cadences inside one puppet
  track corrupts the prev→curr segments; whole-entity samples or nothing.
- **Replicating the magazine countdown (script state on the wire).** A
  whole replication lane for one gesture; the flag + eased weight is the
  established pattern (the flashlight) and costs zero new bytes.
- **A `Ctx` getter for own replicated lanes.** The desync foot-gun above —
  the capability would be one `if` away from a neutral script's sim state.

## Enforced by

`packages/server/test/pawn-lane.test.ts` · `site/test/reload-remote.test.ts`
(the full online route: auto-pickup over the claim-race fix, the flag's
round trip, the derive weight, the pose leaving and returning to carry).

## Not verified

The FEEL on real hardware — the tighter remote contact and the remote
reload have not been watched in a live two-tab match. The contact lane's
bandwidth on a weak link is also unmeasured (the horde-net bench predates
it); `pawnRate` is the dial if it hurts.
