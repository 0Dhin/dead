# 0036 — A wave is a quota and a clear, and a death is reported

**Status:** accepted, 2026-08-19. Branch `dev`. `content/creatures/waves.ts`,
read by `content/creatures/director/entity.ts` and written by both zombie
brains, pinned by `site/test/waves.test.ts`.

**Supersedes** the population half of [0012](0012-the-horde-is-not-a-sum-of-creatures.md)
and the maintenance half of the Director described in `docs/horde.md` phase 2.
The LOD, the sectors, the attack budget and the pacing state machine are
untouched.

## Context

The Director maintained a POPULATION. `target` was a quota it filled around the
team, bounded by what the ground could hold (`nominalPop`), and the pacing
machine decided how fast bodies arrived. That is L4D's shape and it is a good
one: a crowd that is a property of where you are standing.

It has no on-ramp and no off-ramp. The first ten seconds are the full intensity
of minute ten, there is no moment the map is empty, and nothing ever ends — so
there is nothing to be good at and nothing to survive. The wave is the classic
answer: a discrete round with a quota, a clear, and a breather.

**This reverses a stated design, and the reversal shipped with no ADR.** The
only record was a tombstone comment inside a deleted test. That is the gap this
document closes; what follows is also the correction of three defects the
original implementation carried, each of which was reproduced before it was
fixed.

## Decision

### A wave is a quota, and the clear is a census

`WAVE_VARIANTS[].count(wave)` is a **pure function of the wave number** — no
state, no rng — so every replica and the hub agree by construction without
anything being replicated. `buildWaveQueue` round-robins the variants so a wave
reads as a mix from its first body rather than arriving as a second act.

A wave is over when **its queue is empty and the map is empty**. Deliberately a
census of bodies present, not a tally of bodies killed: a tally cannot clear a
wave whose last body walked off the edge of the band, and a wave that cannot
clear is a game that has ended without saying so.

The consequence is a rule worth stating plainly, because it is a design
position and not an accident:

> **Surviving a round advances it. Killing pays for it.**

Run away and the wave still turns over; you simply score nothing.

### A death is REPORTED, never inferred

The original scored kills by watching `ctx.entityIds(def).length` fall between
ticks. A script cannot read another entity's state, so this looked like the
only available signal.

It is not a death signal. **Six** things remove a wave body and only two are
deaths — a corpse finishing its fade, a variant corpse despawning, a *downed*
body retiring past the band, a live walker retiring past the band, and the
stale-trail retirement on each brain. Every one paid full points.

Measured on the shipped build: a pawn teleported 500 m every 400 ticks, firing
**zero shots**, reached **wave 9 with 2,310 points** and 217 bodies spawned —
the entire cumulative quota, walked away from and paid for. Driving the truck
through a pack and not stopping did the same. The Director's own comment called
this "a corner the approximation can absorb"; it was the dominant strategy.

It also paid **late** and **twice differently**: points landed when the corpse
despawned, measured at 454 ticks (7.57 s) after the shot for a base zombie and
~5 s for a variant, so the two body families scored on different clocks and the
last kill of a wave delayed the clear by the same amount.

So the creature says so. A creature knows perfectly well that it died — it is
the code that sets its own health to 0 — and `reportDeath` is called on that
0-crossing, the same edge that already triggers the death animation and the
crash. The Director drains the ledger.

### The ledger is world-keyed content state, not a framework lane

The obvious reading is that this needs a new engine capability: an event lane, a
death signal, something replicated. **It does not**, and the precedent was
already in the file next door.

`content/creatures/kit.ts`'s attack budget solves the identical problem — world
state no single creature owns — with a `WeakMap` keyed on `ctx.worldKey`
([ADR 0027](0027-world-scoped-content-services-key-on-worldkey.md)). The bench builds worlds
back-to-back and a multi-room host runs several at once, so a module global
would couple their scores through nothing but module identity; a world key
gives each world its own and lets a dead world's ledger go with it.

Both ends of the report run on whoever owns the entities — the hub in a match,
the client in solo — so both ends see the same deaths **without anything
crossing the wire**. The store is an array indexed by variant, never an iterated
map, so no ordering exists to disagree about. It is not `ctx.state`, so it never
enters the world hash.

### It lives in `content/creatures/waves.ts`

Not in `kit.ts`, where it was originally appended — at module-scope indentation,
having mangled the closing brace of the function above it. `kit.ts` is the
horde's *behaviour* library: LOD, budgets, sectors, the questions a single
creature asks about itself. A round is a fact about the **match**. A category
module beside the folders is the sanctioned shape for sharing between them (P3),
and `zombie-brain.ts` was already there as precedent.

## Consequences

**A gate and its first body are now the same expression.** The ramps read
`wave >= 5 ? Math.floor((wave - 4) * 0.6) : 0`, and `Math.floor(0.6)` is 0 — so
the tank's gate said wave 5 and the first tank walked in on wave 6. The super
was worse: `Math.floor(0.4)` and `Math.floor(0.8)` are both 0, so waves 10 and
11 evaluated the guard, passed it, and produced nothing. `rampFrom(first, per,
cap)` makes them one fact.

**`?horde=N` is a CEILING now, not a count**, and the docs that call it a
population (`docs/performance.md`, `docs/horde.md`) describe a sweep tool that
no longer reaches those numbers — the quota saturates at 61 bodies whatever
`target` says. `Math.max(1, target)` also had to be forced at the hard cap:
`target` is reachable at 0 (`?horde=0`), and `0 >= 0` locked the whole system at
wave 1 forever with the HUD still painting a round card over a dead game.

**Every wave past 17 is the same fight.** All four counts saturate; there is no
win state and no escalation left except the pacing machine. That is a known
limit, not an oversight — but it is where the next work on this goes.

**A straggler can hold a wave open.** The clear needs an empty map, so one body
stuck somewhere unreachable stalls the round. The band retirement is what
resolves it today, which is the same mechanism that used to pay phantom points —
now that it pays nothing, it is purely a release valve.

**Wave and points are still solo-only.** The Director is `hubDriven`, so a
client's copy stops ticking the moment the hub claims it, and script state ships
once at welcome. Every client in a match reads a frozen number. This ADR does
not fix that; `content/ui/hud/wave.view.ts` documents it and the readout is
suppressed rather than left to paint a lie.
