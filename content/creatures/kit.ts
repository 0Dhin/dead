import { STILL_SPEED, type PlayerState } from '@schizo/body'
import type { Ctx, PartialMorph, SpawnParams, V3 } from '@schizo/engine'

/**
 * content/creatures/kit.ts — the shared layer for the things that walk around
 * and want to eat you, the way `vehicles/kit.ts` is the shared layer for the
 * things with wheels. Code TWO creature folders would otherwise copy lives
 * here; anything only one of them needs stays in its own folder.
 *
 * Today that is the HORDE LOD (ADR 0009). The mechanism is framework —
 * `@schizo/body`'s doll hibernates when asked and refuses when it is busy —
 * but the POLICY is a game question the doll cannot answer: how far away is
 * far enough that nobody will notice? That policy was written inside the
 * zombie, which was right for the first creature and wrong for the second.
 *
 * There is deliberately NOTHING here for switching off abilities a creature
 * lacks (seats, wielding, gear). ADR 0010 has the profile: those passes
 * already gate on the def's shape and cost under 0.1 ms at 500 creatures, so
 * declaring a seatless creature seatless is just… not giving it seats.
 */

/**
 * How far a creature lets the world get before it stops paying for its own
 * body, and how coarsely its brain thinks while it isn't.
 *
 * `sleepDist` must sit comfortably OUTSIDE whatever range the creature can
 * act at, or it will hibernate and wake in the same breath — the zombie's
 * sight is 12 m and it sleeps at 20. `wakeDist` is the hysteresis: without a
 * gap, a player pacing the boundary strobes every doll near them.
 */
export interface CreatureLod {
  /** m from the nearest pawn beyond which the doll may hibernate. */
  sleepDist: number
  /** …and inside which it wakes again. Must be < sleepDist. */
  wakeDist: number
  /** Run the full think every Nth tick while hibernating. */
  stride: number
  /**
   * Bodies between this creature and its mark past which its doll sleeps
   * ANYWAY — the crowd rule, and the reason a horde in your face is
   * affordable. 0 disables it.
   *
   * `sleepDist` alone cannot help there: a crush is by definition inside
   * every radius, so distance says "keep all of them" at the exact moment
   * that costs the most. Measured, 60 zombies packed into 3.5 m: 92 ms/tick
   * with their dolls awake, 2.7 ms with them asleep. The doll is 97 % of a
   * crush and the LOD was structurally unable to touch it.
   *
   * Depth is the right question because it is the VISIBLE one: a creature
   * standing behind two other bodies cannot be seen, whatever its distance,
   * so nothing it does with 13 rigid bodies and 12 motored joints reaches
   * the screen. The count is free — the sight ray already steps past dynamic
   * hits and can simply report how many.
   */
  hideRanks: number
  /**
   * m — how close a creature must be for a TRAIL to hold its doll awake.
   *
   * The trail veto (below) exists so a creature shot from across the map
   * walks over with a live body instead of sleeping through the trip. That is
   * right for a handful of investigators and catastrophic for a WAVE: once
   * the director began marking spawns so they know where to go, every body it
   * sent arrived carrying `seen`, the veto fired on all of them, and a
   * horde of 800 ran **378 awake dolls instead of 6** — 12.9 → 65.0 ms/tick,
   * measured, shipped, and caught by the bench.
   *
   * Bounding it costs nothing that ADR 0009 was protecting: the reason a
   * trail wants a live doll is the arms-out reach, which that ADR itself
   * measured as invisible past ~16 m at prim scale. So the veto holds while
   * the creature is near enough for the difference to read, and past that a
   * body walks its errand with a sleeping doll like everybody else.
   *
   * READ THAT SENTENCE AGAINST `wakeDist`, because the first bound did not.
   * 40 m was chosen as "twice the sleep radius" rather than off the ~16 m
   * measurement one paragraph up, and the difference is not cosmetic: it
   * leaves a 20-40 m shell in which a marked body is neither far (the trail
   * vetoes it) nor hidden (`ranksAhead` is a by-product of the gaze ray,
   * which only runs inside SENSE_RANGE) — so NO rule can sleep it. A wave is
   * marked at birth, so a wave walking in ran every doll it had, for the
   * whole walk. Measured, 50 marked bodies approaching a pinned pawn from
   * 45 m (node, ms/tick):
   *
   * | trailDist | the walk in (20-40 m) | arrival peak | on top of you |
   * |---|---|---|---|
   * | 40 | **8.2** (50 dolls awake, ~20 s of it) | 8.4 | 2.7 |
   * | 28 | 4.5 | 8.3 | 2.8 |
   * | 20 | **0.7** (0 awake) | 7.7 | 2.7 |
   * | 16 | 0.7 | 5.9 | 2.6 |
   *
   * The shape to keep: the horde was THREE TIMES more expensive walking
   * toward you than standing on you, because the depth LOD that makes a
   * crush cheap cannot see past 12 m and the trail veto switched off the
   * only other rule. Distance is not the lever it looks like here — the
   * veto is.
   */
  trailDist: number
  /**
   * How many creatures may run a FULL tumble at once — behaviour stack, brace,
   * get-up and all. Past this, a fresh ragdoll goes quiet: it still falls, it
   * just stops reasoning about it (`DollState.quiet`).
   *
   * The measurement that motivates it, 200 zombies with the sim driven
   * directly: **~0.12 ms/tick per ragdolling body, six times a hibernating
   * one**. Taken when a corpse served a 10 s dirt nap and rose; a corpse now
   * lies its linger and goes (`corpse.ts`), which is a shorter window but the
   * same per-body cost while it lasts.
   *
   * | ragdolling | sim ms/tick |
   * |---|---|
   * | 0 | 9.9 |
   * | 10 | 11.1 |
   * | 30 | 12.5 |
   * | 51 | **15.9** |
   *
   * Driving through packs makes them faster than they retire, so they
   * accumulate until the tick budget is gone — and mode 1 blocks the hibernate
   * grant, so the crowd LOD that made a crush cheap is switched off for
   * exactly the bodies a truck just made. This is the lever that reaches them.
   */
  tumbleBudget: number
}

/** The pack default, tuned on the zombie horde: a doll sleeps past 20 m,
 *  wakes at 16, sleeps behind 2 bodies whatever the distance, and a sleeping
 *  creature thinks every third tick. */
export const HORDE_LOD: CreatureLod = {
  sleepDist: 20,
  wakeDist: 16,
  stride: 3,
  hideRanks: 2,
  // Pinned to the TOP of ADR 0009's measured visible band (16-20 m), not to a
  // multiple of some other radius. It has to stay above `wakeDist` or the veto
  // is a no-op — at 20 a marked body is physical from `sleepDist` inward,
  // four metres earlier than the plain hysteresis would wake it, which is the
  // whole of what the trail was ever buying. Everything past 20 m it used to
  // buy was invisible and cost 8.2 ms/tick; see the table on `trailDist`.
  trailDist: 20,
  // Six full tumbles is a pile-up you can watch; the seventh onward falls
  // quietly behind it. Sized so driving THROUGH a pack — seven bodies — still
  // shows a real crash for the ones in front of the bumper.
  tumbleBudget: 6,
}

/**
 * THE POPULATION POLICY — the horde as a FLOW rather than a stock
 * (docs/horde.md phase 2, Left 4 Dead's shape).
 *
 * Valve's number is the one worth internalising: **thirty** common infected
 * alive at any instant, in a game that feels like it never stops sending
 * them. Endlessness is spawn pressure and recycling, not population — a mob
 * is 10-30 streamed THROUGH the cap over time, and bodies you have left
 * behind are deleted so the ones ahead can exist. Ours is bigger because our
 * bodies are cheaper (a hibernating zombie is ~0.02 ms/tick), but the shape
 * is theirs.
 *
 * Where this differs from the LOD policies above: those decide what a body
 * that EXISTS costs. This decides whether it exists at all, which is the only
 * lever that bounds a world you can walk across forever.
 */
export interface HordePop {
  /**
   * Bodies the director maintains. Not a hard ceiling on what CAN exist —
   * bootstrap may place more, and nothing is deleted for being over — but the
   * number it tops the world back up to.
   */
  target: number
  /** m — closest a new body may appear to any pawn. Must sit outside the
   *  night fog's readable range (25 m near plane) AND outside SENSE_RANGE, so
   *  a spawn is never witnessed and never arrives already hunting. The far
   *  plaza rests. They smell you at AGGRO_RANGE once you walk into the fog. */
  spawnMin: number
  /** m — furthest a new body may appear. Past this it would walk for a minute
   *  before mattering, which is spend without pressure. */
  spawnMax: number
  /**
   * m — a body further than this from every pawn retires itself.
   *
   * Deliberately well outside the shipped world's own ring (58 m): retirement
   * is for a player who has WALKED AWAY, not for the far side of the plaza,
   * and a body vanishing at the edge of vision would be the one thing worse
   * than a body appearing there.
   */
  despawnDist: number
  /** Metres of band per body, used to widen `despawnDist` for a big
   *  population so a bigger horde is a bigger WORLD rather than a denser one
   *  — the same law `world.ts` grows its spawn ring by (area goes as r², so
   *  radius goes as √n). Without it, `?horde=800` quietly stopped meaning
   *  "800 spread over a field" and started meaning "800 packed into 95 m". */
  bandPerBody: number
  /** Ticks between spawn attempts, and how many may arrive in one. A wave
   *  arrives over seconds; a wave that arrives in a frame is a popcorn
   *  machine, and it also spikes the one tick it lands on. */
  spawnPeriod: number
  spawnBurst: number
  /** Fraction of `target` still maintained during the relax phase — the
   *  world must never read as EMPTY, only as calm. */
}

/** Tuned on the shipped plaza against the night fog's 25 m near plane and
 *  `SENSE_RANGE` 12.
 *
 *  `target` here is only the FALLBACK — the world passes its own count as a
 *  spawn param (`world.ts` hands the director `?horde=N`, default 100), so
 *  this value is what a world that forgets to gets. 200 is kept because it is
 *  also the reference the band below is normalized against, and the two must
 *  agree about what "the reference population" means. */
export const HORDE_POP: HordePop = {
  target: 200,
  spawnMin: 52,
  spawnMax: 78,
  despawnDist: 95,
  // 95 m holds 200 bodies comfortably (their ring is 58 m); past that the band
  // grows as √n from the same reference. Below it the `Math.max` floor in
  // `hordeBand` takes over, which is load-bearing rather than defensive: the
  // raw term gives 67 m at 100 bodies, and `spawnMax` is 78 — so without the
  // floor the shipped world would spawn bodies already outside the radius that
  // retires them.
  bandPerBody: 95 / Math.sqrt(200),
  spawnPeriod: 6,
  spawnBurst: 2,
}

/** The band a population of `target` bodies gets to live in — the retirement
 *  radius, and the radius the director counts inside. Both halves must read
 *  this one function or they fight: a narrower count than retirement would
 *  replace bodies still alive at the edge, and the population would climb
 *  forever. */
export const hordeBand = (target: number, pop: HordePop = HORDE_POP): number =>
  Math.max(pop.despawnDist, pop.bandPerBody * Math.sqrt(Math.max(1, target)))

/**
 * The spawn contract between whoever PLACES a horde body (the director,
 * bootstrap, a bench scene) and the body itself. Params ride the spawn op as
 * plain data — `SpawnParams` is untyped at the engine boundary, deliberately —
 * so this type plus the two readers below are the one place the shape is
 * written down; both ends compile against it instead of trading
 * `Array.isArray` guesses.
 */
export interface HordeSpawnParams extends SpawnParams {
  /** Sized body, as everywhere (ADR 0007) — read via `morphOf`. */
  morph?: PartialMorph
  /** Where the trouble was, world XZ — seeds the last-seen spot so a fresh
   *  body walks in as a wave instead of milling where it landed. */
  mark?: [number, number]
  /** The population size this body was placed for — it derives its own
   *  retirement radius from it (`hordeBand`). */
  band?: number
  /**
   * m — the retirement radius directly, for a placer that knows the RADIUS
   * rather than the population. Wins over `band` when both are set.
   *
   * The director knows a population and nothing else: it maintains `target`
   * bodies in a band around the players, and `hordeBand` is precisely the
   * function that turns the one into the other. A mode that places a fixed
   * field over a whole map is in the opposite position — it knows how far its
   * field reaches and the population is whatever fits — and forcing it through
   * `band` would have `sandbox` claim a population of 1112 in order to buy
   * 224 m of band, which is a number no reader could check and no test could
   * defend. Two callers, two honest inputs, one meaning.
   */
  bandRadius?: number
  /** Round this body belongs to — sizes HP and whether a headshot still dumps it. */
  wave?: number
}

/** The spawn mark, or null when whoever placed this body knew nothing. */
export const markOf = (params: SpawnParams): [number, number] | null => {
  const m = params.mark
  return Array.isArray(m) && typeof m[0] === 'number' && typeof m[1] === 'number'
    ? [m[0], m[1]]
    : null
}

/** The placed-for population size, or null to mean "use the policy default". */
export const bandOf = (params: SpawnParams): number | null =>
  typeof params.band === 'number' ? params.band : null

/**
 * The retirement radius a body was placed with, in metres — `bandRadius` if
 * the placer stated one, else `band` through `hordeBand`, else the policy
 * default.
 *
 * One function rather than the brain resolving three cases inline, because
 * every reader of a band has to agree about the precedence and there is
 * exactly one reader today: the moment there are two, the second one is where
 * the disagreement lives.
 */
export const bandRadiusOf = (params: SpawnParams, pop: HordePop = HORDE_POP): number => {
  if (typeof params.bandRadius === 'number') return params.bandRadius
  const n = bandOf(params)
  return n !== null ? hordeBand(n, pop) : pop.despawnDist
}


// ---------------------------------------------------------------------------
// THE POPULATION LEDGER — the horde is a property of PLACE
// (docs/horde.md phase 2's last leftover; docs/horde-procgen.md A1)
// ---------------------------------------------------------------------------

/**
 * L4D's wanderers are **an integer per nav area**, assigned at map start from
 * route length × density, materialized into entities as the team's active set
 * moves over them and dissolved back into counts behind. That is the structure
 * that lets "hundreds of enemies" run on a small pool of reused bodies — and
 * it is also what stops a horde being a thing that follows the player around.
 *
 * Ours is the same idea with the bookkeeping deleted, because our characters
 * are GENERATED: a body is a seed, so a sector's population does not have to
 * be *stored* — it can be a pure function of where that sector is. There is no
 * ledger object, nothing to serialize, nothing to grow without bound, and
 * "the world remembers how thick it was here" comes free from the function
 * being stable. Nominal population is Σ over an infinite plane; what bounds
 * the frame is `HordePop.target`, which is a different number for a different
 * reason (how many bodies may EXIST, i.e. the tick budget).
 *
 * What this buys, and it is the whole point: the crowd stops being uniform.
 * Before, `target` bodies were maintained in a ring around you wherever you
 * stood, so every direction was the same and arriving somewhere new felt like
 * arriving nowhere. Now some ground is thick with them and some is nearly
 * clear, the same ground is thick every time you return, and walking is how
 * you find out.
 *
 * DELIBERATELY NOT HERE: depletion. Killing does not lower a sector's count.
 *
 * The reason USED to be that killing was not removal — a zombie took a 10 s
 * dirt nap and got back up. That is no longer true: a corpse retires and goes
 * (`corpse.ts`), and on this branch you can clear a plaza for good. The
 * argument survives its own premise anyway, which is why this paragraph is
 * rewritten rather than deleted: occupancy is re-derived from LIVE POSITIONS
 * every time it is asked, so a body that dies frees its slot with no event and
 * no bookkeeping, exactly as one that walks away does. Depletion would mean
 * remembering that a place was emptied, which is a different structure — a
 * persistent deviation map — and a different design question.
 *
 * If "clear an area and it stays clear" is ever wanted, that is where it goes.
 */
export interface HordeSectors {
  /**
   * m — the grain population is measured at.
   *
   * NOT coupled to the flow field's own 16 m sector tiling, and must not be
   * "fixed" by importing it: that number is a storage/tiling choice for a BFS
   * raster, this one is the size of a place. They agree today by taste, not by
   * contract.
   */
  size: number
  /**
   * m — the grain the MOOD is set at (must be a whole multiple of `size`).
   *
   * Two octaves, and the second one is load-bearing. Per-sector white noise
   * reads as uniform: a 95 m band holds ~110 sectors, and nobody perceives the
   * variance of 110 independent draws — it averages out into exactly the flat
   * crowd this replaces. Density has to come in patches you can walk across
   * for the geography to be legible at all, so a DISTRICT sets the mood and a
   * sector only jitters inside it.
   */
  district: number
  /** Bodies a normal sector holds at the district's mid mood. */
  dense: number
  /** District mood multiplier range — the low end must reach near-zero or
   *  there is no such thing as quiet ground, and quiet ground is what makes
   *  the thick ground read. */
  moodMin: number
  moodMax: number
}

/**
 * Swept against the shipped band, measured over 900 world locations
 * (`nominalPop` at r=95, the director's band, and at r=40, roughly what a
 * player can feel around them at night):
 *
 * | | p10 | median | p90 |
 * |---|---|---|---|
 * | nominal in the 95 m band | 169 | 260 | 367 |
 * | …within 40 m | 22 | 46 | 74 |
 *
 * Which is the shape the feature needs and the reason these four numbers are
 * what they are: the MEDIAN district sits above the shipped `target` (200), so
 * ordinary ground still fills to the frame cap and nothing about the normal
 * case changes — while the thinnest tenth genuinely under-fills it, so quiet
 * ground exists and is quiet because the world says so. The near-field spread
 * is **3.4×** between a thin place and a thick one, which is the number a
 * player actually experiences.
 *
 * The 128 m district is the load-bearing one. At 64 m a 95 m band averages ~9
 * districts and the mood washes out (measured: p10 206, median 266 — a 1.3×
 * band spread, invisible); at 128 m it spans two or three, and walking 400 m
 * north from spawn swings the 40 m count 23 → 64.
 */
export const HORDE_SECTORS: HordeSectors = {
  size: 16,
  district: 128, // 8×8 sectors — about twenty seconds of walking, so you cross moods
  dense: 2,
  moodMin: 0.15,
  moodMax: 1.75,
}

/**
 * A 32-bit integer hash of two sector coordinates → [0, 1).
 *
 * Determinism (D1–D7): `Math.imul` and `>>>` are exactly specified 32-bit
 * operations in every JS engine, and the final divide is by a power of two, so
 * this is IEEE-identical on every replica. It is deliberately NOT `ctx.rng` —
 * that advances a stream, and this must give the same answer for the same
 * ground forever, whatever order it is asked in.
 */
const hash2 = (x: number, z: number): number => {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** The sector coordinate a world position falls in. `Math.floor` (not
 *  truncation) so the grid is continuous across the origin — `(-1 / 16) | 0`
 *  is 0, which would make one sector twice as wide and put a seam through
 *  the middle of the shipped plaza. The director inlines this arithmetic in
 *  its own loops (allocation-free there); the export serves the director
 *  suite, which asserts against it. */
export const sectorAt = (x: number, z: number, sec: HordeSectors = HORDE_SECTORS): [number, number] => [
  Math.floor(x / sec.size),
  Math.floor(z / sec.size),
]

/** One integer key per sector, for bucketing. Sector coords are small
 *  (±1,000 covers a 32 km world), so a 16-bit shift is plenty and keeps the
 *  key an exact 32-bit integer rather than a string nobody can afford to
 *  allocate in a per-tick loop. */
export const sectorKey = (sx: number, sz: number): number => ((sx & 0xffff) << 16) | (sz & 0xffff)

/** The same key straight from world coordinates, without the intermediate
 *  tuple — the bucketing loop runs once per living body per spawn pass, and
 *  `sectorAt`'s two-element array there would be a few thousand throwaway
 *  arrays a second (docs/performance.md). */
export const sectorKeyAt = (x: number, z: number, sec: HordeSectors = HORDE_SECTORS): number =>
  sectorKey(Math.floor(x / sec.size), Math.floor(z / sec.size))

/**
 * How many bodies belong on this sector of ground. Pure, stable, and the only
 * definition of "how thick is it here" in the game.
 */
export const sectorPop = (sx: number, sz: number, sec: HordeSectors = HORDE_SECTORS): number => {
  const per = Math.max(1, Math.round(sec.district / sec.size))
  const mood = sec.moodMin + (sec.moodMax - sec.moodMin) * hash2(Math.floor(sx / per), Math.floor(sz / per))
  // The sector's own jitter is a HALF-to-DOUBLE band on its district's mood,
  // so a thick district is never uniformly thick (a solid block of maximum
  // density reads as a wall of bodies, which is a boss fight, not a place).
  return Math.round(sec.dense * mood * (0.5 + 1.5 * hash2(sx, sz)))
}

/**
 * Nominal population within `radius` of a point — the number the frame budget
 * is NOT paying for. Exists so a test can pin the property that makes this
 * feature worth having (nominal ≫ materialized) and so a debug readout can
 * say what the world thinks it holds.
 */
export const nominalPop = (x: number, z: number, radius: number, sec: HordeSectors = HORDE_SECTORS): number => {
  const [cx, cz] = sectorAt(x, z, sec)
  const reach = Math.ceil(radius / sec.size)
  let total = 0
  for (let sx = cx - reach; sx <= cx + reach; sx++) {
    for (let sz = cz - reach; sz <= cz + reach; sz++) {
      // Sector CENTRE inside the radius — the same test the director's spot
      // search effectively applies, so the two agree about what is in band.
      const dx = (sx + 0.5) * sec.size - x
      const dz = (sz + 0.5) * sec.size - z
      if (dx * dx + dz * dz <= radius * radius) total += sectorPop(sx, sz, sec)
    }
  }
  return total
}

/**
 * THE PACING — L4D's four states, and its one rule: *"the algorithm adjusts
 * pacing, not difficulty. Amplitude is not changed, frequency is."*
 *
 * A director that made zombies hit harder when you were doing well would be
 * felt as cheating. One that sends them more often is felt as luck. So every
 * number here moves the SPAWN RATE and nothing else — no health, no damage,
 * no speed.
 *
 * The fourth state is the one that is easy to leave out and load-bearing:
 * PEAK_FADE waits for the fight you are already in to actually finish before
 * the relax clock starts. Without it a long fight eats the breather and the
 * valley never arrives.
 */
export enum Pace {
  BUILD_UP = 0,
  SUSTAIN = 1,
  PEAK_FADE = 2,
  RELAX = 3,
}

export interface HordePace {
  /**
   * Intensity gained per engaged body per tick — PRESSURE, where L4D reads
   * damage taken.
   *
   * That is a deliberate substitution, not an approximation of convenience:
   * a script cannot read another entity's state (the ctx sandbox has no such
   * capability, and widening it for a mood ring would be the wrong trade), so
   * the director cannot see a health bar. What it CAN see is how many bodies
   * are on you, through the same crowd index separation uses. Pressure and
   * damage are close relatives here — our zombies hurt you by being on you —
   * and the estimator only has to be good enough to shape a rhythm. Booth's
   * verdict on their own version applies: crude, yet the pacing works.
   */
  perPressed: number
  /** …and lost per tick while NOTHING is engaged. Intensity does not decay
   *  while a crowd is on you: that is what makes a long fight read as long
   *  instead of quietly relaxing underneath you. */
  decay: number
  /** m — a body this close to a pawn counts as engaged. */
  engageDist: number
  /** Intensity that ends BUILD_UP. */
  peakAt: number
  /** …and the level PEAK_FADE waits to fall back under before relaxing. */
  relaxAt: number
  /** Ticks of full pressure held after the peak (L4D: 3-5 s). */
  sustainTicks: number
  /** Ticks of calm before building again (L4D: 30-45 s). */
  relaxTicks: number
}

export const HORDE_PACE: HordePace = {
  // Six bodies pressing for ~5 s is a peak; one straggler brushing past is
  // not. The attack budget (2 concurrent windups) means six on you is already
  // the point where the fight is the only thing happening.
  perPressed: 0.00056,
  decay: 0.0016, // ~10 s of quiet from a full peak back to the floor
  engageDist: 7,
  peakAt: 1,
  relaxAt: 0.35,
  sustainTicks: 240, // 4 s
  relaxTicks: 2100, // 35 s
}

/**
 * Ask the doll to hibernate — the content half of ADR 0009. Call it every
 * tick with the distance to the nearest pawn (Infinity when there is none),
 * how deep in the crowd this creature stands, and its own vetoes.
 *
 * TWO independent reasons a doll is not worth simulating, and a creature
 * sleeps if EITHER holds (ADR 0012):
 *
 *  · **far** — nobody near enough to look at it. Held off by `trail`, so a
 *    creature that has been shot at from across the map still wakes up and
 *    walks over with a live body instead of sleeping through the trip.
 *  · **hidden** — near, but standing behind `lod.hideRanks` other bodies,
 *    where nothing it does with its doll can reach the screen. This one
 *    ignores `trail` on purpose: hunting you is exactly the state a crush is
 *    in, and vetoing on it is what left the LOD switched off in the only
 *    case that ever needed it.
 *
 * `busy` is the HARD veto and overrides both — a creature mid-swing must
 * keep a physical body or the swing has nothing to throw.
 *
 * The doll then grants or refuses on its own terms (mode 0, no stagger, no
 * clutch, no brace, tone recovered, unpossessed, unseated), so a creature
 * cannot hibernate its way out of a flinch however aggressive its policy is.
 */
export function askHibernate(
  st: PlayerState,
  lod: CreatureLod,
  opts: {
    nearestPawn: number
    /** Hard veto: mid-swing, mid-anything that needs a real body. */
    busy: boolean
    /** Soft veto: a last-seen trail worth walking with a live body. */
    trail?: boolean
    /** Dynamic bodies standing between this creature and its mark. */
    ranksAhead?: number
  },
): void {
  const d = st.doll
  // The trail only speaks for itself while the creature is close enough for a
  // live doll to be visible — see `CreatureLod.trailDist`. Beyond that a body
  // with somewhere to be sleeps on the way there.
  const trail = opts.trail === true && opts.nearestPawn <= lod.trailDist
  const far = !trail && opts.nearestPawn > (d.hibernating ? lod.wakeDist : lod.sleepDist)
  // Hysteresis on DEPTH, for the reason there is hysteresis on distance: the
  // ranks shuffle every tick, and a doll that strobes awake/asleep on the
  // boundary costs more than either state and looks worse than both. It takes
  // `hideRanks` bodies to fall asleep and one fewer to stay that way.
  //
  // The clamp is not decoration: at hideRanks 1 the eased threshold would be
  // 0, `ranksAhead >= 0` is true of everything, and a doll that went to sleep
  // could never wake up again. The sweep that chose this number found it.
  const need = Math.max(1, d.hibernating ? lod.hideRanks - 1 : lod.hideRanks)
  const hidden = lod.hideRanks > 0 && (opts.ranksAhead ?? 0) >= need
  d.hibernate = d.mode === 0 && !opts.busy && (far || hidden)
}

/** How far ahead the rayless depth estimate looks for occluders. The bodies
 *  that hide you are the ones near you — a rank 5 m ahead already covers most
 *  of a 12–20 m sightline — and 5 m is one cheap `ctx.peers` cell sweep. */
const RANK_EST_AHEAD = 5
/** Corridor half-width a peer must sit inside to count as "in front of me".
 *  Deliberately barely wider than the 0.32 m capsule the gaze ray actually
 *  collides with: a generous corridor over-counts, over-counting over-sleeps,
 *  and a doll popping awake at 15 m is worse than one kept a little too
 *  long. Under-sleeping is the safe error (ADR 0012's hysteresis absorbs the
 *  rest). */
const RANK_EST_LATERAL = 0.45
/** Ignore shoulder-to-shoulder neighbours: a body has to be genuinely AHEAD
 *  (not beside) to hide anything. */
const RANK_EST_MIN_AHEAD = 0.5

/**
 * Crowd depth WITHOUT the ray, for the band the gaze cannot serve: inside
 * `sleepDist` but outside a creature's own sense range the gaze ray never
 * runs, so `ranksAhead` read 0 there whatever stood in front — the crowd rule
 * that makes a crush cheap was structurally OFF for the whole arrival band,
 * and the arrival band is the one a player spends a wave WATCHING
 * (docs/horde.md, the approach scene; PLAN §4's "12–20 m depth blind spot").
 *
 * The estimate is a corridor count over `ctx.peers` — the phase-1 crowd index
 * already holds every body's position, so this costs one JS sweep and no wasm
 * at all: peers ahead of me toward the viewer, inside the width the ray
 * itself would have collided with. Same meaning as the ray's count (bodies
 * between me and the mark), same consumer (`askHibernate`'s `hidden` rule),
 * same hysteresis. Where the ray runs it stays the truth — it knows about
 * walls and trucks; this knows only the crowd, which is all the band needs.
 */
export function estimateRanks(ctx: Ctx, p: V3, tx: number, tz: number): number {
  let ranks = 0
  for (const peer of ctx.peers(p, RANK_EST_AHEAD)) {
    const ax = peer.x - p[0]
    const az = peer.z - p[2]
    const ahead = ax * tx + az * tz
    if (ahead < RANK_EST_MIN_AHEAD) continue
    const lat = ax * tz - az * tx
    if (lat > RANK_EST_LATERAL || lat < -RANK_EST_LATERAL) continue
    ranks++
  }
  return ranks
}

/**
 * The horde's ATTACK BUDGET: how many creatures may be MID-STRIKE at once.
 *
 * A crush measured 8 of 60 zombies winding up at the same instant, which is
 * not difficulty — it is illegibility. Every strike telegraphs for 0.4 s, and
 * eight simultaneous telegraphs are a wall, not a warning.
 *
 * The budget counts creatures *currently swinging*, not creatures starting to
 * swing. Capping starts-per-tick reads like the same thing and is not: a
 * 24-tick windup means 24 ticks' worth of starts can be in the air together,
 * which is how the first version of this let all twelve through.
 *
 * So it takes two calls. A creature already mid-swing declares itself with
 * `holdAttack` every tick; one that wants to begin asks `claimAttack`, as the
 * LAST term of its windup condition so only a creature that would otherwise
 * have swung spends a token. The gate reads LAST tick's total (this tick's is
 * still being filled in, in whatever order entities happen to run) plus the
 * claims already granted this tick — one tick of lag against a 24-tick swing.
 *
 * Note what this does NOT change: throughput. A token is held for the windup
 * (~24 ticks) while the swinger's own cooldown is ~150, so a crowd's natural
 * rate sits well under the ceiling and total damage is unchanged — the
 * strikes simply arrive spread out instead of in a clump. Losers keep
 * pressing and take the next free token, and a winner drops out of contention
 * for its whole cooldown, so the turn rotates without anyone scheduling it.
 */
interface BudgetState {
  tick: number
  now: number // declared mid-swing/mid-tumble so far this tick
  prev: number // …the completed total from last tick, which is what gates
  claims: number // tokens granted this tick
}

/**
 * A horde budget is WORLD state that no single creature owns, so it cannot
 * live in `ctx.state` — but it must not be a module global either: the bench
 * builds worlds back-to-back and a multi-room host runs several at once, and
 * a global would couple their budgets through nothing but module identity
 * (ADR 0027). Keyed on `ctx.worldKey`, each world carries its own; WeakMap so
 * a dead world's entry goes with it. Never iterated, so determinism is
 * untouched. The tick roll lives here too: first caller of a tick retires
 * last tick's total, exactly as the old per-module counters did.
 */
const budgetIn = (map: WeakMap<object, BudgetState>, ctx: Ctx): BudgetState => {
  let b = map.get(ctx.worldKey)
  if (b === undefined) {
    b = { tick: -1, now: 0, prev: 0, claims: 0 }
    map.set(ctx.worldKey, b)
  }
  if (ctx.tick !== b.tick) {
    b.tick = ctx.tick
    b.prev = b.now
    b.now = 0
    b.claims = 0
  }
  return b
}

const atkBudgets = new WeakMap<object, BudgetState>()

/** Declare that this creature is mid-strike on this tick. Call it every tick
 *  the windup is live, or the budget forgets it and lets another one in. */
export function holdAttack(ctx: Ctx): void {
  budgetIn(atkBudgets, ctx).now++
}

/** May this creature START a strike? Grants a token if the horde is under
 *  budget. Call LAST in the windup condition — `&&` short-circuits, so an
 *  out-of-range creature never spends one. */
export function claimAttack(ctx: Ctx, max: number): boolean {
  const b = budgetIn(atkBudgets, ctx)
  if (b.prev + b.claims >= max) return false
  b.claims++
  b.now++
  return true
}

/**
 * True when this tick's full think may be skipped. The capsule keeps its
 * velocity between thinks, so a strided creature walks in a straight line
 * for a few ticks instead of stopping — which is what a shambler does anyway.
 * Staggered by entity id so a horde thinks in rotation, never all at once.
 *
 * Anything a creature counts in TICKS (a wander leg, a cooldown) must be
 * decremented by `lod.stride` on the ticks it does think, or its clocks run
 * slow by exactly the stride — see the zombie's wander leg.
 */
export function lodSkipsThink(ctx: Ctx, st: PlayerState, lod: CreatureLod): boolean {
  return st.doll.hibernating && (ctx.tick + ctx.id) % lod.stride !== 0
}

/**
 * The speed² below which a body counts as STILL, from the doll's own gate
 * (`STILL_SPEED`) rather than a number retyped beside it. A creature that
 * writes muscle targets must stop while its doll is settled and silent, or
 * the motor writes keep the island awake and it never sleeps to zero cost.
 */
export const STILL_SQ = STILL_SPEED * STILL_SPEED

/**
 * The tumble budget's two calls, the same shape as the attack budget above and
 * for the same reason: a creature cannot know how many OTHERS are already
 * mid-crash, and that is the only number that matters here.
 *
 * A body already tumbling loudly holds its slot with `holdTumble` every tick;
 * a body that has just crashed asks `claimTumble`. Refused, it goes QUIET —
 * it falls under physics but skips the behaviour stack, which is nearly all of
 * a ragdoll's cost.
 *
 * A quiet body does not get up. That is fine and even good for a horde — a
 * crowd that rises in a staggered trickle reads better than one that stands up
 * in unison — but it does mean the request must be RE-EVALUATED, never latched:
 * a body that goes quiet in the far field must come loud again when you walk
 * over to it, which is what `askQuietTumble` does every tick.
 */
const tumbleBudgets = new WeakMap<object, BudgetState>()

/** Declare that this creature is mid-tumble and running loud this tick. */
function holdTumble(ctx: Ctx): void {
  budgetIn(tumbleBudgets, ctx).now++
}

/** May this creature tumble LOUD? Gates on last tick's completed total plus
 *  the claims already granted this tick — one tick of lag against a crash that
 *  lasts hundreds. */
function claimTumble(ctx: Ctx, max: number): boolean {
  const b = budgetIn(tumbleBudgets, ctx)
  if (b.prev + b.claims >= max) return false
  b.claims++
  b.now++
  return true
}

/**
 * The phantom-transition budget (ADR 0047) — the attack budget's shape a
 * third time, because the number that matters is again one no creature can
 * know alone: how many OTHERS are flipping this tick. A demote or promote
 * re-inserts colliders into the broadphase, and the `setEnabled` probe
 * (PLAN §4) measured what unbudgeted transitions cost a frame. One shared
 * budget covers both directions; the correctness-critical promotes (a pawn
 * already inside the urgent ring, a landed hit) bypass it at the call site,
 * because a refused promote is a body a bullet passes through.
 */
const phantomBudgets = new WeakMap<object, BudgetState>()

/** May this creature flip between phantom and physical this tick? */
export function claimPhantomFlip(ctx: Ctx, max: number): boolean {
  const b = budgetIn(phantomBudgets, ctx)
  if (b.prev + b.claims >= max) return false
  b.claims++
  b.now++
  return true
}

/**
 * Set `st.doll.quiet` for a creature that is (or is not) worth tumbling in
 * full. Call every tick — the request is re-derived, never latched, so a body
 * that fell quietly in the far field stands up properly once someone walks
 * over to look at it.
 *
 * Loud needs BOTH: worth watching (near, and not behind the crowd), and a free
 * slot in the horde's tumble budget. Otherwise quiet — it still falls under
 * physics, it just stops reasoning about the fall.
 */
export function askQuietTumble(
  ctx: Ctx,
  st: PlayerState,
  lod: CreatureLod,
  opts: { nearestPawn: number; ranksAhead?: number },
): void {
  const d = st.doll
  if (d.mode !== 1) {
    d.quiet = false // not tumbling — nothing to be quiet about
    return
  }
  // Worth watching? The same two questions the doll LOD asks: near enough to
  // look at, and not standing behind the crowd.
  const seen =
    opts.nearestPawn <= lod.sleepDist &&
    (lod.hideRanks <= 0 || (opts.ranksAhead ?? 0) < lod.hideRanks)
  if (!seen) {
    d.quiet = true // out of sight, whatever the budget says
    return
  }
  // A tumble that has ALREADY been granted keeps its slot rather than
  // re-auditioning every tick — a body flickering between regimes mid-fall
  // would stutter. Only a fresh crash competes, which is the case that
  // matters: a truck through a pack makes seven of them on one tick.
  if (!d.quiet && d.ragTicks > 1) {
    holdTumble(ctx)
    return
  }
  d.quiet = !claimTumble(ctx, lod.tumbleBudget)
}
