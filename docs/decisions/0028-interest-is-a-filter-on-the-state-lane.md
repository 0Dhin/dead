# 0028 — Interest is a filter on the state lane, never on the op lane

**Status:** accepted, 2026-08-16
**Where:** the per-client filter + hysteresis in `packages/server/src/hub.ts`
(the snapshot lane), `encodeStatePacketFor` + the quantized-single part codec
(`packages/engine/src/net/state.ts`, protocol v8), the full-part read
`collectEntityStateFull` (`packages/engine/src/sim/world.ts`), and the
stale-stream freeze + motor-hold cache in `deriveRemoteState` (same file)
**Pinned by:** `packages/server/test/interest.test.ts`,
`packages/engine/test/state-quant.test.ts` (the codec, including the
big-entity cases), `site/test/match-world.test.ts` (the shipped world in a
two-player match), `site/test/horde-online.test.ts` (the replica taxes),
`site/test/predict-online.test.ts` (the exact-class guard),
`site/test/horde-net-bench.test.ts` (the instrument, opt-in)

## The problem

Match mode had no interest management: one snapshot encode, fanned identically
to every client, every awake entity, ~20 Hz (`hub.ts` — one `encodeStatePacket`,
`for (const c of clients) c.send(bytes)`). The horde made that a wall three
ways at once:

- **bytes** — 741 B per awake zombie, 65 B hibernating (after the settled-tail
  trim), × the whole population × every client, wherever they stand;
- **client wasm** — every replica re-held all 12 doll joints of every
  remote-held zombie every tick (~30 wasm calls each) and re-placed puppets
  whose stream had not moved, at any distance, hibernating or not;
- **structure** — phase 6 of docs/horde.md deliberately waited for this ADR.

## The decision, in six clauses

**1. Ops are never filtered.** Spawn, despawn, claim, possession, hit, detach
reach every client always. Existence, count, death and dismemberment stay
globally consistent; only the 20 Hz state lane is per-client. A filtered
client's replica of an out-of-interest zombie is *stale*, never *wrong about
what exists*.

**2. Collect once, encode per client.** `collectOwnedStates` keeps its single
pass of wasm reads per snapshot tick. The hub then filters that one array per
client and encodes bytes per client (`encodeStatePacketFor`). The wasm reads
are the cost worth deduplicating; byte-encoding a filtered list is cheap JS,
and clients are few while the world is large.

**3. Relevance is distance from the client's pawn** — root part position
(`parts[0].pos`, which the trim never drops) against the pawn's live position.
Always relevant regardless of distance: every client's pawn (a distant player
must not freeze) and anything possessed by anyone (vehicles with drivers).
Spectators and pawnless clients get everything — the safe default. Interest is
a property of ONE VIEWER; sim LOD (hibernation) is a property of the world.
They cooperate — a hibernating out-of-interest zombie costs zero bytes — but
neither implies the other.

**4. Hysteresis, and the rule the radii obey: IN ENCLOSES THE POPULATION
BAND.** Enter at `INTEREST_IN` 100 m, drop at `INTEREST_OUT` 115 m; the gap
is per-body hysteresis. The first guess (60/72 — "outside the fog, inside the
spawn ring") sat INSIDE the horde's own 52–95 m band, and the net bench
measured what that does: nearly every body lives at the boundary, each
crossing costs a full corrective + a wake + a placement runway + a re-park,
and the mirrors ran 65 % WORSE than no filtering at all. Enclosing the band
(hordeBand ≈ 95 m at the shipped 100) streams a client's own horde
uninterrupted and filters the hordes around OTHER players — measured at two
clients 170 m apart: wire −32 % (exactly own-half plus the pawn floor), hub
flat, mirrors −7 %, no churn. The band grows as √population, so a world that
raises its match population past ~200 must pass matched radii through
`HubConfig.interest` — the hub cannot know a world's population policy.
Per-client membership lives on the hub's `Client`, never in the sim.

**5. Out of interest is FREEZE, never despawn.** The replica keeps the entity
at its last pose; after `STREAM_STALE_TICKS` without a packet its parts are
put to sleep client-side (the stale-stream freeze in `deriveRemoteState`), so
it stops paying solver, joint-hold and interpolation cost. One mechanism
serves both causes of silence — "hibernating, between packets" and "filtered
out of interest". Re-entering interest, the stream resumes and the existing
>2 m teleport classifier turns the catch-up into a snap instead of a streak.

**6. The trim's invariant survives per-client delivery.** The settled-tail
trim assumes "the receiver has certainly already seen the pose this part
settled at" — true when everyone gets every packet, FALSE per client under
interest. So the hub tracks, per client per entity, whether a full-part state
has been delivered since the entity last entered that client's interest, and
the first packet after entry carries the UNTRIMMED part list
(`collectEntityStateFull`) exactly once. Late joiners are already whole:
`handleHello` ships `exportState()`, every pose included.

## The quantized single part (protocol v8)

The hibernating horde's dominant wire case is ONE streamed part — the walking
capsule — at 67 B. v6 quantization is not un-learned (`state.ts` carries the
post-mortem: re-seating a JOINTED, MOTORED 13-part assembly millimetres into
constraint violation pumped the joints to 1e9 m error banks); the retreat to
exact f32 stays the rule for every multi-part list. The single-part case is
different by construction — the streamed capsule sits in no joint — so v8
tags the encoding per entity: `exact` (mandatory for >1 part) or
`quantized-single` (pos 3×u16 at 1 cm over ±320 m, rot smallest-three in 32
bits, velocities as flagged u8×3 that drop entirely when zero). ~67 → ~32 B.
Fallbacks that keep it honest: a position outside the u16 domain rides exact;
each client's OWN pawn always rides exact (the predictor reconciles against
its snapshot — quantization there would be a permanent 1 cm rubber-band);
anything multi-part rides exact by construction.

**Where the tag rides, and the outage that decided it.** The first cut packed
the flag into the HIGH BIT of a one-byte part count. The shipped world has
scenery assemblies of 153, 111 and 34 parts, and 153 is `0b10011001` — bit 7
set by the count itself. Every decoder read that entity as "one quantized
part", ran off the end of the packet and threw, killing the snapshot lane for
every client in the match: players joined normally (the op lane is JSON and
was untouched) and then nothing moved, no creature stirred, and shots
produced no visible reaction. The count is now a **u16 carrying nothing but
the count**, with the encoding as its own byte written only where it can
apply. That also closes the latent half of the same bug, which predates v8
entirely: a >255-part entity silently wrapped its u8 and corrupted the stream
identically. Pinned by the big-entity cases in
`engine/test/state-quant.test.ts` and end-to-end by
`site/test/match-world.test.ts`. The lesson worth keeping is not about bit
packing: every online test in the repo built a TOY world, so no test had ever
streamed an entity shape the shipped world actually contains.

## What was considered and declined

- **Per-client `collectOwnedStates`** — N× the wasm reads for no information
  gain. Declined for clause 2.
- **A shared base packet + per-client mask** — saves re-encoding bytes at the
  cost of a second wire format and a masked decoder; the encode is not the
  cost. Declined.
- **Despawning out-of-interest replicas** — cheaper still, but ops would then
  need filtering too (a despawned replica must not apply a `detach` for a
  joint it no longer has), which breaks clause 1's consistency guarantee and
  the late-join/save story. Declined.
- **Filtering by the sim's own LOD state** (stream only non-hibernating) —
  couples a viewer-relative decision to world state; a hibernating body
  BESIDE you must still stream its 65 B (you can see it breathe). Declined.
