import { describe, expect, it } from 'vitest'
import { qMul, qRotate, type Q4 } from '@schizo/engine'
import { REST, CLIPS, clipBone, type Clip } from '../../content/creatures/clip'
import {
  RETARGET_CHAIN,
  SOURCE_TO_BODY,
  emptyPose,
  retargetToDoll,
} from '../../content/creatures/clip-retarget'

/**
 * THE RETARGET (docs/animation-scale.md §5 phase 3).
 *
 * The doc said this part "wants the studio and a person, not another test",
 * and that was true of the approach it had in mind — an authored per-bone
 * correction, which no assertion can judge. It stopped being true once the
 * conversion was derived from the two skeletons' rest poses instead: a
 * derivation has properties, and properties are exactly what a test can pin.
 *
 * A person is still owed a look, and for something a test genuinely cannot
 * answer: whether the motion READS right. What is checked here is that it is
 * not wrong in any of the ways that would make looking pointless.
 */

const scratch = CLIPS.zombieScratch!
// `zombieWalk`, not `zombieWalkFwdLoop`: measured, the latter's feet strike
// 0.12 of a cycle apart instead of half a cycle — a drag rather than an
// alternating walk, which makes it a poor subject for "the knees flex the way
// knees flex". It is also no longer baked, for want of a reader.
const walk = CLIPS.zombieWalk!

/** A clip that holds the source's BIND pose at every frame — the input whose
 *  correct output is known exactly. Built from the rest table rather than from
 *  any baked clip, so it tests the retarget and not the bake. */
const restClip = (): Clip => {
  const tracks: Record<string, number[]> = {}
  for (const [bone, r] of Object.entries(REST)) {
    tracks[bone] = [...r.rot, ...r.rot] // two frames, both rest
  }
  return { duration: 1, frames: 2, tracks }
}

describe('the frame conversion', () => {
  /**
   * `SOURCE_TO_BODY` is the one constant in the whole retarget, so it is the
   * one thing worth deriving twice. Both derivations come off the REST table,
   * so a re-bake from a differently-oriented source fails here rather than
   * producing a body that animates inside-out.
   */
  it('is what the source skeleton actually needs, derived from its own rest pose', () => {
    // Compose rest world positions the way the retarget composes orientations.
    const world = new Map<string, { q: Q4; p: [number, number, number] }>()
    const place = (bone: string): { q: Q4; p: [number, number, number] } => {
      const hit = world.get(bone)
      if (hit) return hit
      const r = REST[bone]!
      const q: Q4 = [r.rot[0], r.rot[1], r.rot[2], r.rot[3]]
      if (r.parent === null) {
        const v = { q, p: [r.pos[0], r.pos[1], r.pos[2]] as [number, number, number] }
        world.set(bone, v)
        return v
      }
      const par = place(r.parent)
      const off = qRotate(par.q, [r.pos[0], r.pos[1], r.pos[2]])
      const v = {
        q: qMul(par.q, q),
        p: [par.p[0] + off[0], par.p[1] + off[1], par.p[2] + off[2]] as [number, number, number],
      }
      world.set(bone, v)
      return v
    }
    for (const b of Object.keys(REST)) place(b)

    // Fact 1: the source faces +Z — the toes sit forward of the ankle.
    expect(place('toes.L').p[2], 'toes forward of the foot ⇒ source faces +Z')
      .toBeGreaterThan(place('foot.L').p[2])
    // Fact 2: the source's LEFT hand is at +X, which is what facing +Z implies
    // in a right-handed Y-up frame.
    expect(place('hand.L').p[0], 'left hand at +X').toBeGreaterThan(0)
    expect(place('hand.R').p[0], 'right hand at −X').toBeLessThan(0)
    // Fact 3: Y is up.
    expect(place('head').p[1]).toBeGreaterThan(place('hips').p[1])

    // The body frame is the mirror of 1 and 2 (muscle.ts: "faces −z, +x is its
    // right"), so the reconciling rotation is a half-turn about Y — and it must
    // reconcile BOTH facts, which is what makes it a derivation.
    expect(SOURCE_TO_BODY).toEqual([0, 1, 0, 0])
    const carry = (v: [number, number, number]): number[] =>
      qRotate(SOURCE_TO_BODY, v).map((n) => Math.round(n * 1e6) / 1e6)
    expect(carry([0, 0, 1]), 'source forward (+Z) becomes body forward (−Z)').toEqual([0, 0, -1])
    expect(carry([1, 0, 0]), 'source left (+X) becomes body left (−X)').toEqual([-1, 0, 0])
    expect(carry([0, 1, 0]), 'up is untouched').toEqual([0, 1, 0])
  })
})

describe('the reference pose', () => {
  /**
   * docs/animation-scale.md §5 phase 3 asks for "rest maps to rest". That
   * check is WRONG for this pair of skeletons and following it produced arms a
   * quarter-turn out — the source rests in a T-pose (`upper_arm.L` points
   * along +X) and the doll rests arms-down. A delta needs a shared reference,
   * so the reference is the same physical shape on both bodies: the source's
   * rest ↔ the doll's T-pose.
   *
   * The doc's version of this check is left recorded here rather than deleted,
   * because a future reader following the doc deserves to find out why it does
   * not hold instead of rediscovering it through crooked arms.
   */
  it('a clip holding the bind pose produces the doll T-pose, stably', () => {
    const c = restClip()
    const first = retargetToDoll(c, 0, emptyPose())
    for (const p of [0, 0.25, 0.5, 0.75, 1]) {
      const out = retargetToDoll(c, p, emptyPose())
      // A rest-holding clip is the same pose at every instant, so the mapping
      // must be too — drift here means the delta is picking something up.
      for (const j of ['spine', 'neck', 'shoulderL', 'shoulderR', 'hipL', 'hipR'] as const) {
        for (let i = 0; i < 4; i++) expect(out[j][i], `${j}[${i}] at p=${p}`).toBeCloseTo(first[j][i]!, 6)
      }
      for (const j of ['elbowL', 'elbowR', 'kneeL', 'kneeR', 'ankleL', 'ankleR'] as const) {
        expect(out[j], `${j} at p=${p}`).toBeCloseTo(first[j], 6)
      }
    }
  })

  it('leaves the parts that already agree at rest, and only moves the arms', () => {
    // The derivation's own falsifiability, and the reason it is a derivation
    // rather than a fudge aimed at arms: `REF` is computed from the source's
    // MEASURED rest for every limb alike. If it is sound, the parts that
    // genuinely do rest the same way on both skeletons must come out near
    // untouched without anyone saying so.
    const out = retargetToDoll(restClip(), 0.5, emptyPose())
    // |w| = cos(θ/2); read the reference back as an angle, which is what the
    // claim is actually about.
    const deg = (q: readonly number[]): number =>
      (2 * Math.acos(Math.min(1, Math.abs(q[3]!))) * 180) / Math.PI

    for (const j of ['spine', 'neck'] as const) {
      expect(deg(out[j]), `${j} rests the same on both skeletons`).toBeLessThan(2)
    }
    // Hips carry ~3.7°, and that is the SOURCE's own stance rather than noise:
    // `upper_leg.L` rests pointing [0, -0.998, 0.064], a few degrees off
    // vertical. A hand-typed 90°-for-arms reference would have discarded it.
    for (const j of ['hipL', 'hipR'] as const) {
      expect(deg(out[j]), `${j} should carry only the source's own leg splay`).toBeLessThan(6)
    }
    // Arms are straight in a T-pose, so the elbows carry nothing.
    for (const j of ['elbowL', 'elbowR'] as const) {
      expect(Math.abs(out[j]), `${j} should be straight at the reference`).toBeLessThan(0.1)
    }
    // Knees carry the SOURCE's own resting bend — `lower_leg.L` rests 13.8°
    // off its thigh, a natural stance rather than a straight leg. Sign is the
    // part worth pinning: the doll's knee limits are [-2.2, 0.05], so flexion
    // is NEGATIVE, and a reference that bent the knee the other way would be
    // clamped to ~0 and read as stiff-legged instead of as an error.
    for (const j of ['kneeL', 'kneeR'] as const) {
      expect(out[j], `${j} must flex, not hyperextend`).toBeLessThan(0)
      expect(out[j], `${j} should carry only the source's resting bend`).toBeGreaterThan(-0.4)
    }
    // Ankles must sit clear of their limits. This is the regression pin for a
    // real bug: the reference was originally derived for every limb by
    // comparing against a −Y hang direction, and a FOOT does not hang — it
    // points forward. That asked the ankle for a rotation it cannot make and
    // pinned it at exactly +0.5, its limit. A silently clamped joint reads as
    // a stiff ankle, not as a failure, which is why it is asserted rather than
    // watched for.
    for (const j of ['ankleL', 'ankleR'] as const) {
      expect(Math.abs(out[j]), `${j} is pinned at its limit — check restAxis`).toBeLessThan(0.45)
    }
    // …and the shoulders should be about a quarter turn from hanging, because
    // that is what a T-pose is.
    for (const j of ['shoulderL', 'shoulderR'] as const) {
      expect(deg(out[j]), `${j} should be ~90 degrees from the doll's rest`).toBeGreaterThan(80)
      expect(deg(out[j]), `${j} should be ~90 degrees from the doll's rest`).toBeLessThan(100)
    }
  })
})

describe('the chain', () => {
  it('lists every bone parent-before-child', () => {
    // The world pass composes root-down in this order, so a child appearing
    // before its parent would be posed off a stale (or missing) parent — a
    // reorder that looks harmless and silently breaks a limb.
    const seen = new Set<string>()
    for (const bone of RETARGET_CHAIN) {
      const parent = REST[bone]!.parent
      if (parent !== null && RETARGET_CHAIN.includes(parent)) {
        expect(seen.has(parent), `'${bone}' comes before its parent '${parent}'`).toBe(true)
      }
      seen.add(bone)
    }
  })

  it('names only bones the rest table actually has', () => {
    for (const bone of RETARGET_CHAIN) expect(REST[bone], `'${bone}' is not in the rest table`).toBeDefined()
  })
})

describe('retargeting a real clip', () => {
  it('produces unit quaternions and in-range hinges the whole way through', () => {
    // Garbage in the pose reaches the motors as a target the solver cannot
    // interpret, and a NaN propagates into the physics state where it is far
    // harder to trace back here.
    const out = emptyPose()
    for (const c of [scratch, walk]) {
      for (let i = 0; i <= 60; i++) {
        retargetToDoll(c, i / 60, out)
        for (const j of ['spine', 'neck', 'shoulderL', 'shoulderR', 'hipL', 'hipR'] as const) {
          expect(Math.hypot(...out[j]), `${j} not unit`).toBeCloseTo(1, 5)
        }
        for (const j of ['elbowL', 'elbowR', 'kneeL', 'kneeR', 'ankleL', 'ankleR'] as const) {
          expect(Number.isFinite(out[j]), `${j} is not finite`).toBe(true)
        }
        // The doll's own limits (muscle.ts dollJointsRaw) — commanding outside
        // them means commanding something the joint cannot reach.
        expect(out.elbowL).toBeGreaterThanOrEqual(-0.05)
        expect(out.elbowL).toBeLessThanOrEqual(2.6)
        expect(out.kneeL).toBeGreaterThanOrEqual(-2.2)
        expect(out.kneeL).toBeLessThanOrEqual(0.05)
        expect(out.ankleL).toBeGreaterThanOrEqual(-0.9)
        expect(out.ankleL).toBeLessThanOrEqual(0.5)
      }
    }
  })

  it('actually moves — a retarget that returned rest for everything would pass the checks above', () => {
    // The failure mode those assertions cannot see: a mapping that quietly
    // resolves to nothing. A walk must bend knees and swing hips.
    let maxKnee = 0
    let maxHip = 0
    for (let i = 0; i <= 60; i++) {
      const out = retargetToDoll(walk, i / 60, emptyPose())
      maxKnee = Math.max(maxKnee, Math.abs(out.kneeL), Math.abs(out.kneeR))
      maxHip = Math.max(maxHip, Math.hypot(out.hipL[0], out.hipL[1], out.hipL[2]))
    }
    expect(maxKnee, 'a walk cycle bends the knees').toBeGreaterThan(0.15)
    expect(maxHip, 'a walk cycle swings the hips').toBeGreaterThan(0.05)
  })

  it('bends the knees the way a knee bends', () => {
    // Sign, not magnitude — and it is the assertion most likely to catch a
    // mirrored or transposed basis. The doll's knee limits are [-2.2, 0.05]:
    // a knee flexes NEGATIVE. A retarget that produced positive knee angles
    // would be clamped to ~0 by the limits and read as a stiff-legged shuffle
    // rather than as an error.
    let neg = 0
    let pos = 0
    for (let i = 0; i <= 60; i++) {
      const out = retargetToDoll(walk, i / 60, emptyPose())
      if (out.kneeL < -0.05) neg++
      if (out.kneeL > 0.02) pos++
    }
    expect(neg, 'the knee should spend real time flexed').toBeGreaterThan(10)
    expect(pos, 'and should not hyperextend').toBe(0)
  })

  it('is deterministic — same clip, same p, same bits', () => {
    // The whole reason this is sim domain: hub and replica must agree exactly.
    for (const p of [0, 0.137, 0.5, 0.913, 1]) {
      const a = retargetToDoll(scratch, p, emptyPose())
      const b = retargetToDoll(scratch, p, emptyPose())
      expect(a).toEqual(b)
    }
  })

  it('writes every joint, so no value survives from a previous clip', () => {
    // The sampler leaves unanimated bones alone by design; a partially-written
    // Pose would carry the last clip's elbow into this clip's swing.
    const poisoned = emptyPose()
    poisoned.elbowL = 99
    poisoned.kneeR = -99
    poisoned.spine = [1, 0, 0, 0]
    retargetToDoll(scratch, 0.4, poisoned)
    expect(poisoned.elbowL).not.toBe(99)
    expect(poisoned.kneeR).not.toBe(-99)
    expect(Math.hypot(...poisoned.spine)).toBeCloseTo(1, 5)
  })

  it('does not allocate a Pose per call', () => {
    const out = emptyPose()
    expect(retargetToDoll(scratch, 0.2, out), 'returns the caller\'s object').toBe(out)
  })
})

describe('the doll is lossy, and the losses are the doll\'s shape', () => {
  it('drops the bones the doll has no joint for', () => {
    // Not a defect to fix — the doll has 13 parts and no fingers, toes or
    // eyes. Recorded so a later reader can tell a deliberate omission from an
    // oversight, which is the same reason ASSETS.md exists.
    for (const bone of ['hand.L', 'hand.R', 'toes.L', 'toes.R', 'eye.L', 'eye.R']) {
      expect(REST[bone], `'${bone}' exists in the source`).toBeDefined()
      expect(RETARGET_CHAIN, `'${bone}' has nowhere to land on the doll`).not.toContain(bone)
    }
  })

  it('keeps a bent elbow even though it drops the forearm twist', () => {
    // A revolute joint cannot express twist. What must NOT happen is the bend
    // going missing along with it.
    let maxElbow = 0
    for (let i = 0; i <= 60; i++) {
      const out = retargetToDoll(scratch, i / 60, emptyPose())
      maxElbow = Math.max(maxElbow, out.elbowL, out.elbowR)
    }
    expect(maxElbow, 'the scratch swings a bent arm').toBeGreaterThan(0.3)
  })
})

describe('limbs point where the source points them', () => {
  /**
   * The decisive check, and the one squinting at a screenshot cannot give you.
   *
   * A basis that is mirrored, transposed, or off by a yaw still produces unit
   * quaternions, in-range hinges and plenty of motion — every assertion above
   * would pass while the body animated inside-out. What it CANNOT fake is
   * pointing each limb the same way the source points it.
   *
   * So: take a limb's direction in the source's world frame, carry it into the
   * body frame with `SOURCE_TO_BODY`, and compare against the same limb's
   * direction after the commanded pose is composed through the doll's own FK.
   * Directions only — the two skeletons have different segment lengths, and
   * that difference is legitimate.
   *
   * The two conventions differ and that is the point: a source bone runs down
   * its own +Y (glTF), while a doll arm hangs along −Y from the shoulder.
   */
  const srcWorld = (clip: Clip, p: number): Record<string, Q4> => {
    const out: Record<string, Q4> = {}
    const tmp: Q4 = [0, 0, 0, 1]
    for (const bone of RETARGET_CHAIN) {
      const r = REST[bone]!
      const local: Q4 = clipBone(clip, bone, p, tmp)
        ? [tmp[0], tmp[1], tmp[2], tmp[3]]
        : [r.rot[0], r.rot[1], r.rot[2], r.rot[3]]
      out[bone] = r.parent === null || out[r.parent] === undefined ? local : qMul(out[r.parent]!, local)
    }
    return out
  }

  /** Source bone direction, carried into the body frame. */
  const srcDir = (w: Record<string, Q4>, bone: string): number[] =>
    qRotate(SOURCE_TO_BODY, qRotate(w[bone]!, [0, 1, 0]))

  /** Doll limb direction, composed through the commanded pose. */
  const dollDir = (pose: ReturnType<typeof emptyPose>, limb: 'armL' | 'armR' | 'thighL' | 'thighR'): number[] => {
    const torso = pose.spine
    const q =
      limb === 'armL' ? qMul(torso, pose.shoulderL)
      : limb === 'armR' ? qMul(torso, pose.shoulderR)
      : limb === 'thighL' ? pose.hipL
      : pose.hipR
    // Doll limbs hang along −Y from their joint; the pelvis is the identity root.
    return qRotate(q, [0, -1, 0])
  }

  const dot = (a: number[], b: number[]): number => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!

  it('agrees with the source on where every limb points, across a whole clip', () => {
    for (const [name, clip] of [['walk', walk], ['scratch', scratch]] as const) {
      let worst = 1
      let worstAt = ''
      for (let i = 0; i <= 40; i++) {
        const p = i / 40
        const w = srcWorld(clip, p)
        const pose = retargetToDoll(clip, p, emptyPose())
        for (const [limb, bone] of [
          ['armL', 'upper_arm.L'], ['armR', 'upper_arm.R'],
          ['thighL', 'upper_leg.L'], ['thighR', 'upper_leg.R'],
        ] as const) {
          const d = dot(srcDir(w, bone), dollDir(pose, limb))
          if (d < worst) { worst = d; worstAt = `${name} ${limb} at p=${p.toFixed(2)}` }
        }
      }
      // cos of the angle between the two directions. 0.98 ≈ 11°, which is the
      // room the doll's joint cones and its different proportions need — a
      // mirrored or yawed basis lands near −1 or 0, nowhere near this.
      expect(worst, `worst limb agreement: ${worstAt}`).toBeGreaterThan(0.98)
    }
  })

  it('would catch a mirrored basis — the guard against a vacuous check above', () => {
    // If the assertion above could pass with a wrong basis it would be worth
    // nothing, so: flip the frame conversion and confirm it fails loudly.
    const w = srcWorld(walk, 0.3)
    const pose = retargetToDoll(walk, 0.3, emptyPose())
    const mirrored = qRotate([0, 0, 0, 1], qRotate(w['upper_arm.L']!, [0, 1, 0])) // no yaw applied
    expect(dot(mirrored, dollDir(pose, 'armL')), 'un-yawed source must NOT agree').toBeLessThan(0.9)
  })
})
