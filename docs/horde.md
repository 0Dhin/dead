# The horde at scale — what we have, what the research says, the plan

*(The `getup.md` / `combat-feel.md` shape: measured present → research →
phased plan. Written for an agent who was NOT in the sessions that
produced it: every number is reproducible with the commands given, every
constraint is stated, and every phase says what "done" means. When a
phase lands, its findings graduate to STATUS.md and the phase is struck
here.)*

**The goal.** Left 4 Dead-class hordes in a procedurally generated
world: constant pressure, crowds that crash over you in waves and feel
endless, at 60 fps solo and a sane wire in match mode. "Proc gen" is a
driving constraint the repo does not yet contain: NOTHING in this plan
may depend on hand-authored or offline-baked level data. Every spatial
structure introduced must be derivable at runtime from world geometry
the sim already owns, incrementally, deterministically.

**The reported problem.** "When we have large numbers of them together
it gets laggy." Measured below: the crush curve is super-linear and
crosses the 16.7 ms tick budget between 240 and 400 packed zombies
(headless). The at-rest horde is no longer the wall; the CROWD is.

---

## Part 1 — Where we are (measured 2026-08-12, all reproducible)

> ⚠ **AND THE HEADLESS HALF WAS BROKEN TOO, BRIEFLY — 2026-08-23.** ADR 0042
> made `bootstrap`'s `horde` mean whatever the MODE means by it, and the
> bench's `rest`/`dynamic`/`driving` scenes went on calling it with no mode.
> In survival that argument is the Director's population CEILING, which wave 1
> never approaches — so `HORDE_N=200` seeded **twelve** zombies and `rest 100`
> and `rest 200` measured the identical world. **Any rest/dynamic/driving
> number taken in that window is void.** The scenes now pass
> `{ mode: 'sandbox' }`, where the number is the number. Re-measured on the
> spot: rest 100 → 5.84, rest 200 → 6.21, rest 800 → 12.89 ms/tick, with
> 80/188/788 hibernating. `crush`, `approach` and `arc` hand-spawn and were
> never affected.
>
> **The live half of "reproducible" was broken between 2026-08-18 and
> 2026-08-23, and is fixed.** `ffcd6ea` deleted the static field, and ADR 0036
> had already turned `?horde` into a Director ceiling early waves never reach —
> so every `?horde=N` command in this document silently measured the shipped
> hundred instead of N, and the live rows below could not be re-taken at all.
> The field is back as a game mode
> ([ADR 0042](decisions/0042-a-game-mode-declares-its-world-and-its-hud.md)):
> the spelling is `?mode=sandbox&horde=N`, and it places N.
>
> The headless commands (`HORDE_BENCH=1 …`) were never affected. **No live row
> in this document has been re-taken since the break**; treat them as dated
> until somebody sweeps again.
>
> **And the field changed again on 2026-09-03**
> ([ADR 0102](decisions/0102-a-sandbox-is-a-map-not-a-ring.md)): it is no
> longer a 58 m ring at the plaza but a density-scored scatter over the whole
> 512 m bowl, so `?horde=N` now places N bodies across a MAP. The count
> contract is unchanged and every live number below moved with it, because a
> body far from you hibernates. Measured on the new field at HIGH, standing at
> the plaza: sim 1.5 ms at 0, 7.7 at 100, 12.7 ×2 at 400 — the marginal body
> costs 0.062 ms at 100 and 0.028 at 400. The phase gate below ("800 holds
> 60 fps standing") is therefore asking an EASIER question than it was written
> to ask; whoever re-takes it should say which field they took it in.
>
> **The other live dial is `?avatars=off`** (Settings → Graphics → Bodies),
> which swaps every skinned mesh for the prim rig on the next frame — no
> reload, so it is a true same-session A/B. A skinned mesh cannot be instanced,
> so each avatar in view is its own draw where the whole prim pool is one:
> **870 draws against 57** at `?mode=sandbox&horde=800` before the avatar LOD
> landed, **112 against 57** after it (same 823 entities).
>
> It DOES buy frame time, and more than the draw counts suggested: measured on
> real hardware at ~100 bodies, avatars 30 fps against prims 120. But the
> headline holds — at that fps the panel read sim 10.0 ms ×2 against avatars
> 7.0, so the render half was the *smaller* of the two costs, and a crush drops
> to 30 fps with prims too. See [animation-scale.md](animation-scale.md).

### What already exists — do not rebuild these

The horde stack is real and layered; read these before touching
anything:

- **ADR 0009 — the doll hibernates.** Past 20 m from every pawn a
  zombie's 13-part motored ragdoll parks asleep; the brain strides to
  every 3rd tick (staggered by entity id); the render rig re-poses far
  bipeds every 2nd/4th frame. Moved the ceiling from ~70 to ~600.
- **ADR 0010 — creature LOD is distance, not capability.** The policy
  lives in `content/creatures/kit.ts` (`HORDE_LOD`, `askHibernate`,
  `lodSkipsThink`); a second creature opts in with three lines.
- **ADR 0012 — the horde is not a sum of creatures.** Depth LOD
  (`hideRanks`: a doll behind ≥2 bodies sleeps whatever its distance),
  the attack budget (≤2 concurrent windups, token claimed before any
  early return), encirclement slots, and the broadphase-masked crowd
  query. Took a 60-zombie crush 91.7 → 14.7 ms/tick when it landed.
- **Commit `6200744` — the query layer stopped allocating.** BodyCaps
  cached per (body, via) on the rec (`BodyRec.caps`), a per-def id
  index behind `ctx.entityIds` (revision-keyed, NOT tick-keyed), and
  sleep-hinted bodies skipping per-tick wasm reads (`BodyRec.asleep`,
  verified via one `isSleeping()`). Halved the sim wall at every size.
- **The wire trim** (`STREAM_STILL_HOLD`): settled trailing parts stop
  streaming — a whole body to just its walking capsule (11×). Interest
  management landed later, in phase 6 (ADR 0028): the hub now collects the
  awake world once and filters + encodes PER CLIENT.
- **Packs**: the spawn layout places 7-zombie huddles
  (`content/world/world.ts`, `PACK_SIZE`/`PACK_SPREAD`), and packing is
  measured FREE (6.73 vs 7.41 ms/tick at 200) because ADR 0012 bounds
  the crowded case.
- **Zombie-zombie contacts already stay out of the solver** — capsules
  collide with the world only (`PAWN_FILTER`); crowd separation is a
  bounded script force (`crowdSep`). The survey below confirms this is
  THE industry pattern for crowds; do not regress it.

### The measured present

Headless node/tsx (the browser runs ~0.55–0.65× of these numbers),
shipped world via `bootstrap`, possessed pawn, warmed past hibernation
settle.

**At rest** (pawn at spawn, horde spread in packs):

| zombies | ms/tick | note |
|---|---|---|
| 200 | 5.2 | was 9.9 before `6200744` |
| 800 | 15.0 | was 33.6; ~0.019 ms per hibernating zombie |

**A handheld seeds 50** (ADR 0116, `HANDHELD_HORDE` in `site/main.ts`),
and the bench is why: `arc` at 50/100/200 runs 3.33 / 5.91 / 9.47 ms mean per
tick in node (2026-09-06). Browser is ~0.6× of that and a phone core is
roughly 2–2.5× slower again, which puts 100 at 7–9 ms against a 5 ms budget
and 50 at 4–5. See [performance.md](performance.md) §4.

**The crush** (N zombies converged on one standing pawn — the ADR 0012
scenario):

| packed | ms/tick, pre-phase-1 | after phase 1 |
|---|---|---|
| 60 | 4.8 | 3.5 |
| 120 | 7.5 | 5.0 |
| 240 | 16.0 | **7.9** |
| 400 | 25.8 | **12.5** |

Super-linear: the per-zombie cost RISES with density. That was the reported
bug — the 16.7 ms budget died between 240 and 400 packed. Phase 1 (below)
halved it and pushed the crossing well past 400; the curve is still
super-linear, and phases 2–4 are what flatten it.

**Where the crush tick went** (CPU profile, 240 packed, 17.3 ms/tick;
inclusive % of sampled time). This is the profile Phase 1 was aimed at —
kept because it is the map of the problem, not a current reading:

| bucket | % | what it is |
|---|---|---|
| `nearby` ball queries | **39.9** | `intersectionsWithShape` in wasm is 37.8 of it — the query itself, not JS churn. Volume callers: `crowdSep` (0.9 m, every awake zombie every tick) and `driveDoll`'s threat scan (4.5 m, every awake doll every tick — `THREAT_RADIUS`, `doll.ts`) |
| `raycast` | **30.5** | sight rays (up to `SIGHT_HOPS` 4 per gaze per think inside `SENSE_RANGE` 12 — a crowded gaze always spends all 4), ground probes (per think + per awake doll), wander wall probes |
| Rapier `stepWithEvents` | 24.2 | 240 awake walking capsules + ~10 awake dolls + world contacts |
| `driveDoll` | 16.3 | overlaps the above (threat scan, motors) |
| `capFor` | 6.2 | residual after the `6200744` cache |
| `entityIds` | ~0 | the def index works |

**The headline: the crush is a QUERY-DENSITY problem.** ~70 % of the
tick is proximity balls and rays whose candidate sets grow with how
many colliders stand inside them. The doll LOD already bounded the
expensive bodies; what remains is every zombie asking the physics
broadphase about a neighborhood that keeps getting denser. Any plan
that does not replace per-zombie wasm queries with shared, amortized
structures does not break the curve — it only moves the crossover.

Secondary walls, in order, for after the crush:

1. Rapier's own step (~N awake walking capsules — a moving capsule is
   unsleepable by definition, so this floor never improves until far
   walkers stop being dynamic bodies).
2. Render at 200+: 197 near-empty capsule pools from morph-varied
   dimensions (each its own InstancedMesh keyed `cap:<r>:<hh>` in
   `pools.ts`, drawn in the main pass AND every shadow pass), the
   headlight beam re-rendering the whole instance set, and 14
   zero-scale hidden-part matrix writes per zombie per frame.
3. The wire: no per-client interest management; a mid-ragdoll zombie
   streams its whole body to everyone. (CLOSED in phase 6 — ADR 0028.)

**The instrument gained a `driving` scene** (`53abaac`) because every other
one measures `rag: 0` — nothing here had measured a horde being DRIVEN
THROUGH, corpses accumulating and dolls waking on crash. It prices that path
honestly: 200 zombies, 14.1 ms/tick at a peak of 10 simultaneous ragdolls,
against ~5 ms standing in the same world. Real, and about 10 % of a driving
tick — which is why phase 1 was right to stop without the tumble lever.

### The APPROACH — the workload no scene had, and the hole it hid

**2026-08-15, from a player report: "it gets laggy when there are large
groups of enemies around."** The instrument said otherwise at every count —
`crush 60` reads 3.2 ms, `crush 400` reads 12.5 — so the first useful move
was to notice that the report and the bench were describing different
geometries, and to build the missing one.

`crush` piles bodies at ≤ 4 m, INSIDE `SENSE_RANGE`, where the gaze ray runs
and the depth LOD sleeps four fifths of the pile. `rest` spreads them past
every radius, where distance sleeps all of it. A crowd WALKING IN is neither,
and it is the state a player spends every wave watching. The new `approach`
scene is 50–100 marked bodies closing on a pinned pawn from 45 m:

| approach | hibernating | ms/tick | p95 |
|---|---|---|---|
| 50, before | **0 of 50** | 8.09 | 8.46 |
| 50, after | 8 of 50 | **2.40** | 6.49 |
| 100, before | **3 of 100** | **16.24** | 16.97 |
| 100, after | 21 of 100 | **4.53** | 13.01 |

100 bodies walking toward you cost 16.24 ms/tick — the whole 60 Hz budget,
headless, with nothing else in the world — while the SAME hundred standing on
top of you cost ~4. The horde was three to four times more expensive at 25 m
than in your face, which is the exact inversion of what every phase of this
plan had been optimizing for, and the `hib` column had been printing it as
`0 of 50` the whole time.

**The cause was `HORDE_LOD.trailDist`, and the shape is worth keeping.**
There are exactly two ways a doll may sleep, and between them they must cover
every distance. `far` is vetoed by a trail out to `trailDist`. `hidden` reads
`ranksAhead`, which is a FREE BY-PRODUCT of the creature's gaze ray — and the
zombie only casts that inside `SENSE_RANGE` (12 m), so past 12 m every body
reports zero ranks ahead whatever is standing in front of it. A `trailDist`
above `sleepDist` therefore opens a shell where a marked body is neither far
nor hidden and NOTHING can sleep it. It was 40 against a `sleepDist` of 20:
a 20–40 m shell with three times the area of the disc inside it, and phase
2's Director marks every body it spawns, so a wave filled it by construction.

40 was picked as "twice the sleep radius" in the same comment that cites ADR
0009's measurement of what the veto is protecting — the arms-out reach, which
that ADR measured as invisible past ~16 m at prim scale. The rule of thumb
and the measurement were both in the file and disagreed by 2.5×; the rule of
thumb won. `trailDist` is now 20, pinned to the top of ADR 0009's band, and
`horde.test.ts` fails if it ever leaves `(wakeDist, sleepDist]`.

**This is the third time a `seen` mark has produced a horde-scale
regression** (see phase 2's ledger for the first two). The pattern is stable
enough to name: *`st.seen` is set by the Director for navigation and read by
the LOD as a visibility promise, and those are not the same claim.* Bounding
the radius fixes the cost; the two meanings are still sharing one flag.

**What did NOT move, and is the honest residual:** the 12–20 m band, where a
body is inside `sleepDist` but outside `SENSE_RANGE`, so the depth rule is
still structurally blind. That is what the remaining p95 is (6.49 at 50,
13.01 at 100 — the arrival end of the window). Fixing it means a rank
estimate that does not cost a ray — the phase-1 `ctx.peers` hash already
holds the positions — and it is a FEEL risk as much as a cost one: bodies at
15 m are big enough that popping a doll behind another one may read. Wants
eyes before code.

### Re-measured 2026-08-24 — the crush's second wall, found and removed

The 2026-08-12 profile above is now history twice over: phase 1 removed the
ball-query wall it names, and a fresh crush-400 profile found what had been
hiding behind it — **`authorityPass` → `contactPairsWith` at 26 % inclusive**,
the Fiedler island take polling contact pairs of every held awake body every
tick to prove a settled pile holds nothing takeable. Gated by a JS occupancy
grid (ADR 0045); measured same-sitting:

| scene | before | after | Δ |
|---|---|---|---|
| crush-400 | 17.45 | 11.86 | **−32 %** |
| rest-800 | 16.50 | 15.78 | −4 % |
| dynamic-200 | 8.30 | 7.69 | −7 % |
| driving-200 | 6.30 | 6.21 | −1 % |

What remained was Rapier's step (~56 %) and the zombie brains (~33 %, mostly
rays) — and the rays landed the same day (PLAN §4, `zombie-rays.test.ts`):
per-species caches with construction-correct invalidation, same-sitting
crush-400 9.93 → 8.84 (−11 %), rest-800 −6 %, arc −4 %. Composed, a crush
tick is ~39 % cheaper than the morning's baseline. The Rapier floor is now
the clear majority of what is left, and it stays Phase 3's problem.


### The most expensive body in the game was the dead one — 2026-08-27

A seventh scene, `corpses`, and the reason it was missing is the finding:
**`driving` is the only other scene that makes ragdolls and it reports
`rag: 0`** (ADR 0047 explains why), so the cost of a corpse had never been
instrumented at all. Chasing a feel report ("they fade away too fast, we want
bodies to pile up"), a bench of N bodies killed on the spot round a pinned
pawn:

| body | µs/tick |
|---|---|
| hibernating zombie (ADR 0009) | ~19 |
| zombie in a live crush | 31–60 |
| **settled corpse** | **210–292** |

120 corpses read **31 ms/tick**. Probed: **0 of 560 corpse parts were asleep**
— ADR 0048's trailer lattice again, a jointed 13-part ragdoll ringing below
the sleep threshold forever. And a corpse was the one body no LOD could reach:
`mode === 1` blocks the hibernate grant, and the dead branch returns before
the phantom decision. The 1.5 s linger was not a framing choice; it was the
only thing keeping that off the frame.

Fixed by ADR 0060 — a settled corpse goes phantom and stops being driven:

```bash
HORDE_BENCH=1 HORDE_SCENE=corpses npx vitest run -c site/vitest.config.ts site/test/horde-bench.test.ts
# and the A/B, at a window the old code survives (it despawned everything by 600):
HORDE_BENCH=1 HORDE_SCENE=corpses HORDE_WARMUP=120 HORDE_MEASURE=50 npx vitest run …
```

| N | before (warmup 120) | after (warmup 120) | after, frozen (warmup 600) |
|---|---|---|---|
| 40 | 7.48 ms | 2.52 | **0.23–0.26** |
| 120 | 23.57 | 15.72 | **0.34–0.35** |
| 300 | 59.36 | 44.30 | **0.39–0.44** (150 held by `CORPSE_CAP`) |

**1.3–3.7 µs per frozen corpse** — cheaper than a hibernating live zombie. The
linger went 1.5 s → 45 s on the strength of it. `crush`, `rest` and `driving`
are unchanged same-machine and inside their own run-to-run spread, which is the
regression gate that matters: the tiers only exist below the dead branch, and
all three of those scenes report `rag: 0`.

---

## Part 2 — What Left 4 Dead teaches

Primary source: Michael Booth (Valve), *The AI Systems of Left 4 Dead*,
GDC/AIIDE 2009 —
[the full deck](https://steamcdn-a.akamaihd.net/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf).
Numbers cross-checked against L4D2's exposed
[Director script options](https://developer.valvesoftware.com/wiki/Left_4_Dead_2/Scripting/Director_Scripts)
and the in-game developer commentary.

### The facts

- **The horde is capped at 30 alive** (`z_common_limit`). Mobs are
  10–30, "mega mobs" of 50 stream THROUGH the cap via a pending queue.
  Mob size grows with time since the last mob, so back-to-back hordes
  are smaller. Endlessness is spawn pressure, not population.
- **The Director paces with a crude scalar and it works.** Per-survivor
  "intensity" rises with damage taken, incapacitation, and nearby
  deaths (inversely proportional to distance — sniping far zombies
  earns nothing); it decays over time but NOT while actively engaged;
  the Director tracks the MAX across the team. Booth's own slide:
  "crude, yet the resulting pacing works."
- **Four pacing states, not three:** Build Up (full population until
  intensity peaks) → Sustain Peak (3–5 s) → **Peak Fade** (minimal
  population, but wait for intensity to actually decay before starting
  the relax clock — "so current combat can play out without using up
  the entire Relax period") → Relax (30–45 s, or until the team
  travels far enough). Bosses are exempt from pacing. And the key
  slide: **"Algorithm adjusts pacing, not difficulty. Amplitude is not
  changed, frequency is."**
- **Population lives in the world, not in entities.** Wanderers are an
  INTEGER PER NAV AREA, assigned at map start from route length ×
  density. The "Active Area Set" (nav areas around the team)
  materializes those counts into entities as it moves and dissolves
  them back into counts behind — "hundreds of enemies using a small
  set of reused entities." Counts zero when the area becomes visible
  (no spawning in your face) and pending mobs CANNIBALIZE wanderer
  counts.
- **"Out of sight" is a set-membership test, not a raycast per
  spawn.** Potentially-visible-areas are precomputed on the nav mesh;
  a spawn spot = valid ∧ in the active set ∧ not potentially visible ∧
  flow-relative ∧ within range — with a fallback cascade ending in
  "anywhere valid" so spawning never silently fails. **75 % of mobs
  spawn BEHIND the team** (survivors face forward; behind is cheap
  surprise).
- **The nav mesh is auto-generated** (`nav_generate` flood-fills
  walkable space from a seed and builds rectangular areas; visibility
  and spawn metadata derive from it in `nav_analyze`). One scalar
  field on it — **flow distance** (distance-to-safehouse) — answers
  ahead/behind, spawn direction, progress, and boss spacing. When flow
  breaks, the whole spawn system dies.
- **Commons are deliberately cheap and their movement is the weapon.**
  Three-stage behavior (wander → alert → sprint at a survivor), no
  tactics; **reactive path following** for ALL actors (steer at a
  look-ahead point on a cheap A* path + local avoidance — path
  optimization was rejected as costly and robotic-looking, and cheap
  repathing "superposes well with mob flocking"); **algorithmic
  climbing** (runtime hull traces over arbitrary AND movable geometry,
  matched to mocapped climb increments) enforcing the invariant
  *"there can never be a place a Survivor can stand that a zombie
  cannot navigate to."*
- **Variety and gore live in the renderer.** 5 head + 5 body textures
  → ~20,000 looks via zoned gradient tints; mocap deaths blended with
  ragdoll; GPU-projected wounds. None of it touches the sim.
- **The proc-gen thesis lesson:** Valve tried hand-placed mob
  spawners TWICE (fixed, then randomized sets); players memorized
  both. The fully procedural Director "took weeks of painful
  iteration" down to "a five-minute process... much more tolerant of
  map changes and actually played better." The Director stack is
  proc-gen-native because even hand-authored maps churn.

### What transfers directly to this repo

We already have L4D-shaped pieces: packs, the attack budget (their
"frequency not amplitude" in miniature), encirclement, the static-only
sight rule, and — decisive — **the night fog (25→150 m) is a free
spawn curtain**: STATUS already records that most of the horde "lives
inside the fade and arrives out of nothing." What we do NOT have is the
top of their stack: a population cap with spawn pressure, intensity
pacing, and world-resident population counts. That is Phase 2.

---

## Part 3 — The technique catalogue, filtered by our constraints

Filter key: **DET** (D1–D7: fixed tick, IEEE-exact, `dSin`/`dCos`,
`ctx.rng`, no wall clock), **PROC** (runtime-derivable only), **PHYS**
(Rapier capsules + active ragdolls; `enhanced-determinism` forbids
Rapier's SIMD/parallel paths, so every dynamic body costs full serial
price — [Rapier docs](https://rapier.rs/docs/user_guides/rust/determinism)),
**NET** (authoritative hub + ordered op stream; derived data never goes
on the wire).

| technique | source | verdict |
|---|---|---|
| **Shared per-tick uniform grid** (SoA agent cores + byte cell map; all consumers read the same buckets) | [Hitman: Absolution, Fauerby GDC 2012](https://media.gdcvault.com/gdc2012/slides/Programming%20Track/Fauerby_Kasper_CrowdsInHitman.pdf) — 1,200 agents ≈ 2 ms; their profiled hotspots were EXACTLY ours: neighborhood gathering, raycasts, threat selection | **FITS.** O(n) rebuild per tick, O(k) queries from cache-coherent buckets in index order (deterministic). Replaces per-zombie wasm broadphase queries — the measured 40 % |
| **Flow-field tiles** (portal graph over sectors; 8-bit cost / 16-bit integration wavefront per tile; ref-counted tile cache; "cost stamps" dirty tiles on world change; fixed tiles-per-tick rebuild budget) | [Emerson, Game AI Pro ch. 23 (SupCom 2)](https://www.gameaipro.com/GameAIPro/GameAIPro_Chapter23_Crowd_Pathfinding_and_Steering_Using_Flow_Field_Tiles.pdf) — his future-work line: "multiple goal flow fields are perfect for zombies chasing heroes" | **FITS — best in survey.** Integer wavefronts: no trig, no rng, byte-exact, golden-testable. PROC because cost rasterizes from live colliders at runtime; his cost-stamp mechanism maps 1:1 onto our op stream (nav is derived state, never wired). Steering per zombie = one array lookup |
| **Swarm-as-unit with individual detach near players** | [WWZ / Saber](https://blog.de.playstation.com/2019/12/16/entwickler-von-world-war-z-erklren-euch-wie-sie-einen-schwarm-von-500-rennenden-zombies-erschaffen/) — 500–1,000 zombies; decisions O(swarms), full AI only for detached individuals | **FITS.** We're converging on it (packs). The transferable part is the RATIO and the hard budget on simultaneous "individuals" |
| **Existence LOD / aggregate tier** (distant horde = POI + count + schedule; agents materialize inside the player bubble) | [Days Gone hordes (25–500, 800 in remaster)](https://www.gdcvault.com/play/1027066/AI-Summit-Squad-Coordination-in); L4D's wanderer counts | **FITS-WITH-ADAPTATION.** Theirs is streaming/wall-clock driven; ours must be a deterministic sim-state machine — (sector, count, centroid) advected on fixed ticks, materialized via `ctx.rng` + ops when a sim-side trigger fires |
| **Separation forces + density pushback in the deep interior** | crowd-as-fluid insight from [Continuum Crowds, Treuille et al. 2006](https://dl.acm.org/doi/10.1145/1179352.1142008) | **FITS.** We have bounded separation already; density-gradient pushback is the O(1)-per-agent upgrade for crush interiors |
| **Staggered think / scheduling LOD** | Brockington (AI Game Programming Wisdom), [Brom et al. survey](https://link.springer.com/chapter/10.1007/978-3-642-16958-8_20) | **FITS with one hard rule:** the schedule must be a pure function of sim state — `(ctx.tick + id) % N` — never wall clock, never frame rate, never "when a worker finishes." And lockstep lives on WORST-CASE tick: stagger must also CAP work per tick, not just average it |
| **ORCA / RVO local avoidance** | [Granberg docs](https://arongranberg.com/astar/documentation/beta/localavoidance.html) | **CONFLICTS.** Not on determinism (survivable with iteration-order discipline) but on behavior and cost: zombies in a crush should SHOVE, not reciprocally yield; ORCA's LP-per-agent constant buys motion we don't want |
| **Runtime Recast/Detour tiled navmesh** | [recastnavigation](https://github.com/recastnavigation/recastnavigation); determinism requires [a dedicated fork](https://github.com/SlimeYummy/recastnavigation-rs) for native lockstep | **CONFLICTS.** Heavy voxelize→contour→triangulate per dirty tile to answer "where can a shambling capsule walk," which a rasterized grid answers for a tenth the cost; determinism only under strict in-tick synchronous scheduling. Humanoid-precision navmesh quality is wasted on zombies |
| **Full Continuum Crowds** (eikonal per goal-group per tick) | [SIGGRAPH 2006](https://dl.acm.org/doi/10.1145/1179352.1142008) | **CONFLICTS** as a whole system — O(grid) per group per tick is the wrong cost center. Idea donor only (density-as-cost) |
| **Kinematic walkers, dynamic only when it matters** | [Rapier sleeping docs](https://rapier.rs/docs/user_guides/rust/rigid_bodies) — a moving body is unsleepable; Hitman agents are particles with radius | **FITS.** The single biggest per-capsule win available: far/interior zombies should hold NO dynamic body, not a cheap one. Dynamic bodies are for momentum trades: ragdolls, shoves, vehicle hits |

---

## Part 4 — The plan

Phases are ordered by value ÷ risk and each is independently shippable.
The iron rule inherited from this repo's history: **measure first,
measure after, and record both in STATUS.** Estimates below are
estimates; the phase is not done until its number is measured.

### ~~Phase 0 — The bench becomes a citizen~~ — LANDED (`b10c6ce`)

`site/test/horde-bench.test.ts`, opt-in like `blueprint.test.ts`:

```bash
HORDE_BENCH=1 npx vitest run site/test/horde-bench.test.ts
HORDE_BENCH=1 HORDE_SCENE=crush HORDE_N=240 HORDE_PROF=/tmp/c.cpuprofile \
  npx vitest run site/test/horde-bench.test.ts
```

Knobs: `HORDE_SCENE` (rest|crush|approach|dynamic|driving|all) · `HORDE_N` ·
`HORDE_WARMUP` / `HORDE_MEASURE` · `HORDE_PROF`. Prints through
`process.stdout` because vitest intercepts `console.log`.

**Three things building it taught, all now load-bearing:**

- **The crush scene must PIN its pawn and keep it alive.** Left alone a
  crush dissolves — the mob shoves the pawn out of the pile, kills it,
  loses its mark and wanders off — so a long warmup measures a
  *dispersing* crowd: 240 packed read 10.1 ms after 900 warmup ticks
  against 16.5 with the mark pinned. A bench that drifts with its warmup
  length is not an instrument.
- **THE NUMBERS DRIFT WITH THE MACHINE.** The same commit measured
  13.1 ms and 17.0 ms an hour apart under load. Never compare against a
  number from another sitting; run the baseline and the candidate
  **back to back**, which is what every table below is.
- **A SCENE THAT DOES NOT EXIST READS AS ZERO COST** (added 2026-08-15,
  with the `approach` scene). Four green scenes covering rest, crush,
  walking and driving still missed a 16 ms/tick hole, because all four
  measure a crowd that is either ON the pawn or spread at REST, and the
  workload that hurt was the one in between. The lesson is not "add a
  scene": it is that the scene list is a claim about which REGIMES exist,
  and a regime nobody named is a regime nobody measured. When a report
  and the bench disagree, suspect the scene list before the report.

### ~~Phase 1 — Break the crush curve~~ — LANDED (`e544fe2`, `08948d2`)

**Result, baseline → now, measured back to back in one sitting:**

| scene | before | after | |
|---|---|---|---|
| crush 240 | 16.01 | **7.90** | −51 % (target ≤ 8 ✅) |
| crush 400 | 25.84 | **12.54** | −51 % (target ≤ 16 ✅) |
| rest 800 | 13.66 | 12.85 | far field untouched, as predicted |
| dynamic 200 | 10.73 | 10.56 | — |

Watched live at `?horde=200` on hardware (that spelling predates ADR 0042; it is `?mode=sandbox&horde=200` now): a deliberately gathered crush of
37 within 6 m ran **sim 7.1 ms** with **9 awake dolls and 1 mid-windup** (the
ADR 0012 budgets holding), bodies drawn correctly, and it **killed the
player** — legible, not defanged. Goldens byte-identical throughout.

**What landed, in the order the profile asked for it:**

1. **`ctx.peers` — the crowd index** (engine, `e544fe2`). One spatial hash
   per tick over the root bodies of `repelPeers` entities, built from
   `BodyRec.currPos` so it costs no wasm calls at all, read by both
   `crowdSep` implementations. Equivalence is the contract: `bodyIdOf`
   shifts the entity id up and ORs the part index in, so sorting root
   bodies by entity id IS `nearby`'s body-id order — same members, same
   order, same floats. Range test is per-axis (a body is 2.7× taller than
   wide; a sphere test would shove someone on the rafters).
2. **The gaze on a cadence** (content, `08948d2`). A full sight cast every
   `SIGHT_PERIOD` (4) thinks, held in between, **always fresh inside
   `ATTACK_RANGE`** so nothing swings on a memory. Staggered by entity id.
3. **`nearby(..., { minMass })`** (engine, `08948d2`). The anticipation
   brace was walking back **239 capsules to find zero vehicles**; a
   predicate cannot help because the cost IS the broadphase walk, so the
   query pushes the mass filter down to a heavy index. Deliberately
   conservative (bounding spheres, rotation-invariant): may admit a body
   just outside the radius, can never miss one inside.

**What it cost to get right, kept because the next person will hit it:**

- A `minMass` under the index floor takes the broadphase — and returned
  **unfiltered** results in the first version, making the filter a lie.
  Both paths now go through one accessor.
- **Cached mass is not readable at creation:** Rapier folds `extraMass` in
  at the next step, so a 225 kg bed floor reads 9 kg. Forcing a recompute
  there fixes the number and **moves a golden** — it changes when the mass
  properties land, so the first tick integrates differently. The cache
  refreshes on the first tick after birth instead (`massFresh`).

**Not done, and deliberately so:** the ground-probe cache and the settled
quiet-tumble sleep (levers 3 and 4 of the original phase). The targets were
met without them, and this plan's own rule is to re-profile rather than keep
spending. The `driving` scene has since priced the tumble lever at ~10 % of a
driving tick — worth having, not the wall.

### The original Phase 1 plan, for reference

Attack the query-density bill directly. Order within the phase is by
measured share:

1. **The shared per-tick peer grid** (engine seam; needs an ADR — this
   is a new ctx capability). A uniform grid over capsule ROOT positions
   only (bucket ≈ 2 × capsule diameter), rebuilt O(n) once per tick,
   SoA. New capability `ctx.peers(radius)` returning peers in
   entity-id order (determinism: bucket iteration sorted, no pointer
   order). Convert the two volume callers: `crowdSep` (0.9 m) and
   `driveDoll`'s threat scan (4.5 m — the anticipation sense keeps its
   `ctx.nearby` shape for non-peer bodies like vehicles; the grid
   serves the PEER half). `ctx.nearby` remains for general shape
   queries. Hitman's numbers say this class lands ~2 ms for 1,200
   agents; our target below is conservative.
2. **Sight goes pack-shared and capped** (content/kit altitude). One
   full `SIGHT_HOPS` gaze per pack per think, members inherit the
   result — safe under the static-only concealment rule (a pack
   occupies metres; a building occludes all of it or none). Individual
   re-checks only inside `ATTACK_RANGE`. Plus a global
   rays-per-tick cap with the L4D fallback shape (a capped-out gaze
   keeps its last answer). NOTE the existing footgun: a crowded gaze
   spends all 4 hops and reads "visible" — preserve that bias
   (`zombie-sight-rule` memory: only static conceals; do not
   "simplify" it back to first-hit-wins).
3. **Ground answers cached** (content): a wanderer on flat ground
   re-derives the same ground ray every think. `GROUND_RECHECK`-style
   reuse (the rig already proved the pattern at 8 poses), invalidated
   by cell-crossing or vertical velocity.
4. **The settled quiet tumble sleeps** (body altitude; STATUS names
   this lever). When a quiet ragdoll's 13 parts are all under
   `STILL_SPEED` for K ticks: zero the motor targets, sleep all 13
   (the hibernate grant's own parking pattern). Contact from a truck
   wakes them physically. Also stride the mode-1 brain branch
   (`entity.ts:359-382` runs unstrided every tick of a 600-tick corpse
   nap) — it predates the def index but still pays a per-corpse scan.

*Measure:* crush-240 from 17.0 → **≤ 8 ms** headless; crush-400 from
36.3 → **≤ 16 ms**; at-rest 800 does not regress. *Feel gates:* the
crush still kills you (ADR 0012's "legible, not defanged"), corpse
piles still shove correctly when driven through, goldens byte-identical.

### ~~Phase 2 — The Director~~ — LANDED (`dc1c606`, `3e90475`, `84ef188`)

A bodyless, hub-driven entity (`content/creatures/director/`) that maintains
a population instead of placing one: bodies you have walked away from retire
THEMSELVES (`ctx.despawn` despawns the caller, and "am I still worth
existing" is a question a creature can answer alone), new ones arrive out of
sight and mostly behind, and the rate rides L4D's four states.

**Cost: nothing.** Rest-200 measured 4.89 → 4.88 ms/tick back to back.

**What it took to actually work, none of which the first green tests caught:**

- **Nothing retired.** `st.seen` is set the moment a zombie lays eyes on you
  and cleared only on ARRIVAL, so a crowd that watched you once followed a
  memory across the map and was never eligible. The trail veto is bounded
  now: a mark further than `despawnDist` is not a trail worth walking.
- **Nothing spawned.** The director counted the WORLD's zombies — "two
  hundred alive, nothing to do" — while all two hundred stood half a
  kilometre behind. It counts the ACTIVE SET now, which is L4D's own framing:
  what is outside the band is not population, it is scenery waiting to retire.
- **They milled.** Placed correctly and told nothing, a fresh crowd wandered:
  sight is 12 m, the spawn band is 52–78 m. `mark` rides the spawn op like
  `morph` does, so a mob arrives knowing roughly where you are and walks in.

**Pacing reads PRESSURE where L4D reads damage** — a documented substitution,
not an oversight: a script cannot read another entity's state, so the
director counts bodies on you through the phase-1 crowd index. Frequency
only; nothing touches what a zombie is.

**Still open from this phase:** wanderers as sector COUNTS (the population
ledger that would take nominal population past what is spawned), and
spawn-visibility as a real occlusion test rather than a distance.

### The original Phase 2 plan, for reference

Almost entirely CONTENT altitude — `content/creatures/kit.ts` +
`content/world/` — which is the point: L4D proves the director is a
policy layer, and our kit already holds pack policies. Deterministic
throughout: `ctx.rng`, `ctx.tick`, ops for structural changes.

1. **The alive cap and the pending queue.** A `HORDE_POP` policy: at
   most `ALIVE_CAP` materialized zombies (start ~150 given Phase 1;
   sweep it), a pending-mob queue that streams spawns through the cap
   over ticks, despawn-behind (out of sight + beyond `DESPAWN_DIST` +
   not on a corpse timer → despawn op, count re-credited).
2. **Wanderers are counts in sectors.** A world-resident population
   ledger: integer per map sector, seeded by the world (today: the
   ring/pack layout; tomorrow: the proc generator emits it).
   Materialize a sector's count only inside the active set (a radius
   band around pawns — our AAS), dissolve to counts behind. This is
   what makes "2,000 on the map" cost O(sectors) instead of O(zombies).
3. **Spawn placement, the L4D cascade.** Candidate = in active set ∧
   NOT visible ∧ flow-relative (once Phase 4 lands; until then:
   behind-the-facing-direction bias) ∧ within range, falling back to
   "anywhere valid." Visibility check: the fog line (≥ 25 m at night)
   plus the existing static-occlusion sight machinery — reuse, don't
   duplicate. 75 % from behind is a starting number, not a law.
4. **Intensity pacing.** Per-pawn scalar: + damage taken, + nearby
   kills (distance-weighted — sniping earns nothing), decay frozen
   while engaged; team value = MAX. Four states with L4D's shapes:
   BuildUp → SustainPeak (3–5 s) → PeakFade (gate: intensity must
   actually decay) → Relax (30–45 s or enough distance traveled).
   Pacing modulates SPAWN FREQUENCY only — never zombie stats
   ("amplitude is not changed, frequency is").

*Measure:* nominal population 2,000 with ≤ `ALIVE_CAP` materialized
holds the at-rest budget; sustained assault (BuildUp) holds the Phase 1
crush budget. *Feel gates (live, on hardware — tests don't feel):* the
horde feels endless; no spawn is ever WITNESSED popping in (the fog and
occlusion cascade must hold under deliberate hunting); the relax valley
actually arrives after a peak.

### Phase 3 — No dynamic body below the promotion line

**CEILING MEASURED (2026-08-12), before anyone writes the ADR.** The probe:
take rest-800, freeze every hibernating body's capsule — sleep it, ghost its
collider, silence its script — and time the result. That is the end state
this phase is reaching for, so whatever it measures is the most the phase can
possibly buy:

| rest-800 | ms/tick |
|---|---|
| today | 13.25 |
| every far capsule frozen | **4.00** |

**A 70 % cut, and the plan's ≤ 6 ms target is comfortably inside it** even
after the real thing gives some back (it still integrates position on think
ticks and still probes the ground). This is the one phase whose value was in
doubt — the far field barely moved through phase 1 — and it is not in doubt
any more.

**THE OBVIOUS MECHANISM DOES NOT WORK — attempted 2026-08-12, reverted, and
this is the most useful thing on this page.** The design was: sleep a far
capsule and CARRY it by placement (`setPosition` with a new `wake: false`
option, mirroring what `pinParts` already does internally). Built, measured,
and it made rest-800 WORSE — 13.4 → 16.4 ms/tick. Then, instrumented:

| | |
|---|---|
| bodies marked frozen | 704 |
| …of whose capsules were actually asleep | **0** |

**Rapier wakes any translated body on the next `step()`, even with
`wakeUp: false`, and even with the collider ghosted.** Isolated in a
five-line probe: `sleep()` → `setTranslation(p, false)` → still asleep →
`step()` → awake. The flag means "do not wake it right now", not "keep it
asleep". So the tier paid for teleports and contact churn on top of the
integration it was trying to avoid.

Ghosting first does not rescue it (measured — the table above is WITH the
capsule ghosted); nothing that moves keeps a body asleep in this build.

**What is actually on the menu, measured at rest-800 (baseline 13.9):**

| mechanism | ms/tick | note |
|---|---|---|
| sleep + carry | — | **impossible**, see above |
| kinematic bodies | 10.3 | −26 %, and that probe leaves them STILL; moving them costs broadphase updates on top |
| genuinely stationary far bodies | ~6.4 | −53 %, no engine primitive at all — they simply stop being written to and fall asleep on their own |

So the phase's premise — "the far field's floor is Rapier's step, and a
moving capsule can never sleep" — is right about the diagnosis and wrong
about the cure. **The cheapest big win needs no engine change: stop MOVING
far bodies.** The whole cost is that they move; a body nobody writes to
sleeps by itself. That turns Phase 3 from an engine ADR into a content
question, and the question is a feel one — *may a distant idle zombie stand
still?* At `freezeDist` 60 m, inside a fog that starts at 25 m, a stationary
silhouette is probably fine and a crowd of 700 statues probably is not, so
the honest next step is a live look with far bodies pinned, not more code.

Whichever mechanism wins, the rest of the work is unchanged: a body that is
not physically present walks through walls, so it needs raycast avoidance
(`WALL_PROBE` has the shape), a promotion budget, and a vehicle waking a
sector before contact matters. And the marked waves the Director sends MUST
be exempt — a body walking to a mark has somewhere to be, and freezing it at
60 m would strand the wave short of the player.

#### What LANDED (`69f5a86`): the loiter

The stationary option, built as a BEHAVIOUR so the feel question mostly
answers itself: between 3–8 s wander legs, a **hibernated** wanderer rests
8–20 s — one exact-zero velocity write at entry, then nothing at all (no
velocity, no rotation, no crowd force, no ground ray), and Rapier sleeps it
on its own terms. A resting body stays solid: trucks bowl it, bullets land.
~27 % of the far field walks at any moment, so it reads as a slow churn
rather than statues or a march — pending eyes.

Two corrections it needed, both measured: rest had to be GATED ON
HIBERNATION (ungated, bodies resting inside the doll wake band parked
fully-motored dolls — 59 of them where walkers-draining-into-the-crush left
6, and rest-200 DOUBLED), and the honest win is far below the probe's
promise, because that probe silenced brains as well as bodies. **Measured:
rest-800 13.2 → 12.2 ms (−8 %), with 408 of 465 resting capsules genuinely
asleep and awake bodies down 2.4k → ~950.** The remaining rest-800 tick is
~60 % Rapier — sleeping-with-contact bodies keep narrowphase pairs, and
ghosting them is exactly what breaks truck interactions — so **the ≤ 6 ms
target is retired as unreachable by any road that keeps far bodies
physical.** The real ceiling with everything asleep and brains still on is
~10–11 ms at 800.



The Rapier floor: a walking capsule can never sleep, and
`enhanced-determinism` means every dynamic body costs full serial
price. Engine ADR required — this changes what a far zombie IS.

- **Far tier:** a hibernating-doll zombie beyond the promotion line
  also gives up its dynamic capsule: position integrates kinematically
  on think ticks (flow field / heading × speed), ground from the
  Phase 1 cached answer. It has no solver presence; the peer grid
  still sees it (the grid is sim-side, not Rapier-side). Promotion
  back to a dynamic capsule on: proximity band, damage, or a vehicle
  entering its sector — with a per-tick promotion BUDGET (lockstep
  lives on worst-case tick).
- **Vehicle interactions demote gracefully:** a truck entering a
  sector promotes that sector's zombies to dynamic BEFORE contact
  matters (the sector-crossing event is the trigger; the anticipation
  sense already proves the shape).
- The outermost tier is Phase 2's counts — this phase covers the
  middle band: real, visible, walking, but not physical.

*Measure:* at-rest 800 from 15.0 → **≤ 6 ms** headless (Rapier's step
was 39 % of the patched profile; most walkers leave it); the live
`?mode=sandbox&horde=800` sweep holds 60 fps standing. *Feel gates:* driving
through a far pack still bowls them (promotion beats the bumper);
shooting a far walker still staggers it.

#### What LANDED (2026-08-24, ADR 0047): the phantom

The engine ADR the section called for, and it un-retires the target the
loiter had written off. A far hibernating walker becomes a **phantom** —
its rigid bodies stay (renderer, wire, hash and peer index all read them
unchanged) but they are FIXED and COLLIDERLESS: no broadphase, no islands,
no contacts, no solver. The brain keeps its entire think path and moves the
capsule by hand off the same velocity it used to hand the solver; the caps
route `velocity`/`setVelocity` through a JS mirror the wire streams.
Demote past 34 m from the nearest pawn, promote inside 26 m (6 m outside
the doll wake band, so the LOD chain never sees a gap), both directions
through a shared flip budget; a landed hit and a heavy unmanned mover
promote past it. Weapon rays opt into a JS capsule sweep so a shot connects
at any range — the broadphase cannot see a phantom, and rifles reach 160 m.

**Measured, same sitting: rest-800 12.96 → 5.86–6.75 ms (−48…−55 %,
772/800 phantom) — ON the retired ≤ 6 ms target. rest-200 −26 %. Crush
unchanged at every N (a crush is inside the promote ring; zero phantoms by
construction — the `setEnabled` lesson, answered with distance hysteresis
instead of hibernation churn). Driving −10 %.** What it deliberately does
NOT cover: replicas still hold dynamic bodies (phantom is holder-side —
solo and the hub — until a Phase-3b wire bit), and `nearby()`-based effects
(explosions) skip phantoms. Pinned by `packages/engine/test/phantom.test.ts`
and `site/test/zombie-phantom.test.ts`; the sneaky lessons — a fixed body
reports NOT-sleeping forever, a rester needs hand-rolled friction, nothing
physical can catch a phantom whose floor despawned — live in the ADR.

### ~~Phase 4 — Flow over procedural ground~~ — LANDED (`0489d1f`, ADR 0013)

Built as specified minus the portal graph (sectors exist so that layer has
somewhere to grow; a world of hundreds of metres does not need hierarchical
search — one of kilometres will). Sparse 1 m raster from fixed colliders'
projected corners across the 0.35–2.0 m walker band; multi-goal BFS under a
hard 6,000-cells-per-tick budget, double-buffered, atomically swapped; an
8-neighbour descent read that never cuts a masonry corner. The director
sets the goals; a zombie follows the field only for a mark BEYOND sight
range, because cover works by walking to where you were SEEN, not to where
you went. Cost: invisible over run noise at 200 and 800 — flat by
construction. `flow.test.ts`'s last case is the L4D invariant asserted as
ARRIVAL around the real warehouse; it is the acceptance bar every generated
world must pass.

### The original Phase 4 plan, for reference

The proc-gen enabler and the movement upgrade, together — Emerson's
flow-field tiles built at runtime from world geometry. Engine seam for
the grid/field machinery (ADR), content for the policies that consume
it.

1. **The walkability raster.** Sectors (~16×16 m) of ~1 m cells;
   8-bit cost rasterized from STATIC colliders at runtime. Structural
   ops (spawn/despawn of static geometry, the freeze op) stamp dirty
   cells — Emerson's "cost stamps" mapped onto our op stream. Nav is
   DERIVED state: never serialized, never wired; every replica
   rebuilds identically because ops are ordered.
2. **The portal graph + the players field.** Portal windows between
   sectors; one multiple-goal integration field with every pawn as a
   goal, rebuilt under a fixed tiles-per-tick budget (spike-proof by
   construction). Far/mid zombies steer by field lookup (O(1)) +
   Phase 1 separation; `WALL_PROBE` and per-zombie pathing retire.
   Near zombies (inside `SENSE_RANGE`) keep today's direct
   stalk/encircle brain — the field is guidance, not choreography.
3. **The L4D robustness invariant as a test.** "Nowhere a pawn can
   stand that a zombie cannot reach": a generator-facing test that
   drops pawn + horde into N seeded generated worlds and asserts
   arrival. This is the acceptance test proc-gen levels must pass
   forever, and the flow field is what makes it checkable (field
   connectivity = reachability).
4. **Climbing stays out of scope** until a proc world actually
   generates unreachable-by-walking player positions; L4D's
   trace-based algorithmic climb is the researched answer when it
   comes (it never trusts the level — the most proc-gen-friendly
   piece of their whole stack).

*Measure:* field rebuild cost flat under the tiles-per-tick budget on
a world twice today's size; mid-tier steering ≤ the cost of the rays
it replaced. *Feel gates:* packs flow around the warehouse instead of
scrubbing against it; no orbiting, no pinballing at portal seams.

### ~~Phase 5 — Render scale~~ — LANDED (`759d244`), fps effect unwatched

Three wastes, one root: hidden meant "draw at zero scale forever" instead
of "does not exist". A hidden body now takes its zero write ONCE and
latches (was ~2,800 writes/frame at 200); `instanceMatrix` uploads are
dirty-tracked (was: every pool re-uploaded its whole buffer every frame);
and a pool whose every slot is hidden goes `visible = false` — the ~200
morph-varied biped-capsule pools leave the main AND shadow passes entirely.
Goldens byte-identical; pinned headlessly via three's attribute version
counter in `pools-hidden.test.ts`. THE FPS EFFECT HAS NOT BEEN SEEN — the
browser window stayed hidden all session (rAF parked; the app cannot even
boot), so the live sweep is owed.

### The original Phase 5 plan, for reference

Only after Phases 1–3, and only if the live `?mode=sandbox&horde=N` sweep says
render is the wall again (the GPU never passed 8 ms at 800 in the last
sweep; do not optimize on instinct — this repo retracted "render is
the bigger half" once already):

- Bucket capsule pool dimensions (quantize morph (r, hh) to ~6 buckets
  at pool-key time; the drawn capsule error is centimetres) — 197
  near-empty InstancedMeshes today, each drawn in every shadow pass.
- Skip the 14 zero-scale hidden-part matrix writes per zombie per
  frame (`pools.ts` excludes hidden bodies from the still fast path).
- Shadow strategy at night (beam already single; PCFSoft vs PCF and
  the moon's caster are the named levers in STATUS) — feel decisions,
  taken with eyes.

### Phase 6 — Multiplayer hordes (ADR 0028) — LANDED

The netcode ADR is
[0028](decisions/0028-interest-is-a-filter-on-the-state-lane.md); the
instrument is `site/test/horde-net-bench.test.ts` (opt-in, every run its
own interest-off/on A/B). What shipped, and what it measured:

- **Interest management:** the hub collects the awake world once and
  filters + encodes PER CLIENT (distance from the pawn, hysteresis,
  pawns/possessed always relevant, one untrimmed corrective on entry,
  ops never filtered). The lesson the bench taught: the radii must
  ENCLOSE the local population band or every body lives at the filter
  boundary — 60/72 inside the 52–95 m band made the mirrors 65 % WORSE;
  100/115 over it measured wire −32 %, hub flat, mirrors −7 %.
- **The quantized single part (protocol v8):** the hibernating capsule's
  67 B → ~32 B behind a per-entity encoding byte; every multi-part list
  stays exact f32 (the v7 post-mortem's rule, untouched); each client's
  own pawn stays exact (the predictor reconciles against it). The first
  cut put that flag in the part count's high bit and the world's 153-part
  scenery entity set it itself — the whole snapshot lane died for every
  client while joins kept working. ADR 0028 has the post-mortem; the
  lesson is that every online test here built a toy world, so none of
  them ever streamed a shape the shipped world contains.
- **The replica's own tax:** the 12-joint remote hold is applied once
  per remote spell, not per tick (~30 wasm calls/zombie/tick gone), and
  a puppet whose stream goes silent — hibernating, filtered, or never
  streamed at all — is parked asleep until the stream resumes.

---

## Part 5 — The contract for the builder

Non-negotiables, all enforced by tooling that will catch you:

1. **Determinism (docs/RULES.md D1–D7).** No `Math.sin`/`atan2`/
   `Date.now`/`Math.random` in sim code — `dSin`/`dCos`, `ctx.tick`,
   `ctx.rng`. Every schedule a pure function of sim state. Iteration
   over any new spatial structure must be in a defined order (sorted
   ids, not hash order). `npm run check` catches the calls; it cannot
   catch order bugs — the determinism suites and golden-parity can.
2. **The altitude rule (CLAUDE.md).** `content/` is the safe zone;
   policies (Director, LOD asks, pack behavior) belong in
   `content/creatures/kit.ts` and `content/world/`. Engine edits are
   for MECHANISMS (the peer grid, the field raster, kinematic-walker
   support) — each wants an ADR, and the guard hook will ask a human.
   If you are editing the engine to tune a behavior, you are at the
   wrong altitude.
3. **Goldens are byte-exact (G1–G2).** `golden-pose` /
   `golden-scenarios` flipping means behavior changed. Phases 1–4 as
   specified change NO pawn behavior; if a diff appears, the change is
   wrong, not the golden.
4. **Sim code changed → CONTENT re-stamp** (`npm run check` demands
   it; paste into `site/config.ts`; restart `dev:server` + reload).
5. **`packages/server` stays runtime-agnostic.** The Director runs in
   the sim via ctx; the hub learns nothing about zombies.
6. **Allocation discipline (docs/performance.md).** The hot loops run
   thousands of times per second. The peer grid and fields must be
   flat typed arrays, rebuilt in place, zero per-tick allocation. The
   `6200744` lesson: closure churn was 37–64 % of the tick once.
7. **Measure first — AND AT MORE THAN ONE POPULATION.** Every phase: run
   the Phase 0 bench before, after, and record both in STATUS. Phase 2 was
   verified at 200, shipped a **5× regression at 800** (12.9 → 65.0
   ms/tick), and nobody noticed for three commits — the tell was sitting in
   the bench output the whole time, in the `hib` column: 367 of 745
   hibernating where it should have been 794 of 800. **Read the regime
   counts, not just the milliseconds.** A horde feature verified at one
   population is not verified. If a lever measures under half
   its estimate, STOP and re-profile before building the next thing —
   this file's history includes a ray-mask fix that profiled as ~0 %
   and was demoted to a footnote (and a cap cache that profiled at
   64 % and led). Estimates lose to profiles.
8. **Feel is judged live, on real hardware.** Chrome parks a hidden
   tab's rAF — screenshots pump frames but cannot measure frame RATE.
   Every feel gate above means eyes on a visible tab. Say plainly in
   STATUS what was NOT watched.
9. **Ops for structure, state lane for motion (docs/netcode.md).**
   Spawn/despawn/materialize go through the op stream; a Director that
   mutates entity sets any other way desyncs match mode silently.
10. **When a phase lands:** STATUS.md updated (replace, don't append),
    findings graduate from this doc, new invariants get tests, engine
    seams get ADRs cited from the code.

## Part 6 — Acceptance targets (the whole plan, end state)

The ledger as of phases 0–5 landing (2026-08-12; headless, same-sitting
A/Bs — the machine drifts between sittings, so never compare across them):

| scenario | start of plan | now | target | verdict |
|---|---|---|---|---|
| crush, 240 packed | 16.0 ms/tick | **7.6** | ≤ 8 | **met** |
| crush, 400 packed | 25.8 ms/tick | **12.3** | ≤ 16 | **met** |
| at rest, 800 maintained | 13.7 ms/tick | **5.9–6.8** | ≤ 6 | target UN-RETIRED and MET (ADR 0047): far bodies stopped being physical without giving up trucks or bullets — promotion beats the bumper, the ray sweep beats the fog |
| at rest, 200 (shipped size) | 4.9 ms/tick | **4.6** | — | the shipped config was never the sim's problem |
| population | placed once | **maintained**: cap + pending flow, retire behind / arrive unseen, waves marked, four-state pacing | 2,000+ nominal | counts-in-sectors still open (phase 2 leftover) |
| navigation | straight lines | **flow field** (ADR 0013), arrival-around-the-warehouse pinned | proc-gen-derived | met for one-world scale; portals when kilometres |
| render, hidden bodies | 2,800 writes + full uploads + ~200 draws/pass | **once + dirty-tracked + `visible=false`** | — | fps effect UNWATCHED (window hidden all session) |
| live, `?mode=sandbox&horde=200`, night | 52 fps standing (beam off), earlier session | — | 60 sustained through a BuildUp | **OWED: the live sweep** |
| witnessed spawn pop-in | — | distance-gated (52–78 m, fog at 25) | zero under hunting | needs eyes |
| wire per hibernating zombie | 65 B | **~32 B, and only to clients near it** | interest-managed | phase 6 LANDED (ADR 0028): per-client interest + the v8 quantized single part. Measured −33 % bytes/client at two players 170 m apart |

**Phase 6 pre-flight** — what "test everything" should cover live before
multiplayer work begins: the `?mode=sandbox&horde=N` fps sweep with the sidebar; the
Director played (endlessness, no witnessed spawns, the relax valley); the
loiter's look (a crowd at rest vs statues — `REST_MIN`/`REST_JITTER` are
the dials); waves routing around the warehouse; a boost drive-through
(corpse piles, the known leash residual above 14 m/s); and a two-player
localhost match, because everything above was verified solo.
