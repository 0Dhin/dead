# 0102 — A sandbox is a map, not a ring

**Status:** accepted, 2026-09-03 (branch `dhin`). Content:
`content/modes/sandbox.ts` (the field is rewritten), `modes/kit.ts` (the
`reach` argument, the horde rungs), `modes/kit.view.ts` (`MODE_HORDE`, the
labels), `modes/survival.ts` (signature), `creatures/kit.ts` (`bandRadius`),
`creatures/zombie-brain.ts` (reads it through `bandRadiusOf`),
`world/world.ts` (`populatedReach`), `ui/settings/schema.view.ts` (the
Gameplay row). Site: `main.ts` (the remembered horde), and the studio's
`world/layers.ts` draws the field rather than a circle. **A CONTENT re-stamp
was needed** — `32618a7cc9bc5115`. `site/test/modes.test.ts` is rewritten
around the new properties; `ui-settings.test.ts` pins the conditional row.
Extends [ADR 0042](0042-a-game-mode-declares-its-world-and-its-hud.md) and
sits on the bowl [ADR 0094](0094-the-ground-is-a-recipe-not-a-mesh.md) built.

## Context

Sandbox is the repo's only live performance instrument and its only free-roam
mode, and it had not been looked at since the world became a 512 m bowl.
Measured against the shipped recipe rather than read off its comments:

1. **The field was a ring four metres wide.** Pack centres were placed between
   `R_IN + PACK_SPREAD` = 29.5 m and `fieldRadius(rest) − PACK_SPREAD`, which
   at the shipped `horde=100` is 33.7 m. Below about 130 bodies the outer
   radius falls *under* the inner one and the `Math.max` clamp puts every pack
   on one circle: `horde=50` placed three packs on a single 29.5 m ring. The
   file's own header spent twelve lines defending a √n law whose effect at the
   shipped default was a four-metre annulus.

2. **It covered 2.8% of the map.** Sampled at 4 m over the real recipe, 82–100%
   of every radius band is shallow enough to stand on — about 15.7 ha inside
   r=224. The field held 0.43 ha of it, all of it at the plaza. Even at
   `horde=400` it reached 14.6%.

3. **Anything spread wider would have deleted itself.** Every body carried
   `band: total`, which the brain turns into `hordeBand(total)` =
   `max(95, 6.72·√n)` metres of self-retirement radius from the nearest pawn —
   and sandbox has no Director to replace what retires. Scattering `horde=100`
   over the bowl keeps **eighteen** bodies; `horde=400` keeps 144. Reaching the
   rim through the population channel would have meant claiming a population of
   1112.

4. **Three of the four zombies had never appeared in it.** `seedSandbox`
   spawned the string `'zombie'` twice and nothing else, in the one mode where
   you can walk up to a thing and look at it.

5. **No powerup could ever drop.** The roll is gated `wave < 3 → return` and
   sandbox passed no `wave`, so every body was wave 1 forever.

6. **The world already had an opinion about where a crowd belongs** —
   `sectorPop`, 16 m sectors inside 128 m districts at a ×0.15–1.75 district
   mood — and the mode had never asked. Over the bowl it predicts 372 bodies
   inside r=128 and 1474 out to the rim.

## Decision

### The retirement radius is a radius

`HordeSpawnParams` gains `bandRadius`, and the brain resolves through one
`bandRadiusOf(params)` instead of three cases inline. The director knows a
population and nothing else, and `hordeBand` is exactly the function that turns
that into a radius; a mode that places a fixed field over a whole map is in the
opposite position — it knows how far its field reaches and the population is
whatever fits. Two callers, two honest inputs, one meaning. This landed first,
because until it did every placement change was invisible.

### The field is a density-driven scatter

Candidate pack sites on a jittered 15 m grid over the whole map — the shape
`scatter.ts` plants trees with — scored by `sectorPop`, taken in score order
until the count is spent. Off the spawn circle, out of the shells, off ground
steeper than the scatter's own 0.42. The slope comes from finite differences on
the `groundAt` the world already hands over, so the mode still may not go and
look at the map; where the map ENDS is handed over too, as a fifth `reach`
argument, from `populatedReach(TERRAIN)`.

Two terms sit beside the density and both were found by measuring:

- **`SITE_NOISE`**, because `sectorPop` quantises to integers and a district
  would otherwise switch on and off as a block, putting hard seams at 128 m.
- **`NEAR_PULL`**, because the ground the plaza sits on is the *quietest in the
  world* — three of its four districts are below the mid mood and one is at the
  0.15 floor. Scored on density and area alone, `horde=100` put four bodies
  between 32 m and 128 m and sixty-six past 128: you spawn, and the horde is
  somewhere you cannot see. A term falling linearly to zero at `reach` fixes
  that without re-centring anything, and gives the count a shape worth having —
  a small horde is lively where you are and thins with distance, a big one
  fills the map outward from you.

**Pack size is rolled and biased small** (`1 + ⌊h²·9⌋`: mean 3.56, and **a
third of sites are one body walking alone**), which is the whole of "sometimes
sparse, sometimes grouped". A fixed seven — what this was — makes every group
the same group.

⚠ **The old law is gone and cannot come back.** "A bigger horde is a bigger
world rather than a denser one" needs an unbounded plane; the map is fixed, so a
bigger horde is a denser one, uniformly. That is a cleaner confound than the
annulus it replaces (whose density ran 0.031/m² at 100 and 0.017 at 800) but it
is still a confound. Read a `?horde` sweep as "this many bodies over THIS map".

### The mix is over area, not over time

A `MIX` table of pack kinds — a lead variant, how many of it, a cap, and a
minimum radius from the spawn. Tinies come in twos and threes inside an ordinary
pack, which is `waves.ts`'s own argument ("the fast ones arrive in pairs or they
read as one stray rather than a change in the fight"). Tanks and supers lead and
stand nearly alone, and never inside `ELITE_KEEP` = 60 m, so the first elite is
always outside the lot you start in.

Measured at `horde=400`: **72 / 23 / 5 / 1**. A late survival wave is 66/20/10/5,
and the two elites land deliberately below it: a wave's ten percent tanks arrive
over a minute and are gone, where ten percent of a static field is forty tanks
standing on the map at once, one every sixty metres. A mix over AREA and a mix
over TIME are not the same quantity even when they are written with the same
four numbers.

Bodies are `SANDBOX_WAVE = 3` — a decision now instead of an accident. Three is
the first round that drops powerups, it is inside the zombie's `LETHAL_UNTIL` 6
so the one-tap headshot is still the shipped feel, and `waveHealth` at 3 is +8%.

### The horde size is a Gameplay row, not a Graphics one

`content/world/quality.view.ts` opens by naming this case: *a preset is
RENDER-ONLY*, two clients on different presets running different sim numbers is
a desync that surfaces as a divergent world minutes later rather than as an
error, and `?horde=N` is "deliberately not here". So the row sits under the
mode picker it belongs to, conditional on a mode DECLARING it (`MODE_HORDE`) —
survival reads the same number as a ceiling its early waves never reach, so a
player moving it there would see nothing happen and correctly call the setting
broken.

It reloads, for the mode row's reason: a population is decided once, before
`createApp` has built anything. Rungs are `None / 50 / 100 / 200 / 400 / 800`.
Zero is a rung because an empty map is how you look at the landscape, and
`?horde=0` was always legal. It stops at 800 because that is the number
`docs/horde.md` gates a phase on; past it you are taking a measurement, and a
measurement belongs in the address bar beside the rest of the sweep.

## Consequences

**Measured on hardware** (HIGH preset, standing at the plaza, `deadlight`):

| `?horde` | placed | sim ms/tick | GPU ms | fps |
|---|---|---|---|---|
| 0 | 0 | 1.5 | 3.3 | 103 |
| 100 | 100 | 7.7 | 4.9 | 47 |
| 400 | 400 | 12.7 ×2 | 6.6 | 33 |

The marginal body gets CHEAPER as the field grows — 0.062 ms/body at 100,
0.028 at 400 — because the extra bodies land further out and hibernate
(~0.02 ms/tick against ~0.12 ragdolling). That is the direct evidence that
spreading did not cost a frame; what it cost is the comparability of the old
numbers, and `quality.view.ts`'s ordering was measured in the ring.

**Live in the running world**, `horde=400`: median body at r=131 m, p95 at
r=212 m, standing at y=22.7 up the rim and y=−0.2 in the lowland — the field
follows the ground. `horde=200` was still exactly 200 bodies twenty seconds
later, which under the old 95 m default would have been about forty.

### Found by writing the numbers down

- **Gating the pack CENTRE on `inShell` is the mistake that looks like the
  check being present.** A site is a centre and a pack is 3.5 m wide around it
  — wider once the thickening pass runs — so a site legally just outside the
  warehouse put members inside it, stuck in geometry from tick one. The old
  test caught it on the first run. The check is per BODY now.
- **616 sites do not hold `?horde=2000`.** The count contract silently became
  1949 — the fps counter reading a number that was not the one in the URL,
  which is the one failure a sweep cannot survive. Sites are walked again, with
  plain shamblers only and the sunflower's own √ radius, so a thickened pack is
  a crowd and never a second elite inside the first.
- **`THREE.Points` draws nothing you can see under WebGPU.** `point-list` has
  no point size, so a `PointsMaterial` is one pixel per body whatever `size`
  says — the same class of surprise as the `LineLoop` refusal that file already
  carries. Bodies are `LineSegments` crosses, in metres.

### What the studio gained

The world tool drew sandbox as two circles computed from `R_IN` and
`fieldRadius`. Those were correct arithmetic for a field that no longer exists,
which is the stronger form of the rule that file already states: draw the CALL,
not the constants. It now calls `sandboxField` — the same pure function the
mode spawns from — against the WORKING recipe and layout, so dragging a
building or moving a stamp re-scatters the field under the cursor.

### Not done, with reasons

- **Nothing replenishes.** Clear the map and it stays cleared until you reload.
  Correct for an instrument, arguable for "complete"; a top-up loop would be a
  second population authority and that is the thing ADR 0042 exists to prevent.
- **The `quality.view.ts` ordering has not been re-measured** in the new field,
  and its warning now has a second reason to be there.
- **The rim has never been fought on.** 82–89% of it is standable by the slope
  test, and the bodies stand on it — but whether the flow field, the get-up and
  a pack on a 20 m slope read as a horde or as a hillside of confused people is
  unmeasured, and placing bodies there is the first thing that will find out.
- **The elites have not been fought.** They are in the world, at the right
  sizes, in the right places. Nobody has shot one in this mode.
