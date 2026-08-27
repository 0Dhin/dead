# 0060 — A corpse leaves the solver

**Status: ACCEPTED** (2026-08-27). Policy and clock in
`content/creatures/corpse.ts`; the tiers in `content/creatures/zombie-brain.ts`;
the census fix in `content/creatures/director/entity.ts`; the two render gates
in `packages/client/src/render/` (`rig.ts` `isFading`, `avatar-crowd.ts`,
`avatar.ts`). Pinned by `site/test/corpse.test.ts`,
`site/test/director.test.ts` and `site/test/avatar-crowd.test.ts`; measured by
the new `corpses` scene in `site/test/horde-bench.test.ts`.

**Measured, same sitting** (node, `HORDE_BENCH=1 HORDE_SCENE=corpses`; browser
≈ 0.6×):

| N corpses | before | after | at the same window |
|---|---|---|---|
| 40 | 7.48 ms | 2.52 ms | `HORDE_WARMUP=120` — mid-settle, the only steady state the old code had |
| 120 | 23.57 | 15.72 | ” |
| 300 | 59.36 | 44.30 | ” |
| 40 | — | **0.23–0.26 ms** | the scene's own warmup (600), i.e. frozen |
| 120 | — | **0.34–0.35** | ” |
| 300 | — | **0.39–0.44** | ” (150 held by `CORPSE_CAP`) |

The "before" column has no steady-state row because there was no steady state:
at `CORPSE_LINGER` 90 the whole field had despawned before tick 600. `rest`,
`crush` and `driving` are unchanged, same-machine and inside their own run-to-run
spread (crush-240 6.51 → 6.28, rest-800 7.72 → 7.28, driving-200 5.05–6.05
against a baseline 5.21–5.33). None of them enters the corpse tiers — all three
report `rag: 0`.

## The wall

The report was "the zombies fade away too fast, we want bodies to pile up".
The fade was 1.5 s of linger and a 96-tick dissolve, with a comment explaining
that 5 s "hid the fade unless you stared". True, and not why it had to be
short. A scratch bench, packing N bodies round a pinned pawn and measuring
after they settled:

| body | µs/tick |
|---|---|
| hibernating zombie (ADR 0009) | ~19 |
| zombie in a live crush | 31–60 |
| **settled corpse** | **210–292** |

**A corpse was the most expensive body in the game** — 8× a zombie actively
crushing you, ~12× a hibernating one — and 120 of them read 31 ms/tick, twice
the whole budget, from bodies doing nothing. The short linger was not a
framing choice; it was the only thing keeping that off the frame.

The cause, probed directly: **0 of 560 corpse parts were asleep.** This is ADR
0048's trailer lattice exactly ("all 34 parts awake at 1–6.5 cm/s,
indefinitely") — a 13-part jointed ragdoll lying on the ground rings below the
sleep threshold forever, and nothing in the script is waking it. `mode === 1`
also blocks the hibernate grant (ADR 0009), and the dead branch of the brain
`return`s before the phantom decision (ADR 0047) is ever reached, so a corpse
was the one body in the world that no LOD could touch.

`parkAssembly`'s gesture does not rescue it. Sleeping the parts by hand and
re-asserting on a slow clock — 10 ticks, 30 ticks — measured **no better than
not sleeping at all**; the ring wakes them inside one tick. A re-sleep on
EVERY tick did hold all 560 parts asleep, and still cost 104 µs, because 42
wasm writes per corpse per tick is its own bill. A corpse cannot be made cheap
inside the solver.

## Decision

**A settled corpse goes phantom** (ADR 0047: fixed-type, colliderless, a free
transform holder) and its brain switches to a fast path that does not call
`driveDoll` at all. Four tiers, in `content/creatures/corpse.ts`:

1. **Falling** — full ragdoll and behaviour stack, already bounded by the
   tumble budget (`kit.ts`).
2. **Solid** (`CORPSE_SOLID`, 3 s) — settled, still dynamic. This is what makes
   a pile a pile: the next body to drop lands on this one instead of through
   it. Bounded by `CORPSE_SOLID_MAX` (12), oldest frozen first, because a truck
   through a pack makes seven bodies on one tick and a kill rate is not a
   promise.
3. **Frozen** — phantom, pose locked where it settled. **1.3–3.7 µs.**
4. **Retiring** — dissolving, then despawned, chosen by `CORPSE_CAP` (150),
   FARTHEST first.

`CORPSE_LINGER` goes 90 → **2700** (45 s), which is the change that was asked
for and which tier 3 is what pays for.

**The quality this does not cost is the part worth stating.** A frozen corpse
is still shot: `onHit` already promotes a phantom inline, and clearing the
freeze latch beside it hands the body back to the ordinary doll driver, so the
impulse lands on a real ragdoll which then re-settles and re-freezes. It is
still bowled by a runaway: the heavy-index promote is ADR 0047's own rule, run
here on a 4-tick stride. Neither is new machinery — both already existed and
neither had ever been reachable from the dead branch.

**A thaw is held.** The first cut flipped the same body on every stride as a
truck came in — thaw, re-freeze the very next tick, all the way to contact —
because the corpse was still at rest and still past its window, so nothing had
changed by the time the freeze gate ran again. `CORPSE_THAW_HOLD` (2 s) is
hysteresis in TIME, where ADR 0047's walkers use distance: a corpse cannot
move, so a band around it is never crossed, and what varies is the speed of
whatever came to disturb it. Re-armed on the same stride for as long as the
mover is still there, so an approach is one flip. `corpse.test.ts` counts them.

**Eviction moves the CLOCK, not the linger.** Over the cap, one corpse a tick
sets `gone` forward to the start of the fade. That is why there is still one
`CORPSE_LINGER` for both halves to read: the view's `fadeAt` needs no new
field and no second contract to drift from, and nothing ever pops — the body
dissolves on exactly the curve it always did. The pick is the farthest lying
corpse, so the removal is behind you, which is also where ADR 0040's
wall-clocked replica fade is least able to get it wrong.

## What a longer linger broke, and had to be fixed with it

Three things were correct at 1.5 s and wrong at 45, and none of them is in the
corpse code:

- **The Director counted corpses as alive.** `waveAlive` is
  `ctx.entityIds(def).length`, which gates the hard population cap and the
  wave clear. At 150 corpses against a target of 30, nothing would ever spawn
  again and the wave counter would sit at 1 over a plaza full of bodies. It
  reads the corpse ledger now — the Director sees ids and bodies, and "am I
  dead" is script state, which never leaves the entity that owns it (S4). The
  sector occupancy census skips them for the same reason: the dead hold no
  ground.
- **The crowd tier dropped any corpse to prims.** `avatar-crowd.ts` skipped
  `gone > 0`, which goes true the tick a body LANDS — so a pile would have
  been drawn as prim boxes for its whole 45 s. The honest question is "is it
  dissolving", and only the fade driver can answer it; `rig.isFading` records
  it during the pass that already calls the driver.
- **Corpses competed for the 32 hero avatar slots on distance alone**, so a
  body at your feet took a skin from the one walking at you. Penalised
  (`AVATAR_DEAD_PENALTY`, half the off-screen penalty) rather than excluded, so
  a quiet field still dresses its dead.

## Alternatives rejected

- **A shorter fade, or a slower one.** What was asked for. It is a fade
  length; the problem was a solver bill, and no fade curve makes 120 bodies
  cost 31 ms less.
- **Hand-sleeping the parts** (ADR 0048's `parkAssembly`). Measured, twice,
  above. The corpse's ring is faster than the trailer's.
- **The `freeze` op** (fixed type, colliders KEPT) would let a truck collide
  with a frozen corpse without a promote, and let bodies stack forever. It is
  not exposed to scripts, so it is an engine capability rather than a content
  change, and the promote path already covers the case it would buy. Worth
  revisiting if corpse-on-corpse stacking past 3 s ever reads as missing.
- **Re-gating the retirement clock on rest.** The counter deliberately only
  gates at zero, so a corpse shunted at second 40 does not restart its whole
  linger. The FREEZE needs a real answer instead, which is why `atRest` is a
  function rather than a side effect of `retire`.

## The stated approximation

A frozen corpse does not collide, so a body landing on one more than
`CORPSE_SOLID` after it settled clips through rather than stacking. Bounded by
the window: bodies dropping in the same moment — which is every pile a player
actually makes — are all in tier 2 together. ADR 0040's replica caveat widens
with the linger for the same reason it was acceptable there: the end state is
where the body was heading anyway, and the despawn op still ends things at the
hub's exact tick everywhere. Multiplayer is parked (ADR 0053) and
`corpse-remote.test.ts` is green.
