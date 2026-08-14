import { describe, expect, it } from 'vitest'
import { gripCurve } from '../../content/vehicles/kit'

/**
 * The tyre slip curve (VehicleSpec.grip, schizo ADR 0022) — a friction MULTIPLIER that
 * holds FULL grip up to peakSlip, then breaks away smoothly toward slideFrac.
 * μ_effective = perSurface · gripCurve(slip). Pure + IEEE-exact (determinism
 * domain), so it's headless-testable like hullSlip/wheelLongSlip.
 */

const PEAK = 7
const SLIDE = 0.7

describe('gripCurve', () => {
  it('holds full grip (1.0) up to and at the peak', () => {
    expect(gripCurve(0, PEAK, SLIDE)).toBe(1)
    expect(gripCurve(3, PEAK, SLIDE)).toBe(1)
    expect(gripCurve(PEAK, PEAK, SLIDE)).toBe(1) // continuous at the peak
  })

  it('breaks away past the peak — monotonically decreasing toward slideFrac', () => {
    const a = gripCurve(PEAK + 2, PEAK, SLIDE)
    const b = gripCurve(PEAK + 8, PEAK, SLIDE)
    const c = gripCurve(PEAK + 40, PEAK, SLIDE)
    expect(a).toBeLessThan(1) // let go
    expect(b).toBeLessThan(a) // …progressively
    expect(c).toBeLessThan(b)
    expect(a).toBeGreaterThan(SLIDE) // …but never below the slide floor
    expect(c).toBeGreaterThan(SLIDE)
  })

  it('approaches slideFrac in a big slide (a burnout / washout keeps some grip)', () => {
    expect(gripCurve(1000, PEAK, SLIDE)).toBeCloseTo(SLIDE, 2)
  })

  it('a looser tyre (lower slideFrac) sheds more grip once broken away', () => {
    expect(gripCurve(PEAK * 3, PEAK, 0.4)).toBeLessThan(gripCurve(PEAK * 3, PEAK, 0.8))
  })
})
