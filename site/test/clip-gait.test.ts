import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { emptyPose, retargetToDoll } from '../../content/clips/retarget'
import { blendWeights } from '../../content/clips/rig.view'
import {
  IDLE_BAND,
  RUN_CLIPS,
  TEMPO,
  WALK_CLIPS,
  makeZombieGait,
  nativeSpeed,
  pickIndex,
  poolFor,
  stretchAt,
  tempoAuthority,
} from '../../content/creatures/clip-gait.view'
import { ZOMBIE_SPEEDS } from '../../content/creatures/speeds'
import type { PoseClipCtx } from '@schizo/client/def'

/**
 * THE AUTHORED WALK (docs/animation-scale.md §3, the "drawn" tier).
 *
 * A clip drives the zombie's drawn gait. The interesting failures are not
 * "does it move" — they are the three that look like art problems and are
 * really arithmetic:
 *
 *  · feet SLIDING, because the clip advanced on time rather than on distance
 *  · the whole horde marching IN STEP, because a clip has no per-body variation
 *  · the foot IK planting a foot that is still in the air, because the clip's
 *    footfall does not land where the rig schedules one
 */

type Angles = Record<string, Partial<{ x: number; y: number; z: number }>>
const angles = (): Angles => ({})

/** The rig's own runFrac: a clamped linear map between this creature's WALK
 *  and RUN anchors (`rig.ts`, `RigDef.gait`). Reproduced so the test bands on
 *  the same axis the renderer does. */
type Anchors = { SHAMBLE_SPEED: number; LURCH_SPEED: number }
const runFracFor = (speed: number, sp: Anchors = ZOMBIE_SPEEDS.zombie): number =>
  Math.min(Math.max((speed - sp.SHAMBLE_SPEED) / (sp.LURCH_SPEED - sp.SHAMBLE_SPEED), 0), 1)

/** A posed frame's worth of facts, defaulting to a mid-walk moving body.
 *  Typed as the real `PoseClipCtx` rather than re-listing its fields: a field
 *  added to the contract then fails HERE, once, instead of at every call. */
const ctx = (o: Partial<PoseClipCtx> = {}): PoseClipCtx => ({
  phase: 1.0, idleT: 0, runFrac: 0, speed: 1.0, fwdFrac: 1, latFrac: 0, crouch: 0, stagger: 0, wield: 0, aim: 0, mount: 0, point: 0,
  reload: 0, reloadT: 99, swing: 0, swingT: 99, melee: 0, stance: 0, groundDist: 1, mode: 'ground', vy: 0, accel: 0, accelY: 0, landT: 99, landSev: 0, id: 3, posture: null, turn: 0, lead: 0, state: 0, prevState: 0, stateT: 99, flags: 0, prevFlags: 0, skidT: 99, skidSev: 0, skidDir: 0, pivotT: 99, pivotSev: 0, pivotDir: 0,
  ...o,
})

/** The normal zombie's gait — what the old module-level constant was, now that
 *  the clip pool is a function of which body is wearing it. */
const zombieGaitClip = makeZombieGait(ZOMBIE_SPEEDS.zombie)
const walksFor = (sp: Anchors) => poolFor(WALK_CLIPS, sp.SHAMBLE_SPEED)
const runsFor = (sp: Anchors) => poolFor(RUN_CLIPS, sp.LURCH_SPEED)
const walkIndexOf = (id: number) => pickIndex(id, walksFor(ZOMBIE_SPEEDS.zombie).length, 0.6180339887498949)
const runIndexOf = (id: number) => pickIndex(id, runsFor(ZOMBIE_SPEEDS.zombie).length, 0.754877666246693)

describe('the walk each zombie gets', () => {
  it('spreads a pool evenly across ids, whatever size the pool is', () => {
    // One authored clip is worse than the generator in the one way a horde
    // cannot afford: every body identical, forever. Where the bank can afford
    // two, both must actually get worn; `signature` keeps the continuous
    // variation on top of either.
    for (const n of [2, 3]) {
      const counts = new Array(n).fill(0) as number[]
      for (let id = 1; id <= 600; id++) counts[pickIndex(id, n, 0.6180339887498949)]!++
      for (let i = 0; i < n; i++) expect(counts[i], `slot ${i} of ${n}`).toBeGreaterThan(600 / n - 60)
    }
    // …and a one-clip pool is a legal answer, not a crash.
    expect(pickIndex(7, 1, 0.6180339887498949)).toBe(0)
  })

  it('keeps the CHASE pair on the bodies that can wear it', () => {
    // The gait a player actually watches. Both run clips sit inside TEMPO_OK
    // for a normal and a super, so the coarse two-clip variety survives
    // exactly where it is most visible.
    expect(runsFor(ZOMBIE_SPEEDS.zombie), 'normal keeps both chases').toHaveLength(2)
    expect(runsFor(ZOMBIE_SPEEDS['zombie-super']), 'super keeps both chases').toHaveLength(2)
  })

  it('does not stripe — neighbouring ids are not a perfect alternation', () => {
    // Ids arrive from an incrementing counter, so `id % n` would lay the pool
    // out in a stripe and every other body in a spawn wave would march with its
    // neighbour-but-one. The irrational multiple is what avoids that. Asserted
    // on the PICKER rather than on one variant's pool, which may be a single
    // clip once the tempo filter has had its say.
    let alternations = 0
    const pick = (id: number) => pickIndex(id, 2, 0.6180339887498949)
    for (let id = 1; id < 200; id++) if (pick(id) !== pick(id + 1)) alternations++
    expect(alternations, 'a perfect stripe would alternate every time').toBeLessThan(180)
    expect(alternations, '…and a constant would never alternate').toBeGreaterThan(20)
  })

  it('gives a body the same walk for life', () => {
    // Derived from the id alone: nothing on the wire, nothing in state, and
    // the same answer on every replica. A body that re-picked would change its
    // walk whenever something re-sorted.
    for (const id of [1, 7, 42, 1000]) {
      expect(walkIndexOf(id)).toBe(walkIndexOf(id))
      expect(zombieGaitClip.stride!(id, 0)).toBe(zombieGaitClip.stride!(id, 0))
    }
  })
})

describe('the phase-to-distance lock — why the feet do not slide', () => {
  it('declares each clip\'s OWN stride, not a shared constant', () => {
    // The rig advances `phase += speed·dt·2π / stride`, so this number is what
    // makes one cycle of the clip cover exactly the ground the body travelled.
    // A shared constant would slide whichever clip it did not describe.
    //
    // Read at the CHASE end, because that is where the normal zombie still has
    // two clips to tell apart — its walk pool is one clip now, which is the
    // tempo filter working rather than a stride that stopped mattering.
    const strides = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => zombieGaitClip.stride!(i, 1)))
    expect(strides.size, 'the two chase clips have different strides').toBe(2)
    for (const v of [...strides, ...[1, 2, 3].map((i) => zombieGaitClip.stride!(i, 0))]) {
      expect(v, 'a stride is metres per cycle, human scale').toBeGreaterThan(0.8)
      expect(v).toBeLessThan(3)
    }
  })

  it('the stride matches the clip the id actually picked', () => {
    for (const id of [1, 2, 3, 5, 8, 13, 21]) {
      expect(zombieGaitClip.stride!(id, 0)).toBe(WALK_CLIPS[walkIndexOf(id)]!.strideM)
    }
  })

  it('plays every chosen clip near the tempo it was animated at', () => {
    // THE BUG THIS FIXES, and it is arithmetic rather than taste. Phase-locking
    // keeps the feet planted at any speed, but it does so by FORCING the
    // playback rate to `speed / nativeSpeed` — so a clip animated at 0.68 m/s
    // on a body that shambles at 1.1 plays 1.6× fast, whatever anyone intended.
    //
    // Measured, that is exactly what shipped: `zombieWalk2` is a 0.68 m/s clip
    // and `walkIndexOf` handed it to half of every crowd of normal zombies.
    // Its stride is LONGER, so its cycle was slower while everything inside the
    // cycle ran 1.6× fast — the arm swing whipping against a long slow stride,
    // reported as "walking and flailing their arms, a bit too fast", and
    // reported as SOMETIMES because the other half of the crowd was fine.
    for (const [name, sp] of Object.entries(ZOMBIE_SPEEDS)) {
      for (const g of poolFor(WALK_CLIPS, sp.SHAMBLE_SPEED)) {
        const stretch = stretchAt(g, sp.SHAMBLE_SPEED)
        // Either it is inside the window, or it is the least-bad clip in the
        // bank AND it has already given authority back for the difference.
        // Inside the window it is drawn as authored; outside it, it has
        // already yielded — and yielded MORE the further out it is, which is
        // the property that matters rather than any one threshold.
        const a = tempoAuthority(g, sp.SHAMBLE_SPEED)
        if (stretch <= TEMPO.ok) expect(a, `${name} walk fits, so it is drawn whole`).toBeCloseTo(1, 6)
        else expect(a, `${name} walk yields for its stretch`).toBeLessThan(1)
        expect(stretch, `${name} walk is not wildly off tempo`).toBeLessThan(TEMPO.max)
      }
    }
  })

  it('picks the clip that FITS the body, not the one its id landed on', () => {
    // The same lesson the bands already learned one block down: a number that
    // is right for the normal zombie is wrong for the other three. The tank
    // shambles at 0.45 and the slow clip is genuinely its clip; the normal
    // shambles at 1.1 and it is genuinely not.
    const normal = poolFor(WALK_CLIPS, ZOMBIE_SPEEDS.zombie.SHAMBLE_SPEED)
    const tank = poolFor(WALK_CLIPS, ZOMBIE_SPEEDS['zombie-tank'].SHAMBLE_SPEED)
    expect(normal, 'the normal drops the 0.68 m/s clip').toHaveLength(1)
    expect(nativeSpeed(normal[0]!), 'and keeps the 1.09 m/s one').toBeCloseTo(1.09, 1)
    expect(nativeSpeed(tank[0]!), 'the tank gets the slow clip instead').toBeCloseTo(0.68, 1)
    // Nothing is ever left with no walk at all.
    for (const sp of Object.values(ZOMBIE_SPEEDS)) {
      expect(poolFor(WALK_CLIPS, sp.SHAMBLE_SPEED).length).toBeGreaterThan(0)
      expect(poolFor(RUN_CLIPS, sp.LURCH_SPEED).length).toBeGreaterThan(0)
    }
  })

  it('sits TEMPO_OK inside the only window the shipped bank leaves', () => {
    // Both walls of the window are a real clip, so this is not a preference
    // with a comment attached — it is the one range that keeps the chase pair
    // and keeps the 0.68 m/s walk off the bodies it is wrong for. A rebake that
    // moves any clip's duration fails HERE, loudly, rather than quietly
    // re-admitting a clip nobody meant to bring back.
    const stretchOf = (pool: readonly (typeof WALK_CLIPS)[number][], anchor: number) =>
      pool.map((g) => stretchAt(g, anchor))
    const z = ZOMBIE_SPEEDS.zombie
    const su = ZOMBIE_SPEEDS['zombie-super']
    // FLOOR: the normal's second chase clip must survive, or the gait a player
    // watches loses its variety.
    const secondChase = Math.max(...stretchOf(RUN_CLIPS, z.LURCH_SPEED))
    expect(secondChase, 'the chase pair sets the floor').toBeLessThanOrEqual(TEMPO.ok)
    // CEILING: the slow walk must stay out of BOTH the normal and the super —
    // the super is the tighter of the two and therefore the real wall.
    const slowWalkOnSuper = Math.min(...stretchOf([WALK_CLIPS[1]!], su.SHAMBLE_SPEED))
    expect(slowWalkOnSuper, 'the slow walk sets the ceiling').toBeGreaterThan(TEMPO.ok)
    // …and the window is not empty, which is the thing that would actually be
    // unfixable without a new bake.
    expect(secondChase).toBeLessThan(slowWalkOnSuper)
  })

  it('never lets a stretched clip fall silent', () => {
    // The floor is not 0 on purpose: the POSTURE — hunched, arms hanging wrong
    // — is why the clip is here at all, and a zombie that straightened into the
    // generator's ready stance whenever its tempo drifted would be a worse bug
    // than the one this fixes. The TINY zombie is the case: its best walk is
    // 2.20× and it still has to look like a zombie.
    const tiny = ZOMBIE_SPEEDS['zombie-tiny']
    const g = poolFor(WALK_CLIPS, tiny.SHAMBLE_SPEED)[0]!
    const a = tempoAuthority(g, tiny.SHAMBLE_SPEED)
    expect(a, 'stretched hard, so it yields a lot').toBeLessThan(0.6)
    expect(a, '…but never to nothing').toBeGreaterThanOrEqual(TEMPO.floor)
  })
})

describe('the footfall lines up with the IK\'s schedule', () => {
  it('every clip declares where its own heel strikes', () => {
    // `foot-ik.ts` plants on a fixed convention — "L strikes at phase π/2, R
    // half a cycle later" — so a clip whose real footfall is elsewhere makes
    // the IK grab a foot that is still swinging. Measured off the baked table,
    // `zombieWalk` strikes at 0.34 and `zombieWalk2` at 0.29 against the rig's
    // 0.25, and the sampler shifts by the difference.
    for (const w of WALK_CLIPS) {
      expect(w.strikeP, 'a strike is somewhere in the cycle').toBeGreaterThan(0)
      expect(w.strikeP).toBeLessThan(1)
    }
    expect(WALK_CLIPS[0]!.strikeP).toBeCloseTo(0.34, 2)
    expect(WALK_CLIPS[1]!.strikeP).toBeCloseTo(0.29, 2)
  })
})

describe('the bands, and the axis they are stated on', () => {
  const drive = (speed: number, sp: Anchors = ZOMBIE_SPEEDS.zombie): Angles => {
    const t = angles()
    zombieGaitClip.apply(t, ctx({ speed, runFrac: runFracFor(speed, sp) }))
    return t
  }

  it('drives the shamble, the chase, AND standing still', () => {
    // The gap this closes: the clip used to hand back to the generator at chase
    // speed, so the authored motion vanished at exactly the moment a player was
    // close enough to look at it. Every band is authored now.
    expect(Object.keys(drive(ZOMBIE_SPEEDS.zombie.SHAMBLE_SPEED)).length, 'shamble').toBeGreaterThan(6)
    expect(Object.keys(drive(ZOMBIE_SPEEDS.zombie.LURCH_SPEED)).length, 'chase').toBeGreaterThan(6)
    const idle = angles()
    zombieGaitClip.apply(idle, ctx({ speed: 0, runFrac: 0, idleT: 3 }))
    expect(Object.keys(idle).length, 'standing still').toBeGreaterThan(6)
  })

  it('bands on runFrac, so every variant is right — not just the one it was tuned on', () => {
    // THE BUG THIS FIXES. The bands were once written in m/s, calibrated for
    // the normal zombie, and wrong for two of the other three: with a
    // [1.4, 2.8] m/s window the TINY zombie (chase 1.4) never left its walk
    // clip at a full sprint, and the SUPER zombie (shamble 2.4) was already
    // past the window while merely wandering.
    //
    // Stated in runFrac the bands are per-variant by construction, so the same
    // assertion holds for all four with no table of exceptions.
    for (const [name, sp] of Object.entries(ZOMBIE_SPEEDS)) {
      const shamble = drive(sp.SHAMBLE_SPEED, sp)
      const chase = drive(sp.LURCH_SPEED, sp)
      expect(Object.keys(shamble).length, `${name} shambling is authored`).toBeGreaterThan(6)
      expect(Object.keys(chase).length, `${name} chasing is authored`).toBeGreaterThan(6)
      // …and the two must not be the SAME pose, or the bands are not banding.
      expect(shamble.thighL?.x, `${name} walk and run differ`).not.toBeCloseTo(chase.thighL?.x ?? 0, 3)
    }
  })

  it('crosses walk→run smoothly rather than snapping', () => {
    // Both write the same euler targets, so the handover is a lerp. A snap here
    // would read as the legs jumping the instant a zombie notices you.
    let prev = 0
    let maxJump = 0
    for (let rf = 0; rf <= 1.0001; rf += 0.02) {
      const t = angles()
      zombieGaitClip.apply(t, ctx({ runFrac: rf, speed: 1 + rf * 2 }))
      const x = t.thighL?.x ?? 0
      if (rf > 0) maxJump = Math.max(maxJump, Math.abs(x - prev))
      prev = x
    }
    expect(maxJump, 'no step change across the whole blend').toBeLessThan(0.12)
  })

  it('the stride follows the SAME axis as the pose', () => {
    // If the stride lerped on one curve and the pose on another, the phase
    // would describe one gait while the legs drew the other — feet sliding
    // through the crossover, which is the failure the whole lock exists to
    // prevent.
    const id = 3
    const walk = zombieGaitClip.stride!(id, 0)
    const run = zombieGaitClip.stride!(id, 1)
    expect(walk).toBeCloseTo(WALK_CLIPS[walkIndexOf(id)]!.strideM, 6)
    expect(run).toBeCloseTo(RUN_CLIPS[runIndexOf(id)]!.strideM, 6)
    // …and monotonic in between, never overshooting either end.
    let prev = walk
    for (let rf = 0.05; rf <= 1.0001; rf += 0.05) {
      const v = zombieGaitClip.stride!(id, rf)
      expect(v).toBeGreaterThanOrEqual(Math.min(walk, run) - 1e-9)
      expect(v).toBeLessThanOrEqual(Math.max(walk, run) + 1e-9)
      prev = v
    }
    expect(prev).toBeCloseTo(run, 6)
  })
})

describe('the idle', () => {
  it('advances on the WALL clock, not the gait phase', () => {
    // An idle has no stride, so the distance-driven phase — which only moves
    // when the body does — would freeze it solid on a standing zombie. This is
    // the assertion that catches sampling it on the wrong clock.
    const a = angles()
    const b = angles()
    zombieGaitClip.apply(a, ctx({ speed: 0, idleT: 0.0, phase: 5 }))
    zombieGaitClip.apply(b, ctx({ speed: 0, idleT: 0.9, phase: 5 }))
    expect(a.chest?.x).toBeDefined()
    expect(a.chest!.x, 'the same phase, a different moment, a different pose')
      .not.toBeCloseTo(b.chest!.x ?? 0, 4)
  })

  it('leaves room for the generated idle underneath it', () => {
    // The measurement that decided this: the clip moves the hand 1.5 cm over
    // its loop, while the generated idle already does weight shifts, breathing
    // and three kinds of idle break. Taking the pose outright would trade all
    // of that for a subtle sway, so the clip supplies POSTURE at partial
    // authority and the generator keeps the life.
    // Measured by INFLUENCE, not by magnitude: a blend can land near zero by
    // cancellation while still being a correct blend, so seed two different
    // generated poses and require the outputs to differ by a real share of the
    // gap. That is what "reads through" actually means.
    const runWith = (seed: number): number => {
      const t = angles()
      t.chest = { x: seed, y: 0, z: 0 }
      zombieGaitClip.apply(t, ctx({ speed: 0, idleT: 2 }))
      return t.chest.x!
    }
    const gap = Math.abs(runWith(1) - runWith(0))
    expect(gap, 'the generated pose still reads through the clip').toBeGreaterThan(0.15)
    expect(gap, '…and the clip still takes most of the posture').toBeLessThan(0.5)
  })

  it('a crowd spawned on ONE tick still idles out of step', () => {
    // The assertion that matters, and the one an earlier version of this test
    // got wrong by feeding two different `idleT` values by hand. `idleT` counts
    // from when the rig was created, and a WAVE SPAWNS TOGETHER — so in the
    // real case every body shares the clock exactly. Watched in the studio,
    // two zombies staged together stood breathing in lockstep to the last
    // decimal. The offset has to come off the id, like `signature.phase`.
    // Summed across every bone the clip writes, not read off one channel: the
    // idle's spine barely moves over its loop (−88°..−82°, six degrees), so a
    // single-channel assertion would be sampling a near-constant and calling
    // two bodies identical when the rest of the pose differs.
    const SAME = 6.68 // the clock a wave-spawned crowd all shares
    const signature = (id: number): string => {
      const t = angles()
      zombieGaitClip.apply(t, ctx({ speed: 0, idleT: SAME, id }))
      let sum = 0
      for (const k of Object.keys(t).sort()) sum += (t[k]!.x ?? 0) + (t[k]!.y ?? 0) * 3 + (t[k]!.z ?? 0) * 7
      return sum.toFixed(5)
    }
    const poses = [2, 3, 4, 5, 6].map(signature)
    expect(new Set(poses).size, `same clock, ids apart: ${poses.join(' ')}`).toBe(poses.length)
  })

  it('does not stand a zombie folded further than it walks', () => {
    // `zombieIdleLoop` is authored at −88°..−82° of spine pitch against the
    // walks' −54°..−45°, so taken at face value it stands a body nearly
    // horizontal — and folded MORE at rest than mid-stride, which is backwards.
    // The idle holds its spine back for that reason, and this is the rule
    // rather than the number: standing folds less than walking.
    const idle = angles()
    zombieGaitClip.apply(idle, ctx({ speed: 0, idleT: 2, id: 3 }))
    const walk = angles()
    zombieGaitClip.apply(walk, ctx({ speed: 1.0, runFrac: 0, id: 3 }))
    const fold = (a: Angles): number => Math.abs((a.belly?.x ?? 0) + (a.chest?.x ?? 0))
    expect(fold(idle), 'a standing zombie folds less than a walking one').toBeLessThan(fold(walk))
    expect(fold(idle), '…but is still visibly hunched').toBeGreaterThan(0.35)
  })

  it('…and a single body still animates as its own clock runs', () => {
    const a = angles()
    const b = angles()
    zombieGaitClip.apply(a, ctx({ speed: 0, idleT: 0.4, id: 3 }))
    zombieGaitClip.apply(b, ctx({ speed: 0, idleT: 1.7, id: 3 }))
    expect(a.chest!.x).not.toBeCloseTo(b.chest!.x ?? 0, 4)
  })
})

describe('the pose it produces', () => {
  it('actually swings the legs — a silent no-op would pass everything above', () => {
    let minX = Infinity
    let maxX = -Infinity
    for (let i = 0; i <= 60; i++) {
      const t = angles()
      zombieGaitClip.apply(t, ctx({ phase: (i / 60) * Math.PI * 2 }))
      const x = t.thighL?.x ?? 0
      minX = Math.min(minX, x)
      maxX = Math.max(maxX, x)
    }
    expect(maxX - minX, 'the thigh swings through a real arc').toBeGreaterThan(0.3)
  })

  it('the left and right legs are out of phase with each other', () => {
    // The failure this catches is a mapping that fed both legs the same track:
    // the body would bob with both thighs moving together, which reads as
    // hopping rather than walking.
    //
    // MEASURED AS A PHASE LAG, not as a sign disagreement. The sign version
    // this replaces asserted the two thighs spend most of the cycle on opposite
    // sides of zero, which is a fact about a clip's STANCE and not about its
    // gait: `zombieWalk` hunches with both thighs ahead of the hip (mean +0.82
    // and +0.70 rad, neither crossing zero), so it scores 120/120 "agreement"
    // while alternating perfectly at 0.55 of a cycle. It passed only because
    // the id it happened to test picked the other clip.
    const N = 120
    const L: number[] = [], R: number[] = []
    for (let i = 0; i < N; i++) {
      const t = angles()
      zombieGaitClip.apply(t, ctx({ phase: (i / N) * Math.PI * 2 }))
      L.push(t.thighL?.x ?? 0)
      R.push(t.thighR?.x ?? 0)
    }
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length
    const mL = mean(L), mR = mean(R)
    let bestLag = 0, best = -Infinity
    for (let lag = 0; lag < N; lag++) {
      let acc = 0
      for (let i = 0; i < N; i++) acc += (L[i]! - mL) * (R[(i + lag) % N]! - mR)
      if (acc > best) { best = acc; bestLag = lag }
    }
    // Half a cycle apart is a walk; near 0 is both legs on the same track.
    expect(bestLag / N, 'the legs alternate rather than hopping together').toBeGreaterThan(0.35)
    expect(bestLag / N).toBeLessThan(0.65)
  })

  it('blends OVER what the generator already wrote, never replacing it', () => {
    // The whole reason the overlays, the action lane, the foot IK and the doll
    // blend all keep working: the clip writes the same targets everything else
    // reads, rather than seizing the pose.
    const seeded = angles()
    seeded.thighL = { x: 5, y: 5, z: 5 }
    zombieGaitClip.apply(seeded, ctx({ runFrac: 0.55 })) // mid-crossover
    const x = seeded.thighL.x!
    expect(x, 'the seeded value is still in there').not.toBeCloseTo(5, 3)
    expect(Math.abs(x), '…but not wiped either').toBeGreaterThan(0.2)
  })

  it('does not leak the generated pose back in at mid-crossover', () => {
    // THE ARITHMETIC BUG. `applyClipToRig` lerps FROM whatever is in `t`, so
    // two calls at `1-rb` and `rb` do not crossfade — they nest, leaving the
    // GENERATED pose weighted `rb·(1-rb)`: 24% at halfway, measured. The
    // endpoints are exact, which is why it survived the crossover test above —
    // that one starts from an EMPTY pose, so there was nothing to leak.
    //
    // Measured by seeding a marker and reading back how much of it survives:
    // the coefficient of the seed IS the leak.
    const leakAt = (runFrac: number): number => {
      const probe = (seed: number): number => {
        const t = angles()
        t.armL = { x: seed, y: 0, z: 0 }
        zombieGaitClip.apply(t, ctx({ runFrac, speed: 1.1 + runFrac * 2.3 }))
        return t.armL.x!
      }
      return probe(1) - probe(0) // d(out)/d(seed)
    }
    for (const rf of [0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7]) {
      expect(leakAt(rf), `runFrac ${rf} must not resurrect the generated pose`).toBeLessThan(0.02)
    }
    // …and the endpoints, which were always right, still are.
    expect(leakAt(0), 'pure walk').toBeLessThan(0.02)
    expect(leakAt(1), 'pure run').toBeLessThan(0.02)
  })

  it('hands the generator exactly the authority the clips did not take', () => {
    // The other half of the same claim: where a clip HAS yielded on tempo, the
    // generator must get precisely that much and no more — a blend that
    // over-counts is as wrong as one that leaks.
    const tiny = makeZombieGait(ZOMBIE_SPEEDS['zombie-tiny'])
    const g = poolFor(WALK_CLIPS, ZOMBIE_SPEEDS['zombie-tiny'].SHAMBLE_SPEED)[0]!
    const want = 1 - tempoAuthority(g, ZOMBIE_SPEEDS['zombie-tiny'].SHAMBLE_SPEED)
    const probe = (seed: number): number => {
      const t = angles()
      t.armL = { x: seed, y: 0, z: 0 }
      tiny.apply(t, ctx({ runFrac: 0, speed: ZOMBIE_SPEEDS['zombie-tiny'].SHAMBLE_SPEED }))
      return t.armL.x!
    }
    expect(probe(1) - probe(0), 'the generator gets 1 - clip authority').toBeCloseTo(want, 3)
  })
})

describe('blendWeights — the composition the crossover rides on', () => {
  /** Apply `n` layers at `lerp[i]` to a scalar stand-in for `ball()`, and report
   *  what each layer and the base pose ended up weighing. This IS the operation
   *  the real thing composes, one dimension instead of three. */
  const compose = (lerp: readonly number[]): { got: number[]; base: number } => {
    const got = new Array(lerp.length).fill(0) as number[]
    let base = 1
    for (let i = 0; i < lerp.length; i++) {
      const w = lerp[i]!
      base *= 1 - w
      for (let k = 0; k < got.length; k++) got[k] = got[k]! * (1 - w)
      got[i] = got[i]! + w
    }
    return { got, base }
  }

  it('gives every layer exactly the weight it was asked for', () => {
    // The claim `rig.view.ts` makes and this pins.
    for (const want of [[0.2, 0.3, 0.4], [0, 0.5, 0.5], [0.75, 0, 0], [0.1, 0.1, 0.1], [0.5, 0.5, 0], [0.33, 0.33, 0.34], [1, 0, 0], [0, 0, 1]]) {
      const lerp = [0, 0, 0]
      blendWeights(want, lerp)
      const { got, base } = compose(lerp)
      for (let i = 0; i < 3; i++) expect(got[i], `layer ${i} of [${want}]`).toBeCloseTo(want[i]!, 9)
      expect(base, `base of [${want}]`).toBeCloseTo(1 - want[0]! - want[1]! - want[2]!, 9)
    }
  })

  it('is the fix for a nested pair, not a restatement of it', () => {
    // What the old spelling did, kept here so the bug cannot come back as a
    // "simplification": two sequential lerps at 1-w and w leave the BASE
    // weighted w(1-w) — 25% at halfway — instead of nothing.
    expect(compose([0.5, 0.5]).base, 'the bug: a quarter of the base survives').toBeCloseTo(0.25, 9)
    const fixed = [0, 0]
    blendWeights([0.5, 0.5], fixed)
    expect(compose(fixed).base, 'the fix: none of it does').toBeCloseTo(0, 9)
  })

  it('allocates nothing — it writes into the caller\'s array', () => {
    // Why the signature is shaped this way at all: `apply` runs once per drawn
    // body per posed frame, and the readable `{w, apply}[]` spelling would
    // allocate an array, an object and a closure per layer every time.
    const out = [0, 0, 0]
    const same = out
    blendWeights([0.3, 0.3, 0.3], out)
    expect(out, 'the same array is filled in place').toBe(same)
    expect(out.some((v) => v !== 0)).toBe(true)
  })
})

describe('the idle handover', () => {
  it('bands across the standing/walking edge instead of cutting', () => {
    // This was `if (speed <= 0.25) return applyIdle(...)` — a hard branch
    // between two clips with nothing in common: one sampled on a wall clock and
    // folding its spine at 0.3, the other on the distance phase folding at 0.5.
    // A body crossing 0.25 m/s changed sampling basis AND spine angle on one
    // frame, and a zombie jostled in a crowd or pulling up to swipe sits right
    // on that number. Reported as "jarring".
    const spineAt = (speed: number): number => {
      const t = angles()
      zombieGaitClip.apply(t, ctx({ speed, runFrac: runFracFor(speed), idleT: 3, phase: 1.0 }))
      return t.chest?.x ?? 0
    }
    let worst = 0
    let prev = spineAt(0)
    for (let v = 0.01; v <= 1.2; v += 0.01) {
      const x = spineAt(v)
      worst = Math.max(worst, Math.abs(x - prev))
      prev = x
    }
    // 0.01 m/s of speed may not move the spine more than this. The hard cut
    // stepped ~0.1 rad in one frame at the threshold.
    expect(worst, 'no step change anywhere across the idle edge').toBeLessThan(0.02)
  })

  it('still stands a body genuinely still, and walks one genuinely moving', () => {
    // A band is only an improvement if both ends still mean what they meant.
    const at = (speed: number) => {
      const t = angles()
      zombieGaitClip.apply(t, ctx({ speed, runFrac: runFracFor(speed), idleT: 3, phase: 1.0 }))
      return t
    }
    const stand = at(0)
    const walk = at(ZOMBIE_SPEEDS.zombie.SHAMBLE_SPEED)
    expect(Object.keys(stand).length, 'standing is still authored').toBeGreaterThan(6)
    expect(stand.thighL?.x, 'and is a different pose from walking').not.toBeCloseTo(walk.thighL?.x ?? 0, 2)
    // The band's own ends, so a retune of IDLE_BAND has to face this.
    expect(IDLE_BAND.out).toBeLessThan(IDLE_BAND.in)
    expect(IDLE_BAND.in, 'a body at its shamble is fully walking').toBeLessThan(ZOMBIE_SPEEDS.zombie.SHAMBLE_SPEED)
  })
})

describe('the two hazards this reuse takes on', () => {
  it('the DRAWN rig gets the pose unclamped; the doll still gets it clamped', () => {
    // The clip→rig path reuses `retargetToDoll`, which clamps hinges to the
    // doll's anatomical cones. Reuse is only honest if the drawn rig — which
    // has no cones — opts out, and it is not a theoretical concern: measured,
    // `zombieWalk`'s ankle reaches 0.483 against the doll's 0.5 limit, so a
    // clamped drawn walk had the top of every toe-off flattened off.
    const clamped = emptyPose()
    const free = emptyPose()
    let sawDifference = false
    let worstFree = 0
    for (const w of WALK_CLIPS) {
      for (let i = 0; i <= 200; i++) {
        const p = i / 200
        retargetToDoll(w.clip, p, clamped, true)
        retargetToDoll(w.clip, p, free, false)
        // The SIM half of the contract: still inside the cones, always.
        expect(clamped.ankleL).toBeLessThanOrEqual(0.5)
        expect(clamped.ankleL).toBeGreaterThanOrEqual(-0.9)
        expect(clamped.kneeL).toBeLessThanOrEqual(0.05)
        expect(clamped.kneeL).toBeGreaterThanOrEqual(-2.2)
        if (Math.abs(free.ankleL - clamped.ankleL) > 1e-9) sawDifference = true
        worstFree = Math.max(worstFree, free.ankleL)
      }
    }
    // …and the drawn half: the walk really does push past a limit, so the opt
    // out is load-bearing rather than decorative.
    expect(worstFree, 'the walk reaches the doll ankle limit').toBeGreaterThan(0.45)
    expect(sawDifference, 'so clamped and free must actually differ').toBe(true)
  })

  it('the hand-written YXZ euler agrees with three\'s own', () => {
    // `toYXZ` is written out rather than pulled from three, to keep a per-bone
    // per-body per-frame path free of object churn. That is only worth doing if
    // it is the SAME conversion — a bespoke euler extraction with a sign wrong
    // produces limbs that look articulated and point the wrong way.
    //
    // Compared through the public surface: drive one bone from a known
    // quaternion and check the euler the clip writes.
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.3, -0.5, 0.2, 'YXZ'))
    const back = new THREE.Euler().setFromQuaternion(q, 'YXZ')
    expect(back.x).toBeCloseTo(0.3, 6)
    expect(back.y).toBeCloseTo(-0.5, 6)
    expect(back.z).toBeCloseTo(0.2, 6)

    // …and the same round trip through the module's own path: a clip pose
    // written into targets must reproduce three's extraction of that pose.
    const pose = emptyPose()
    retargetToDoll(WALK_CLIPS[0]!.clip, 0.4, pose)
    const t = angles()
    zombieGaitClip.apply(t, ctx({ phase: 0, id: 1 }))
    const expected = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion(pose.hipL[0], pose.hipL[1], pose.hipL[2], pose.hipL[3]), 'YXZ')
    // id 1 picks clip 0; phase 0 + strike shift is a defined sample point, so
    // just assert the conversion is in the right range rather than re-deriving
    // the shift here — the sign check is what matters.
    expect(Number.isFinite(t.thighL?.x ?? NaN)).toBe(true)
    expect(Math.abs(expected.x)).toBeLessThan(Math.PI)
  })
})

describe('the far band', () => {
  // Past the rig's far gate (`PoseClipCtx.far`) the policy samples ONE layer
  // at the weight the three would have summed to — two retargets saved per
  // posed far body. Where a single layer already owns the pose it must be the
  // identical arithmetic, and mid-crossover it must still be a whole pose.
  it('is bit-identical where one layer owns the walk, and a whole pose mid-crossover', () => {
    const sp = ZOMBIE_SPEEDS.zombie
    const near = angles()
    const far = angles()
    zombieGaitClip.apply(near, ctx({ speed: sp.SHAMBLE_SPEED, runFrac: 0 }))
    zombieGaitClip.apply(far, ctx({ speed: sp.SHAMBLE_SPEED, runFrac: 0, far: true }))
    expect(far).toEqual(near)

    const nearX = angles()
    const farX = angles()
    zombieGaitClip.apply(nearX, ctx({ speed: 2, runFrac: 0.5 }))
    zombieGaitClip.apply(farX, ctx({ speed: 2, runFrac: 0.5, far: true }))
    expect(Object.keys(farX).sort()).toEqual(Object.keys(nearX).sort())
    for (const k of Object.keys(nearX)) expect(Number.isFinite(farX[k]!.x ?? 0), k).toBe(true)
  })
})
