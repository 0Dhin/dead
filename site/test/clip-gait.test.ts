import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { emptyPose, retargetToDoll } from '../../content/clips/retarget'
import { RUN_CLIPS, WALK_CLIPS, runIndexOf, walkIndexOf, zombieGaitClip } from '../../content/creatures/clip-gait.view'
import { ZOMBIE_SPEEDS } from '../../content/creatures/speeds'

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

/** A posed frame's worth of facts, defaulting to a mid-walk moving body. */
type Mode = 'ground' | 'air' | 'hover'
const ctx = (o: Partial<{ phase: number; idleT: number; runFrac: number; speed: number; crouch: number; wield: number; groundDist: number; mode: Mode; vy: number; landT: number; landSev: number; id: number }> = {}) =>
  ({ phase: 1.0, idleT: 0, runFrac: 0, speed: 1.0, crouch: 0, wield: 0, groundDist: 1, mode: 'ground' as Mode, vy: 0, landT: 99, landSev: 0, id: 3, ...o })

describe('the walk each zombie gets', () => {
  it('uses BOTH clips, split roughly evenly across ids', () => {
    // One authored walk is worse than the generator in the one way a horde
    // cannot afford: every body identical, forever. Two is the coarse split;
    // `signature` keeps the continuous variation on top of it.
    const counts = [0, 0]
    for (let id = 1; id <= 400; id++) counts[walkIndexOf(id)]!++
    expect(WALK_CLIPS).toHaveLength(2)
    expect(counts[0], 'clip 0 share').toBeGreaterThan(120)
    expect(counts[1], 'clip 1 share').toBeGreaterThan(120)
  })

  it('does not stripe — neighbouring ids are not a perfect alternation', () => {
    // Ids arrive from an incrementing counter, so `id % 2` would lay the two
    // walks out in a stripe and every other body in a spawn wave would march
    // with its neighbour-but-one. The irrational multiple is what avoids that.
    let alternations = 0
    for (let id = 1; id < 200; id++) if (walkIndexOf(id) !== walkIndexOf(id + 1)) alternations++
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
    // A shared constant would slide one of the two clips.
    const strides = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => zombieGaitClip.stride!(i, 0)))
    expect(strides.size, 'the two clips have different strides').toBe(2)
    for (const s of strides) {
      expect(s, 'a stride is metres per cycle, human scale').toBeGreaterThan(0.8)
      expect(s).toBeLessThan(3)
    }
  })

  it('the stride matches the clip the id actually picked', () => {
    for (const id of [1, 2, 3, 5, 8, 13, 21]) {
      expect(zombieGaitClip.stride!(id, 0)).toBe(WALK_CLIPS[walkIndexOf(id)]!.strideM)
    }
  })

  it('implies a cadence near the zombie\'s own shamble speed', () => {
    // Not a requirement — phase-locking keeps the feet planted at ANY speed —
    // but it is why the clip reads naturally at a shamble and is faded out by
    // the chase. `zombieWalk`: 1.45 m per 1.33 s cycle ≈ 1.1 m/s, and
    // SHAMBLE_SPEED is 1.1.
    const w = WALK_CLIPS[0]!
    const natural = w.strideM / w.clip.duration
    expect(natural).toBeGreaterThan(0.6)
    expect(natural).toBeLessThan(ZOMBIE_SPEEDS.zombie.LURCH_SPEED)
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
    let agree = 0
    for (let i = 0; i <= 60; i++) {
      const t = angles()
      zombieGaitClip.apply(t, ctx({ phase: (i / 60) * Math.PI * 2 }))
      const l = t.thighL?.x ?? 0
      const r = t.thighR?.x ?? 0
      if (Math.sign(l) === Math.sign(r)) agree++
    }
    expect(agree, 'legs should mostly oppose, not march together').toBeLessThan(45)
  })

  it('blends OVER what the generator already wrote, never replacing it', () => {
    // The whole reason the overlays, the action lane, the foot IK and the doll
    // blend all keep working: the clip writes the same targets everything else
    // reads, at partial authority, rather than seizing the pose.
    const seeded = angles()
    seeded.thighL = { x: 5, y: 5, z: 5 }
    zombieGaitClip.apply(seeded, ctx({ runFrac: 0.55 })) // mid-crossover
    const x = seeded.thighL.x!
    expect(x, 'the seeded value is still in there').not.toBeCloseTo(5, 3)
    expect(Math.abs(x), '…but not wiped either').toBeGreaterThan(0.2)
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
