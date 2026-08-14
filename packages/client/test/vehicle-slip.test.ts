import { describe, expect, it } from 'vitest'
import { qAxisAngle, type Q4 } from '@schizo/engine'
import { hullSlip, wheelLongSlip } from '../src/render/vehicleSlip'

/**
 * The render-only slip helper that feeds tire smoke/dust, skid marks, and the
 * tire-screech audio. Only the pure cores are tested here (the world-reading
 * `vehicleSlip` wrapper is exercised live) — the math is what has to be right:
 * a rolling wheel reads ~0 longitudinal slip, a locked/spinning one reads high,
 * and a sideways-sliding hull reads its slide as lateral slip.
 */

const IDENT: Q4 = [0, 0, 0, 1]

describe('hullSlip', () => {
  it('splits velocity into forward vs lateral in the hull frame', () => {
    // Identity rotation → nose faces −Z, right faces +X.
    const forward = hullSlip([0, 0, -5], IDENT)
    expect(forward.forwardSpeed).toBeCloseTo(5) // moving along the nose
    expect(forward.lateralSlip).toBeCloseTo(0)
    expect(forward.speed).toBeCloseTo(5)

    const sideways = hullSlip([4, 0, 0], IDENT)
    expect(sideways.forwardSpeed).toBeCloseTo(0)
    expect(sideways.lateralSlip).toBeCloseTo(4) // pure sideways slide (a drift)
  })

  it('rotates the frame with the hull (yaw 90° swaps forward/right)', () => {
    const rot = qAxisAngle([0, 1, 0], Math.PI / 2)
    const s = hullSlip([0, 0, -5], rot) // still moving world −Z, but hull turned
    expect(Math.abs(s.forwardSpeed)).toBeCloseTo(5 * 0, 5) // −Z is now the hull's side
    expect(Math.abs(s.lateralSlip)).toBeCloseTo(5)
  })

  it('flags airborne by vertical speed', () => {
    expect(hullSlip([0, 0.5, 3], IDENT).grounded).toBe(true)
    expect(hullSlip([0, 6, 3], IDENT).grounded).toBe(false)
  })
})

describe('wheelLongSlip', () => {
  const R = 0.44

  it('is ~0 for a freely rolling wheel (surface speed matches ground)', () => {
    // Forward roll is NEGATIVE spin about +X; at forwardSpeed v the matching
    // spin is −v/r. So angvel.x = −v/R should read zero slip.
    const v = 6
    expect(wheelLongSlip(IDENT, [-v / R, 0, 0], R, v)).toBeCloseTo(0, 4)
  })

  it('reads the full ground speed as slip for a locked wheel', () => {
    expect(wheelLongSlip(IDENT, [0, 0, 0], R, 6)).toBeCloseTo(6)
  })

  it('reads overspin as slip for wheelspin', () => {
    const v = 4
    // Spinning at twice the rolling rate → surface speed 8 vs ground 4 → slip 4.
    expect(wheelLongSlip(IDENT, [(-2 * v) / R, 0, 0], R, v)).toBeCloseTo(4)
  })
})
