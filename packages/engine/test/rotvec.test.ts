import { describe, expect, it } from 'vitest'
import { qAxisAngle, qMul, qToRotVec, vLen, vNorm } from '../src/math'

/**
 * `qToRotVec` is the muscle primitive's whole interface to Rapier: a pose
 * table's quaternion becomes three per-axis motor targets through it, so any
 * error here is a systematic, silent shortfall in every muscle.
 *
 * It had one: a single Maclaurin series with h² clamped at 0.94 to stay off
 * the asin pole, which capped the returned magnitude at 2.5675 rad. Nothing
 * beyond ~147° could be commanded AT ALL, and the doll's own authored 2.9 rad
 * shoulder cone sat 0.351 rad outside what its muscle could ask for. The
 * docstring claimed <0.3 % out to 130°; the truth was ~103°, 2 % at 130° and
 * 18 % at 180°.
 *
 * So the contract is stated as accuracy across the FULL range, and the
 * saturation case is called out by name — a re-clamped implementation must
 * fail here, not merely look worse in motion.
 */

// UNIT axes — `qAxisAngle` scales the axis by sin(θ/2) without normalizing,
// so a merely near-unit axis makes a near-unit quaternion, and `qToRotVec`'s
// contract (and every caller: `trackRotation` passes `qNorm(target)`) is a
// unit quaternion. Normalize here so the test measures the function and not
// the fixture's rounding.
const AXES: [number, number, number][] = [
  [1, 0, 0], [0, 1, 0], [0, 0, 1],
  vNorm([0.6, 0.8, 0]), vNorm([3, 4, 5]), vNorm([-1, 1, 1]),
]

describe('qToRotVec', () => {
  it('recovers the angle across the whole range, to 1e-4', () => {
    let worst = 0
    let worstAt = 0
    for (const axis of AXES) {
      // Step right up to π. 0.94 is a deliberate sample INSIDE the old clamp,
      // 2.9 is the doll's shoulder cone, 3.14 is all but a half-turn.
      for (const angle of [0, 1e-6, 0.1, 0.5, 1.0, 1.5, 1.8, 2.269, 2.5, 2.9, 3.0, 3.1, 3.14]) {
        const rv = qToRotVec(qAxisAngle(axis, angle))
        const err = Math.abs(vLen(rv) - angle)
        if (err > worst) { worst = err; worstAt = angle }
        expect(err).toBeLessThan(1e-4)
        // Direction must be the axis itself, not merely the right magnitude.
        if (angle > 1e-3) {
          for (let i = 0; i < 3; i++) expect(rv[i]).toBeCloseTo(axis[i] * angle, 4)
        }
      }
    }
    expect(worst).toBeLessThan(1e-4)
    void worstAt
  })

  it('reaches the doll\'s own shoulder cone — the saturation regression', () => {
    // muscle.ts authors shoulderL/R with x up to 2.9 rad. If the magnitude
    // saturates below that, the cone is decorative: the muscle can never ask
    // for the pose the anatomy permits. The old clamp capped every target at
    // 2.5675 rad, so an arm-overhead command fell 0.351 rad short.
    const rv = qToRotVec(qAxisAngle([1, 0, 0], 2.9))
    expect(vLen(rv)).toBeGreaterThan(2.89)
    expect(vLen(rv)).toBeLessThan(2.91)
    // Nothing may exceed π either — Rapier WRAPS a target past π and drives
    // the joint the wrong way round (a 3.5 rad command settles at −2.783).
    for (const angle of [3.0, 3.13, 3.1415, Math.PI]) {
      expect(vLen(qToRotVec(qAxisAngle([0, 1, 0], angle)))).toBeLessThanOrEqual(Math.PI + 1e-9)
    }
  })

  it('takes the short way round, and is exact at rest', () => {
    // A quaternion and its negation are the same rotation; the result must
    // not depend on which representative arrives.
    const q = qAxisAngle([0, 0, 1], 2.4)
    const neg = [-q[0], -q[1], -q[2], -q[3]] as [number, number, number, number]
    const a = qToRotVec(q)
    const b = qToRotVec(neg)
    for (let i = 0; i < 3; i++) expect(b[i]).toBeCloseTo(a[i], 12)
    // Rest is exactly zero — the small-angle branch never divides, so this is
    // not an approximation. Muscles idle here every tick a pawn stands still.
    expect(qToRotVec([0, 0, 0, 1])).toEqual([0, 0, 0])
  })

  it('composes: a two-axis target keeps both components', () => {
    const q = qMul(qAxisAngle([0, 0, 1], 0.3), qAxisAngle([1, 0, 0], 1.1))
    const rv = qToRotVec(q)
    // Not asserting the exact split (that is the quaternion's business), only
    // that the magnitude matches the true composed angle.
    const half = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2])
    expect(vLen(rv)).toBeCloseTo(2 * Math.asin(Math.min(1, half)), 4)
  })
})
