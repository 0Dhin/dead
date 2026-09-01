import type { PoseClipCtx, PoseClipSource } from '@schizo/client/def'
import { CLIPS, type Clip } from '../clips/sample'
import { GOLDEN_FRAC } from './zombie-brain'
import { applyClipToRig, applyGaitClip, band, blendWeights, type Angles } from '../clips/rig.view'
import type { ZombieSpeedRow } from './speeds'

/**
 * THE ZOMBIE'S AUTHORED WALK — a baked clip driving the drawn gait
 * (docs/animation-scale.md §3, the "drawn" tier).
 *
 * RENDER domain (`.view.ts`), so the trig below is legal — the determinism
 * guard scans sim files, and nothing here reaches a motor.
 *
 * ── WHY THE DRAWN LANE AND NOT THE MUSCLES ────────────────────────────────
 *
 * A zombie has two bodies. The DRAWN one (this) is the prim rig every zombie
 * has, LOD-strided, wearing a VRM. The ACTED one is the doll — 13 physics
 * parts, bounded to ~10 awake bodies, hibernating past 20 m (ADR 0009).
 *
 * A walk belongs here because this is where a walk is SEEN, and because
 * locomotion is the capsule's: the body's position comes from its velocity,
 * not from its legs. A clip driving leg motors would be arguing with
 * `LUNGE_SPEED` about where the body is. The swipe went to the muscles for the
 * opposite reason — a strike is a physical event that wants interrupting.
 *
 * ── WHY THE DOLL RETARGET IS REUSED VERBATIM ──────────────────────────────
 *
 * Because the two skeletons rest the same way. The prim rig hangs `armL` down
 * from the chest and `thighL` down from the pelvis (`pawnView().rig.bones`);
 * the doll rests identically (`dollParts`). Both express a joint as the child's
 * rotation relative to its parent in the body frame. So the rotations
 * `retargetToDoll` already produces ARE the rotations the rig wants — this file
 * is a name map and a quaternion→euler conversion, not a second retarget.
 *
 * One caveat, and it was NOT inert: the doll retarget clamps its hinges to the
 * doll's anatomical cones, and the drawn rig has none. A walking knee is
 * nowhere near the doll's ±2.2 rad, but the ANKLE is — measured, `zombieWalk`
 * reaches 0.483 against a 0.5 limit, so the drawn toe-off was being flattened
 * by a constraint that belongs to a physics body. The rig path therefore asks
 * for the pose UNCLAMPED (`retargetToDoll(..., false)`), and
 * `site/test/clip-gait.test.ts` pins both halves.
 *
 * ── WHAT MAKES THE FEET STAY ON THE GROUND ────────────────────────────────
 *
 * The clip is sampled on the rig's DISTANCE-driven phase, never on wall time.
 * The rig advances `phase += speed·dt·2π / stride`, so one cycle of the clip
 * always covers exactly `stride` metres of ground. Declaring each clip's own
 * measured stride (`STRIDE_PER_CYCLE`) is what makes that lock exact, and it is
 * why the clip needs no speed of its own: it plays as fast as the body walks.
 */

interface WalkClip {
  clip: Clip
  /**
   * Metres of ground per full cycle. MEASURED off the baked table by running
   * the source skeleton's FK with the hips held at rest and taking the foot's
   * fore-aft excursion (one step), doubled — a cycle is two steps.
   *
   * With the clip's own `duration` this fixes its NATIVE SPEED — the metres per
   * second it was animated at (`nativeSpeed`). That number is not a free
   * parameter and it is the whole of `TEMPO_OK` below: the phase lock forces
   * the playback rate to `bodySpeed / nativeSpeed`, so a clip authored at
   * 0.68 m/s worn by a body that shambles at 1.1 plays 1.6× fast whatever
   * anyone wants.
   */
  strideM: number
  /** Where this clip's LEFT heel actually strikes, in normalised clip time,
   *  measured the same way (the frame at which `foot.L` is lowest relative to
   *  the hips). Sampling is shifted by the difference from `RIG_STRIKE_P` so
   *  the IK plants a foot that is genuinely down. */
  strikeP: number
}

/**
 * The walks a zombie MAY have — a pool, not a pair.
 *
 * A single authored clip is worse than the generator it replaces in the one
 * way a horde cannot afford: every body walks identically, forever. The
 * procedural gait already fights that with `signature` — a per-id phase
 * offset, stride scale and limp — and a clip does not get that for free. So
 * the variation is stacked rather than swapped: a coarse, visible split in
 * CHARACTER, with the signature's continuous variation on top.
 *
 * THE SPLIT IS NOT FREE, and pretending it was is what went wrong. These two
 * are animated at 1.09 and 0.68 m/s, and a phase-locked clip plays at
 * `bodySpeed / nativeSpeed` whatever anyone wants — so handing them out on id
 * parity dressed half of every crowd of normal zombies in a clip that ran 1.6×
 * fast. `poolFor` therefore filters this list per variant before the id gets a
 * say, which is why it is a POOL: which of these a body may wear is a fact
 * about how fast that body moves, and the tank ends up in the slow one because
 * it is genuinely the tank's clip.
 *
 * The coarse split survives wherever the bank can afford it — both CHASE clips
 * fit a normal and a super, which is the gait a player actually watches.
 * Getting it back for the walk wants a third baked clip near 1.1 m/s.
 *
 * `zombieWalkFwdLoop` is deliberately NOT here. Measured, its feet strike
 * 0.12 of a cycle apart instead of half a cycle — it is a drag, not an
 * alternating walk, and the foot IK has no correct footfall to plant on. It
 * remains in the bank for a shuffle that wants it.
 */
const WALKS: readonly WalkClip[] = [
  // L strike p=0.34, R p=0.91 — a clean alternating cycle, ~0.73 m per step.
  { clip: CLIPS.zombieWalk!, strideM: 1.45, strikeP: 0.34 },
  // L strike p=0.29, R p=0.83 — longer, slower, heavier. ~0.99 m per step.
  { clip: CLIPS.zombieWalk2!, strideM: 1.98, strikeP: 0.29 },
]

/**
 * …and the CHASE, which the walks cannot cover.
 *
 * A clip is authored at one speed. `zombieWalk` covers 1.45 m per 1.33 s cycle
 * — ≈1.1 m/s, `SHAMBLE_SPEED` almost exactly — and phase-locking keeps its feet
 * planted at any pace, but a walk driven at a 3.4 m/s lurch plays THREE TIMES
 * OVER and reads as a sped-up walk rather than a run. That is why the clip used
 * to hand back to the generator at chase speed, which meant the authored motion
 * disappeared at precisely the moment a player was looking at it.
 *
 * So the chase gets its own clips. Measured the same way: both alternate
 * cleanly (0.47 and 0.50 of a cycle apart) and both are near-native at a
 * lurch — 2.92 and 2.55 m/s against 3.4, so ~1.2× rather than ~3×.
 *
 * `runAnime` is rejected despite being the fastest: its feet strike 0.33 of a
 * cycle apart, not half, so the foot IK has no honest footfall to plant on —
 * the same disqualification `zombieWalkFwdLoop` earned.
 *
 * Two of them for the same reason there are two walks: 2 × 2 gives a crowd four
 * gaits off the entity id, and neither of a pair is dead weight.
 */
const RUNS: readonly WalkClip[] = [
  // L strike p=0.29, R p=0.76. Fast and light — 2.07 m per cycle at 2.92 m/s.
  { clip: CLIPS.sprintLoop!, strideM: 2.07, strikeP: 0.29 },
  // L strike p=0.18, R p=0.68. Longer, more laboured — 2.34 m at 2.55 m/s.
  { clip: CLIPS.jogFwdLoop!, strideM: 2.34, strikeP: 0.18 },
]

/**
 * THE IDLE — the posture a zombie stands in with nothing to chase.
 *
 * No stride and no footfall: it is sampled on a wall clock (`idleT`), not on
 * the gait phase, because there is no ground going past to lock to.
 *
 * It is a SUPPLEMENT, not a replacement, and the measurement says why: this
 * clip moves the hand 1.5 cm over its 1.33 s loop. The generated idle
 * underneath it already does contrapposto weight shifts, breathing and three
 * kinds of periodic idle break, and none of that should be thrown away for a
 * subtle sway. What the clip adds is the thing the generator cannot: a zombie's
 * POSTURE — hunched, arms hanging wrong — instead of a human's ready stance.
 */
const IDLE = CLIPS.zombieIdleLoop!
/** Seconds of the idle loop per real second. Slower than authored: a zombie at
 *  rest should look barely animate, and the clip's own 1.33 s cadence reads
 *  faster than that on a body doing nothing else. */
const IDLE_RATE = 0.6
/** How much of the idle posture the clip takes. Short of 1 on purpose — the
 *  generated weight shifts and idle breaks have to still read through it. */
const IDLE_AUTHORITY = 0.75
/**
 * …and the idle's SPINE is held back further, because the clip folds too far.
 *
 * MEASURED off the baked table: `zombieIdleLoop` carries −88°..−82° of spine
 * pitch against `zombieWalk`'s −54°..−45°. Taken at face value that stands a
 * zombie almost horizontal — and folded FURTHER at rest than it is mid-stride,
 * which is backwards for a body that should straighten a little when it has
 * nowhere to be.
 *
 * The rule, rather than a number picked off a screenshot: a standing zombie
 * folds somewhat LESS than a walking one. 0.3 per spine bone against the
 * locomotion clips' 0.5 puts the idle near 38° where the walk sits at ~50°.
 * The limbs keep full `IDLE_AUTHORITY` — it is only the fold that overshoots.
 */
const IDLE_SPINE = 0.3

/**
 * ── THE TEMPO RULE ────────────────────────────────────────────────────────
 *
 * A phase-locked clip has no say in how fast it plays. The rig advances
 * `phase += speed·dt·2π / stride` so the feet stay on the ground, which fixes
 * the playback rate at `bodySpeed / nativeSpeed` — and a clip shown far from
 * the tempo it was animated at reads as a different, worse animation. Measured
 * across the bank and the four variants, at each one's own SHAMBLE anchor,
 * where the walk clip owns the pose outright:
 *
 * ```
 *   variant        shamble   zombieWalk (1.09 m/s)   zombieWalk2 (0.68 m/s)
 *   zombie          1.10          1.01x                    1.62x
 *   zombie-tank     0.45          0.41x                    0.66x
 *   zombie-tiny     2.40          2.20x                    3.53x
 *   zombie-super    1.00          0.92x                    1.47x
 * ```
 *
 * The clip was being picked by id parity alone, so HALF of every crowd of
 * normal zombies wore `zombieWalk2` at 1.62× while merely shambling. That is
 * not a subtle miss. Its stride is LONGER, so its cycle is actually slower
 * (1.11 steps/s against 1.52) while everything inside the cycle runs 1.6× fast
 * — the arm swing and weight shift whip while the legs stride long and slow.
 * Gesture decoupled from cadence is precisely what "walking and flailing their
 * arms, a bit too fast" describes, and it was reported as happening SOMETIMES,
 * which is the other half of the crowd looking correct.
 *
 * This is the same bug the blend band already fixed and this half did not
 * inherit: the band moved to `runFrac` because "a window written in m/s is
 * written for one body", and then the CLIP CHOICE stayed a coin flip that knew
 * nothing about which body it was dressing.
 *
 * So the pool is filtered per variant, at that variant's own anchor, and
 * whatever survives yields authority in proportion to what stretch is left.
 * The generated gait underneath is tempo-correct by construction — it has no
 * authored cadence to be wrong about — so handing it the difference is not a
 * degradation, it is the honest fallback.
 */

/** Metres per second the clip was ANIMATED at. Derived, never declared: the
 *  stride is measured off the table and the duration is the table's, so a third
 *  number could only ever disagree with the two that are already facts. */
const nativeSpeed = (g: WalkClip): number => g.strideM / g.clip.duration

/** How far from its authored tempo a clip is asked to play. Symmetric — 2
 *  means twice as fast OR half as fast, because both look equally wrong. */
const stretchAt = (g: WalkClip, speed: number): number => {
  const rate = speed / nativeSpeed(g)
  return rate >= 1 ? rate : 1 / rate
}

/**
 * Within this factor of its authored tempo a clip is drawn as authored.
 *
 * 1.35 is not a taste: it is the value that separates the shipped bank into the
 * right piles. Quoted as STRETCH, which is what it is compared against — the
 * symmetric measure, so a clip played at 0.92× of its authored tempo reads here
 * as 1.09 rather than as a number that would wave anything through:
 *
 * ```
 *                        zombieWalk  zombieWalk2   sprintLoop  jogFwdLoop
 *   zombie   @1.10/3.40     1.01        1.62          1.16        1.33
 *   super    @1.00/3.20     1.09        1.47          1.09        1.25
 * ```
 *
 * So it keeps `zombieWalk` on both, drops `zombieWalk2` from both, and — the
 * part worth having — keeps BOTH chase clips on both, so the gait a player
 * actually watches keeps its coarse variety.
 *
 * The window is genuinely narrow, and both walls are a clip: below **1.332**
 * the normal loses `jogFwdLoop` and the chase pair with it; at **1.473**
 * `zombieWalk2` returns to the super (and at 1.620 to the normal), which is the
 * bug this exists to stop. 1.35 sits in `[1.332, 1.473)` with room on the side
 * that matters. `site/test/clip-gait.test.ts` pins both walls, so a rebake that
 * moves a clip's duration fails here rather than quietly re-admitting one.
 */
const TEMPO_OK = 1.35
/** …and past this a clip is mostly decoration, so the generated gait carries
 *  it. 2.5 rather than 2 because the TINY zombie's best walk is 2.20× and the
 *  clip's POSTURE — hunched, arms hanging wrong — is still worth most of that
 *  body's silhouette even when its cadence is not worth trusting. */
const TEMPO_MAX = 2.5
/** How much a hopelessly-stretched clip still keeps. Not 0: the posture is the
 *  reason the clip is here at all, and a zombie that straightened into the
 *  generator's ready stance whenever its tempo drifted would be a worse bug
 *  than the one this fixes. */
const TEMPO_FLOOR = 0.3

/** A clip's authority, judged at the speed it EXISTS to draw — its variant's
 *  own anchor, not the live speed. Per variant and constant, so a body
 *  navigating a corner does not watch its own animation fade in and out. */
const tempoAuthority = (g: WalkClip, anchor: number): number =>
  1 - band(stretchAt(g, anchor), TEMPO_OK, TEMPO_MAX) * (1 - TEMPO_FLOOR)

/**
 * The clips of a pool this variant may actually wear, judged at `anchor`.
 *
 * Everything inside `TEMPO_OK` survives, which keeps the variety wherever the
 * bank can afford it. When nothing does, the single least-stretched clip is
 * used rather than none: a body still needs a walk, and `tempoAuthority` is
 * what stops a bad one shouting.
 */
function poolFor(all: readonly WalkClip[], anchor: number): readonly WalkClip[] {
  const fits = all.filter((g) => stretchAt(g, anchor) <= TEMPO_OK)
  if (fits.length > 0) return fits
  let best = all[0]!
  for (const g of all) if (stretchAt(g, anchor) < stretchAt(best, anchor)) best = g
  return [best]
}

/**
 * Which clip of a pool this body wears, from its id alone.
 *
 * The same rule `signature` uses and for the same reasons: the id is already
 * replicated, so every client picks the same clip with nothing on the wire and
 * nothing in state, and a body keeps it for life instead of changing it when
 * something re-sorts.
 *
 * An irrational multiple rather than `id % n`, because ids arrive from an
 * incrementing counter and a modulo would lay the pool out in a perfect stripe
 * — every other body in a spawn wave marching the same way as its
 * neighbour-but-one.
 */
export const pickIndex = (id: number, n: number, mul: number): number => {
  if (n <= 1) return 0
  const f = id * mul
  return Math.min(n - 1, Math.floor((f - Math.floor(f)) * n))
}

/** …and the chase clip comes off a DIFFERENT irrational multiple, so a body's
 *  run is not implied by its walk. */
const RUN_MUL = 0.754877666246693

/**
 * Where the bands sit on the walk→run blend.
 *
 * Stated in `runFrac`, NOT in m/s, and that is a correctness matter rather
 * than a style one. `runFrac` is 0 at a creature's own walk anchor and 1 at its
 * own run anchor (`RigDef.gait`, which the zombie kit feeds from each variant's
 * speed row), so a band written here is right for every variant at once.
 *
 * The m/s version this replaced was calibrated for the normal zombie and wrong
 * for two of the other three: with a `[1.4, 2.8]` m/s window the TINY zombie
 * (chase 1.4) never left its walk clip even at a full sprint, and the SUPER
 * zombie (shamble 2.4) was already past the window while merely wandering.
 */
const RUN_IN = 0.35 // runFrac where the run clip starts to take over…
const RUN_FULL = 0.8 // …and where it owns the stride outright

/**
 * The idle→locomotion handover, in m/s.
 *
 * This was a HARD CUT — `if (speed <= 0.25) return applyIdle(...)` — and the
 * two sides of it have nothing in common: the idle is sampled on a wall clock
 * and folds its spine at 0.3, the gait is sampled on the distance phase and
 * folds at 0.5. So a body crossing 0.25 m/s changed sampling basis and spine
 * angle on one frame. A zombie jostled in a crowd, or pulling up to swipe, sits
 * right on that number and pops every time it does — the other half of the
 * "jarring" report.
 *
 * A BAND rather than hysteresis, deliberately. Hysteresis needs state, and this
 * policy is re-run from scratch on every posed frame for every body (the
 * `choiceFromSpec` trap, one layer up); a band is a pure function of a speed
 * that the rig has already EMA-smoothed, and it cannot chatter because it never
 * decides anything — it weighs.
 *
 * Straddling 0.25 keeps agreeing with the rig's own `canIdle` gate, which
 * schedules the generated idle breaks at the same number.
 */
const IDLE_OUT = 0.1 // at or below this the body is standing…
const IDLE_IN = 0.45 // …and at or above it, walking

/** 0 at a walk, 1 at a run, smooth between — the axis both the pose blend and
 *  the stride lerp ride, so they cannot disagree about which gait is showing. */
const runBlend = (runFrac: number): number => band(runFrac, RUN_IN, RUN_FULL)

/** Scratch for the three-layer blend, reused every call. `apply` runs once per
 *  drawn body per posed frame — a fresh array here is the allocation
 *  `docs/performance.md` bans from `pose()`, and at 200 zombies it is tens of
 *  thousands a second. Safe as module state for the reason `rig.view.ts`'s own
 *  `pose`/`euler` scratch is: a frame is single-threaded, and both are written
 *  and consumed inside one call. */
const WANT = [0, 0, 0]
const LERP = [0, 0, 0]

/**
 * The zombie gait, bound to ONE variant's speed row.
 *
 * A factory rather than a constant because the clip choice is now a function of
 * the body being dressed, and the anchors live in the speed table the kit
 * already reads (`kit.view.ts` passes `skin.speeds`). Exactly the seam
 * `RigDef.gait` uses one line above the call site, for the same reason.
 */
export function makeZombieGait(speeds: Pick<ZombieSpeedRow, 'SHAMBLE_SPEED' | 'LURCH_SPEED'>): PoseClipSource {
  const walks = poolFor(WALKS, speeds.SHAMBLE_SPEED)
  const runs = poolFor(RUNS, speeds.LURCH_SPEED)
  // Judged once, at the anchor each pool exists to draw.
  const walkAuth = walks.map((g) => tempoAuthority(g, speeds.SHAMBLE_SPEED))
  const runAuth = runs.map((g) => tempoAuthority(g, speeds.LURCH_SPEED))
  const walkAt = (id: number): number => pickIndex(id, walks.length, GOLDEN_FRAC)
  const runAt = (id: number): number => pickIndex(id, runs.length, RUN_MUL)

  return {
    // The ground this body covers per cycle at this blend point. Content owns
    // the whole lerp because only content knows which two clips it is between,
    // and it must be the SAME axis the pose blend uses or the feet slide
    // through the crossover — the stride would be describing one gait while the
    // legs drew another.
    //
    // NOT scaled by tempo authority, and that is the point: the stride is what
    // keeps the CLIP's feet on the ground, so it has to describe the clip in
    // full even on a frame where the generator is carrying most of the drawing.
    stride(id, runFrac) {
      const w = walks[walkAt(id)]!.strideM
      const r = runs[runAt(id)]!.strideM
      return w + (r - w) * runBlend(runFrac)
    },

    apply(t, c: PoseClipCtx) {
      const moving = band(c.speed, IDLE_OUT, IDLE_IN)
      const rb = runBlend(c.runFrac)
      const wi = walkAt(c.id), ri = runAt(c.id)
      const walk = walks[wi]!, run = runs[ri]!
      // What each layer must END UP weighing — idle, then walk, then run.
      // `blendWeights` turns those into the nested lerp weights that actually
      // produce them, which is the arithmetic that was wrong here before and
      // leaked a quarter of the generated pose back in at mid-crossover.
      WANT[0] = (1 - moving) * IDLE_AUTHORITY
      WANT[1] = moving * (1 - rb) * walkAuth[wi]!
      WANT[2] = moving * rb * runAuth[ri]!
      if (c.far === true) {
        // Past the far gate the idle's 1.5 cm sway and the walk↔run crossover
        // are under a pixel: sample the heaviest layer alone, at the weight the
        // three would have summed to, so the generated pose keeps the same
        // share and two of the three retargets are never run.
        const w = WANT[0]! + WANT[1]! + WANT[2]!
        if (w <= 0.001) return
        if (WANT[0]! >= WANT[1]! && WANT[0]! >= WANT[2]!) applyIdleAt(t, c.idleT, c.id, w)
        else if (WANT[1]! >= WANT[2]!) applyGaitClip(t, walk.clip, walk.strikeP, c.phase, w)
        else applyGaitClip(t, run.clip, run.strikeP, c.phase, w)
        return
      }
      blendWeights(WANT, LERP)
      if (LERP[0]! > 0.001) applyIdleAt(t, c.idleT, c.id, LERP[0]!)
      if (LERP[1]! > 0.001) applyGaitClip(t, walk.clip, walk.strikeP, c.phase, LERP[1]!)
      if (LERP[2]! > 0.001) applyGaitClip(t, run.clip, run.strikeP, c.phase, LERP[2]!)
    },
  }
}

/**
 * The idle posture, over the generated idle rather than instead of it.
 *
 * Sampled on the wall clock: an idle has no stride, so the gait phase — which
 * only advances when the body moves — would freeze it solid on a standing body.
 *
 * OFFSET PER BODY, and this is not decoration. `idleT` counts from when the rig
 * was created, so it is only unique if bodies were created at different
 * moments — and a wave spawns a crowd on ONE tick. Watched in the studio,
 * two zombies staged together stood breathing in exact lockstep, down to the
 * last decimal of every bone. The same failure `signature.phase` exists to
 * prevent for the gait, and the same fix: a fraction of the cycle off the id.
 *
 * `w` is passed in rather than baked, because the idle is now a LAYER that
 * fades out across `IDLE_OUT..IDLE_IN` instead of a branch that wins outright.
 */
function applyIdleAt(t: Angles, idleT: number, id: number, w: number): void {
  const off = id * GOLDEN_FRAC
  const turns = (idleT * IDLE_RATE) / IDLE.duration + (off - Math.floor(off))
  applyClipToRig(t, IDLE, turns - Math.floor(turns), w, { spineScale: IDLE_SPINE })
}

/** Exported so the test can assert the measured constants against the tables. */
export const WALK_CLIPS = WALKS
export const RUN_CLIPS = RUNS
/**
 * …and the tempo model itself, so the test can check it against the shipped
 * bank rather than against a restatement of it.
 *
 * Test-only exports, which is a smell worth naming rather than hiding: they are
 * here because the failure this file now guards against is INVISIBLE from the
 * outside. A clip played 1.6× fast produces a pose — a plausible one — every
 * frame. Nothing throws, nothing is NaN, and a snapshot of it looks like an
 * animation. The only place to catch it before a player does is the arithmetic
 * that picks the clip.
 */
export const TEMPO = { ok: TEMPO_OK, max: TEMPO_MAX, floor: TEMPO_FLOOR } as const
export const IDLE_BAND = { out: IDLE_OUT, in: IDLE_IN } as const
export { nativeSpeed, stretchAt, tempoAuthority, poolFor }
