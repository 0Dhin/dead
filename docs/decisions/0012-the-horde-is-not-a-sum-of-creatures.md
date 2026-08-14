# 0012 — The horde is not a sum of creatures: depth LOD and the attack budget

**Status:** accepted · 2026-08-12

## Context

[ADR 0009](0009-the-doll-hibernates.md) made a large horde affordable by
sleeping the standing doll of any creature far from a pawn, and
[ADR 0010](0010-creature-lod-is-distance-not-capability.md) established that
creature LOD keys on DISTANCE rather than on declared capabilities. Both hold.
Both are also, in the case that hurts most, completely inert.

The report was "when a horde is on us and they are all close it gets laggy."
Measured headless, 60 zombies packed into a crush about 3.5 m across:

| 60 zombies, packed | ms/tick |
|---|---|
| dolls awake (as shipped) | **91.7** |
| dolls hibernating | **2.7** |

The tick budget is 16.7 ms. The awake doll — 13 rigid bodies and 12 motored
joints — is **97 %** of a crush, and the same 60 creatures spread out on the
world's ring cost 4.1 ms. So it was never the count. It was the crowding.

## Why the existing LOD could not help

Two reasons, and the second is the interesting one.

**Distance is the wrong axis in a crush.** Every radius the policy owns
(`sleepDist` 20 m, `wakeDist` 16 m) is satisfied trivially when the mob is
standing on you. Distance says "keep all of them" at the precise moment
keeping all of them is unaffordable.

**And the veto had already fired anyway.** `askHibernate` took a `busy` flag,
and the zombie passed `busy: st.windup !== 0 || st.seen === 1` — "I have a
trail worth walking." A creature that can see you is busy; in a crush every
creature can see you. Measured: with the sleep radius dropped from 20 m to
1.5 m, **0 of 60 dolls even requested hibernation**, because all 60 had
`st.seen === 1`. The distance was never consulted at any setting. No amount of
tuning the radii could have reached this; the shape of the policy was wrong.

## Decision 1 — a doll also sleeps when it is HIDDEN, not just when it is far

A creature's doll is worth simulating when it is near enough to be looked at
**and** not standing behind other bodies. `CreatureLod` gains `hideRanks`, and
`askHibernate` sleeps on `far || hidden` under a hard `busy` veto:

- **far** — held off by a new soft `trail` flag, so a creature shot from
  across the map still wakes and walks over with a live body (ADR 0009's
  behaviour, preserved).
- **hidden** — `ranksAhead >= hideRanks`. This one ignores `trail` on
  purpose: hunting you is the state a crush is permanently in, and vetoing on
  it is what switched the LOD off in the only case that needed it.

Depth is the right question because it is the **visible** one. A creature
behind two other bodies cannot be seen, whatever its distance, so nothing it
does with a physical doll reaches the screen.

The count is free. The sight ray (ADR 0008's descendant — a chest-height LOS
probe that steps past dynamic hits because only static geometry is cover) was
already walking exactly those bodies. It just never counted them.

Both rules carry hysteresis, for the same reason: ranks shuffle every tick,
and a doll that strobes costs more than either state and looks worse than
both. The depth threshold eases down by one while asleep — **clamped at 1**,
because at `hideRanks: 1` the eased threshold is 0, `ranksAhead >= 0` is true
of everything, and a doll that fell asleep could never wake. The sweep that
chose the shipped value found that bug.

## Decision 2 — the horde has an attack budget

The same crush measured **8 of 60 winding up simultaneously**. Every strike
telegraphs for 0.4 s; eight simultaneous telegraphs are a wall, not a warning.

`claimAttack`/`holdAttack` in the creatures kit cap how many creatures may be
**mid-strike at once**. The distinction matters and the first implementation
got it wrong: capping *starts per tick* sounds equivalent and is not, because
a 24-tick windup lets 24 ticks' worth of starts be in the air together. It
capped nothing — a budget of 2 measured 12 concurrent.

So a creature already swinging declares itself every tick, and one that wants
to start claims against last tick's completed total. It must declare **before
any early return** in its tick — a knockdown cancels a swipe and bails, a
crash bails, a strided think bails, and every uncounted swing lets an extra
attacker in. That is how a cap of 2 measured 3.

This does not change difficulty: a token is held for the windup while the
swinger's own cooldown is ~150 ticks, so the crowd's natural rate sits well
under the ceiling and total damage is unchanged. The strikes simply stop
arriving in a clump.

## Decision 3 — approach on a slot, not in single file

Walking straight at a target is what makes a crowd queue: everyone takes the
same line, the mob stacks into a wedge on one side, and the ranks behind shove
the front rank's back. Each creature now swings its approach tangentially by a
slot fixed for its life (its entity id through the golden-ratio fraction, the
same irrational stride `world.ts` spreads its horde morphs with), easing out
over the last few metres so the ring closes instead of orbiting.

This is a feel decision that pays rent twice: a crowd that flows around you is
also a crowd that interpenetrates less, and interpenetration is what makes
every proximity query in a pile expensive.

## Consequence — the crowd query stops seeing sleeping dolls

Falling out of the measurement: each 0.9 m crowd-separation query was handing
back **481 candidate colliders**, 58,300 WASM→JS callbacks per tick, because
every awake doll puts 13 more colliders in the pile — and `crowdSep` discards
all of them (`n.ref.part !== 'body'`) after paying to build each one.

`world.nearby` now passes Rapier a `filterGroups` mask, so colliders that
collide with **nothing** are dropped in the broadphase before they cross back
into JS. That is exactly the set of parts of an upright standing doll, which
are ghosted and ray-invisible for the same reason: they are not physically
there, so no proximity sense should ever have reported them. The JS `ghosted`
test in `nearby` was already trying to say so, one WASM round trip too late.

481.5 → 38.1 candidates per query.

## Results

60 zombies packed into a 3.5 m crush, headless:

| | ms/tick |
|---|---|
| before | 91.7 |
| + masked proximity query | 73.5 |
| + depth LOD, attack budget, slots | **14.7** |

**6.3×**, and under the 16.7 ms budget. 9 of 60 dolls stay awake instead of
60; 2 strikes are in the air instead of 8. The world at rest is unchanged
(100 zombies, nobody near them: 4.2 ms/tick).

## The generalization worth keeping

A horde is not a sum of creatures. Some policies genuinely cannot be decided
by an individual — how many of us may swing at once, which of us is worth
simulating given what the others are doing — and those belong to the pack, in
`content/creatures/kit.ts`, beside the per-creature LOD policy ADR 0010 put
there. What stays individual is anything a creature could answer alone.

Pinned by `site/test/horde.test.ts`.
