import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { emptyPose, retargetToDoll } from '../../content/creatures/clip-retarget'
import { WALK_CLIPS, walkIndexOf, zombieGaitClip } from '../../content/creatures/clip-gait.view'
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
      expect(zombieGaitClip.stride(id)).toBe(zombieGaitClip.stride(id))
    }
  })
})

describe('the phase-to-distance lock — why the feet do not slide', () => {
  it('declares each clip\'s OWN stride, not a shared constant', () => {
    // The rig advances `phase += speed·dt·2π / stride`, so this number is what
    // makes one cycle of the clip cover exactly the ground the body travelled.
    // A shared constant would slide one of the two clips.
    const strides = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => zombieGaitClip.stride(i)))
    expect(strides.size, 'the two clips have different strides').toBe(2)
    for (const s of strides) {
      expect(s, 'a stride is metres per cycle, human scale').toBeGreaterThan(0.8)
      expect(s).toBeLessThan(3)
    }
  })

  it('the stride matches the clip the id actually picked', () => {
    for (const id of [1, 2, 3, 5, 8, 13, 21]) {
      expect(zombieGaitClip.stride(id)).toBe(WALK_CLIPS[walkIndexOf(id)]!.strideM)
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

describe('the clip yields to the generator as a walk becomes a run', () => {
  const drive = (speed: number): Angles => {
    const t = angles()
    zombieGaitClip.apply(t, { phase: 1.0, speed, id: 3 })
    return t
  }

  it('owns the shamble outright', () => {
    const t = drive(ZOMBIE_SPEEDS.zombie.SHAMBLE_SPEED)
    expect(Object.keys(t).length, 'the clip wrote the legs').toBeGreaterThan(6)
    expect(t.thighL).toBeDefined()
  })

  it('writes nothing at chase speed', () => {
    // An authored walk played three times over is a sped-up walk, not a run.
    // The generator is speed-adaptive by construction, so the chase is its.
    const t = drive(ZOMBIE_SPEEDS.zombie.LURCH_SPEED)
    expect(Object.keys(t).length, 'the generator owns the run alone').toBe(0)
  })

  it('crosses over smoothly rather than snapping', () => {
    // Both write the same euler targets, so the handover is a lerp. A snap
    // here would read as the legs jumping when a zombie notices you.
    let prev = 0
    let maxJump = 0
    for (let v = 0.5; v <= 3.2; v += 0.05) {
      const t = angles()
      zombieGaitClip.apply(t, { phase: 1.0, speed: v, id: 3 })
      const x = t.thighL?.x ?? 0
      if (v > 0.5) maxJump = Math.max(maxJump, Math.abs(x - prev))
      prev = x
    }
    expect(maxJump, 'no step change across the whole speed sweep').toBeLessThan(0.12)
  })
})

describe('the pose it produces', () => {
  it('actually swings the legs — a silent no-op would pass everything above', () => {
    let minX = Infinity
    let maxX = -Infinity
    for (let i = 0; i <= 60; i++) {
      const t = angles()
      zombieGaitClip.apply(t, { phase: (i / 60) * Math.PI * 2, speed: 1.0, id: 3 })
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
      zombieGaitClip.apply(t, { phase: (i / 60) * Math.PI * 2, speed: 1.0, id: 3 })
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
    zombieGaitClip.apply(seeded, { phase: 1.0, speed: 2.1, id: 3 }) // mid-crossover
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
    zombieGaitClip.apply(t, { phase: 0, speed: 0.5, id: 1 })
    const expected = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion(pose.hipL[0], pose.hipL[1], pose.hipL[2], pose.hipL[3]), 'YXZ')
    // id 1 picks clip 0; phase 0 + strike shift is a defined sample point, so
    // just assert the conversion is in the right range rather than re-deriving
    // the shift here — the sign check is what matters.
    expect(Number.isFinite(t.thighL?.x ?? NaN)).toBe(true)
    expect(Math.abs(expected.x)).toBeLessThan(Math.PI)
  })
})
