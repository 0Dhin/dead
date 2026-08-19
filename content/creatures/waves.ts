/**
 * THE WAVE SYSTEM — the horde as discrete rounds, and the ledger that scores
 * them (docs/decisions/0036-a-wave-is-a-quota-and-a-clear.md).
 *
 * A CATEGORY MODULE, beside the folders rather than inside one, for the
 * portability reason (P3): the Director reads the quota, the creatures report
 * their deaths, and neither may reach into the other's folder. It sits here
 * rather than in `kit.ts` because `kit.ts` is the horde's *behaviour* library —
 * LOD, budgets, sectors, the things a single creature asks about itself — and a
 * round is a fact about the MATCH. They were one file for exactly as long as it
 * took the wave block to be appended to the bottom of that one at the wrong
 * indentation, which is its own argument.
 *
 * Two halves, and they are opposite directions of the same loop:
 *
 *   THE QUOTA  — what wave N is made of. Pure arithmetic on the wave number,
 *                no state, no rng, so every replica agrees by construction.
 *   THE LEDGER — what the player did to it. Deaths, reported by the dying
 *                creature and drained by the Director.
 */

import type { Ctx } from '@schizo/engine'

// ---------------------------------------------------------------------------
// The quota
// ---------------------------------------------------------------------------

export interface WaveVariantConfig {
  defName: string
  /** Score for killing one. Paid on the DEATH, not on the body leaving the
   *  world — see the ledger below for why that distinction is the whole
   *  reason this module exists. */
  points: number
  /** Identity height vs the adult capsule (ADR 0007). Avatar auto-fit scales
   *  the VRM to this, so a short authored mesh still reads short only if the
   *  capsule is short too. Omitted = 1. */
  height?: number
  /** How many of this variant appear at `wave`. Must be a PURE function of the
   *  wave number: it is evaluated independently on every replica and on the
   *  hub, and nothing reconciles them if they disagree. */
  count(wave: number): number
}

/**
 * Ramps, written so the FIRST wave a variant appears on is the wave its
 * comment claims.
 *
 * The three ramps below used to read `Math.floor((wave - 4) * 0.6)` and
 * `Math.floor((wave - 9) * 0.4)` under `wave >= 5` and `wave >= 10` gates, and
 * both lied: `Math.floor(1 × 0.6)` is 0, so the first tank landed on wave 6,
 * and `Math.floor(0.4)` and `Math.floor(0.8)` are both 0, so the first super
 * landed on wave 12 — two waves after the gate, with 10 and 11 evaluating the
 * guard, passing it, and producing nothing. `rampFrom` makes the gate and the
 * first body the same fact, because they are now the same expression.
 */
const rampFrom = (first: number, per: number, cap: number) => (wave: number): number =>
  wave < first ? 0 : Math.min(cap, Math.max(1, Math.floor((wave - first) * per) + 1))

export const WAVE_VARIANTS: readonly WaveVariantConfig[] = [
  {
    defName: 'zombie',
    points: 10,
    // The body of every wave. Linear, and the only ramp with no gate.
    count: (wave) => Math.min(40, 10 + wave * 2),
  },
  {
    defName: 'zombie-tiny',
    points: 20,
    // Authored ~half an adult in Blender. Floor is MORPH_RANGE.min (0.5).
    height: 0.58,
    // Two per wave from 5 — the fast ones arrive in pairs or they read as one
    // stray rather than a change in the fight.
    count: (wave) => (wave < 5 ? 0 : Math.min(12, (wave - 4) * 2)),
  },
  {
    defName: 'zombie-tank',
    points: 50,
    height: 1.28,
    // One from wave 5, a second at 7, then every other wave to six. Slow,
    // because a tank is a problem you solve rather than a body you clear.
    count: rampFrom(5, 0.5, 6),
  },
  {
    defName: 'zombie-super',
    points: 100,
    height: 1.18,
    // One from wave 10, and rarely more. The elite is an event.
    count: rampFrom(10, 0.34, 3),
  },
]

/**
 * Ticks of quiet between waves — the breather, and the only moment the map is
 * empty.
 *
 * FOUR SECONDS, down from eight. The old number was picked as "long enough to
 * reload and pick a corner" without measuring either: a deagle reloads in 66
 * ticks and 90 from empty (`content/weapons/deagle/entity.ts` MAG), so eight
 * seconds was over FIVE TIMES the longest reload in the game. What that buys
 * is not safety, it is dead air — the map is empty, nothing is arriving, and
 * the player stands watching a number count down from 8.
 *
 * 240 is still ~2.7× an empty reload, which leaves the beat the breather is
 * for (reload, reposition, look at the score) and removes the wait.
 *
 * If waves should ever get less generous as they climb, this is where a ramp
 * goes — a pure function of the wave number, like the quotas above it. It is a
 * flat number today because a curve nobody has felt is a guess.
 */
export const WAVE_PAUSE_TICKS = 240

/** First wave number. */
export const WAVE_START = 1

/**
 * Body HP at `wave`. +4 % a round after the first, hard-capped at 1.5×.
 *
 * The one-tap window (below) is the feel lever; this is the residual so a
 * late tank is a longer problem than an early one without becoming a magazine
 * sink. Wave 1 is identity, so a spawn that never heard a wave number still
 * matches the authored `MAX_HEALTH`.
 */
export const WAVE_HP_PER = 0.04
export const WAVE_HP_CAP = 1.5

export function waveHealth(base: number, wave: number): number {
  const n = wave < 1 ? 1 : wave
  const scale = Math.min(WAVE_HP_CAP, 1 + (n - 1) * WAVE_HP_PER)
  return Math.round(base * scale)
}

/**
 * Does a headshot dump the bar on this body?
 *
 * `lethal` is the variant's identity (tiny always, tank never). `until` is
 * the last wave that still grants it — omit for forever. A missing wave
 * number is wave 1, so tests and bootstrap keep the authored contract.
 */
export function waveHeadshotLethal(lethal: boolean, until: number | undefined, wave: number): boolean {
  if (!lethal) return false
  if (until === undefined) return true
  const n = wave < 1 ? 1 : wave
  return n <= until
}

/** Round stamped on a spawn, or 1 when nobody said. */
export const spawnWave = (params: { wave?: unknown }): number =>
  typeof params.wave === 'number' && params.wave >= 1 ? params.wave : 1

/** Total bodies in wave `n`. */
export const waveSize = (wave: number): number =>
  WAVE_VARIANTS.reduce((sum, v) => sum + v.count(wave), 0)

/**
 * A wave's spawn order: every variant's quota, INTERLEAVED by round-robin
 * rather than shuffled. Deterministic with no rng spend, and a wave reads as a
 * mix from its first body — tinies and tanks walk out beside the normals
 * instead of arriving as a second act.
 *
 * Returns variant INDICES into {@link WAVE_VARIANTS}, because the queue is
 * replicated state and an index is one byte where a def name is a string.
 */
export function buildWaveQueue(wave: number): { queue: number[]; total: number } {
  const counts = WAVE_VARIANTS.map((v) => v.count(wave))
  const total = counts.reduce((a, b) => a + b, 0)
  const queue: number[] = []
  // Bounded: at most one productive iteration per placement, and the `* 4`
  // slack covers the variants whose counts are 0 this wave.
  for (let n = 0; queue.length < total && n < total * 4 + WAVE_VARIANTS.length; n++) {
    const i = n % WAVE_VARIANTS.length
    if (counts[i]! > 0) {
      counts[i]!--
      queue.push(i)
    }
  }
  return { queue, total }
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

/**
 * DEATHS ARE REPORTED, NOT INFERRED, and that is the correction this module
 * was built for.
 *
 * The Director used to count deaths by watching `ctx.entityIds(def).length`
 * fall between ticks. A script cannot read another entity's state, so it looked
 * like the only option — but SIX things remove a wave body and only two of them
 * are deaths: a corpse finishing its fade, a variant corpse despawning, a
 * DOWNED body retiring past the band, a live walker retiring past the band, and
 * the stale-trail retirement on each brain. Every one of them paid full points.
 *
 * Measured on the shipped build before this: a pawn teleported 500 m every 400
 * ticks, firing ZERO shots, reached wave 9 with 2,310 points and 217 bodies
 * spawned — the entire cumulative quota, walked away from and paid for. Driving
 * the truck through a pack and not stopping did the same. The Director's own
 * comment called it "a corner the approximation can absorb"; it was the
 * dominant strategy.
 *
 * The signal costs no framework capability. A creature knows perfectly well
 * that it died — it is the code that sets its own health to 0 — so it says so,
 * and the Director drains what was said. What it cannot do is hand that fact
 * over through `ctx.state`, which is why this is a module-level ledger.
 *
 * WORLD-KEYED, NOT A MODULE GLOBAL, for the reason ADR 0027 gives about the
 * attack budget beside it in `kit.ts`: the bench builds worlds back-to-back and
 * a multi-room host runs several at once, and a global would couple their
 * scores through nothing but module identity. WeakMap, so a dead world's ledger
 * goes with it.
 *
 * DETERMINISM. The store is an array indexed by variant, never an iterated map,
 * so no ordering exists to disagree about. It is also not `ctx.state` and never
 * reaches the wire or the world hash: both ends run on whoever owns the
 * entities (the hub in a match, the client in solo), so both ends see the same
 * deaths without anything being replicated.
 */
const deathLedgers = new WeakMap<object, number[]>()

const ledgerIn = (ctx: Ctx): number[] => {
  let l = deathLedgers.get(ctx.worldKey)
  if (l === undefined) {
    l = WAVE_VARIANTS.map(() => 0)
    deathLedgers.set(ctx.worldKey, l)
  }
  return l
}

/** defName → index in {@link WAVE_VARIANTS}. Built once; a plain object rather
 *  than a Map because it is only ever read by key. */
const INDEX_OF: Record<string, number> = {}
for (let i = 0; i < WAVE_VARIANTS.length; i++) INDEX_OF[WAVE_VARIANTS[i]!.defName] = i

/**
 * "I just died." Call it on the 0-crossing — the same edge that triggers the
 * death anim and the crash — and exactly once per life.
 *
 * A def that is not a wave variant is silently ignored, so a creature may call
 * this unconditionally without knowing whether the game it is in has waves.
 */
export function reportDeath(ctx: Ctx, defName: string): void {
  const i = INDEX_OF[defName]
  if (i === undefined) return
  ledgerIn(ctx)[i]!++
}

/**
 * Take everything banked since the last drain, and clear it.
 *
 * Drained rather than read, so a Director that ticks every sixth tick still
 * scores every death, and so nothing is counted twice. The caller is the only
 * consumer by construction — there is one Director.
 */
export function drainDeaths(ctx: Ctx): { kills: number; points: number } {
  const l = ledgerIn(ctx)
  let kills = 0
  let points = 0
  for (let i = 0; i < l.length; i++) {
    const n = l[i]!
    if (n === 0) continue
    kills += n
    points += n * WAVE_VARIANTS[i]!.points
    l[i] = 0
  }
  return { kills, points }
}
