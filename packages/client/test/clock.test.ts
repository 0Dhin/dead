import { describe, expect, it } from 'vitest'
import { TICK_RATE } from '@schizo/engine'
import { ClockEstimator } from '../src/net/clock'

/**
 * The C0-continuous clock estimate: hub corrections SLEW into the
 * estimate at a bounded rate instead of snapping it — renderAlpha samples
 * this, so a snap is a whole-scene time-warp (the rhythmic ADS hitch under
 * network jitter). These pin the contract: bounded advance rate,
 * convergence, snap-beyond-threshold, monotonicity, and the NCP-1
 * never-outrun-the-hub rule.
 */

const SLEW = 3
const SNAP = 12

describe('ClockEstimator (NCP-9)', () => {
  it('advances at a bounded rate — never more than ±slew off real time', () => {
    const c = new ClockEstimator(100, SLEW, SNAP)
    c.correct(100 - 50) // huge downward pressure... clamped to hub+45 → -5 offset
    for (let i = 0; i < 100; i++) {
      const before = c.est
      c.advance(1 / 60)
      const rate = (c.est - before) * 60
      expect(rate).toBeGreaterThanOrEqual(TICK_RATE - SLEW - 1e-9)
      expect(rate).toBeLessThanOrEqual(TICK_RATE + SLEW + 1e-9)
      expect(c.est).toBeGreaterThan(before) // strictly monotonic
    }
  })

  it('converges onto a small correction and stays converged', () => {
    const c = new ClockEstimator(100, SLEW, SNAP)
    // Hub says we're 6 ticks behind (under the snap threshold → slewed).
    c.correct(106)
    expect(c.est).toBe(100) // no snap — continuity preserved
    let t = 0
    while (t < 5 && Math.abs(c.est - (106 + t * TICK_RATE)) > 0.01) {
      c.advance(1 / 60)
      t += 1 / 60
    }
    // 6 ticks at 3 ticks/s ≈ 2 s to drain.
    expect(t).toBeLessThan(2.5)
    expect(c.est).toBeCloseTo(106 + t * TICK_RATE, 1)
  })

  it('a correction beyond the snap threshold snaps (a hitch is coming anyway)', () => {
    const c = new ClockEstimator(100, SLEW, SNAP)
    c.correct(100 + SNAP + 8)
    expect(c.est).toBe(100 + SNAP + 8) // snapped, skew cleared
    c.advance(1 / 60)
    expect(c.est).toBeCloseTo(100 + SNAP + 8 + 1, 4) // plain advance after
  })

  it('never settles past hub + slack (the NCP-1 op-margin rule)', () => {
    const c = new ClockEstimator(100, SLEW, SNAP)
    // Hub is far BEHIND our estimate (we ran fast / stale broadcast):
    // hub 50 + slack 45 = 95 < settled 100 → a −5-tick skew, slewed.
    c.correct(50, 45)
    expect(c.est).toBe(100) // continuous — no snap for a 5-tick correction
    // Drain fully with zero wall time... advance in small steps: est grows
    // by dt·60 + drain; the SETTLED point (est + skew) must equal 105 + dt·60·elapsed.
    let elapsed = 0
    for (let i = 0; i < 240; i++) {
      c.advance(1 / 60)
      elapsed += 1 / 60
    }
    // After 4 s the 5-tick skew has fully drained (needs ~1.7 s at rate 3):
    // est should sit at the clamped settle point advanced by elapsed time.
    expect(c.est).toBeCloseTo(95 + elapsed * TICK_RATE, 3)
  })

  it('reset is authoritative and clears pending skew', () => {
    const c = new ClockEstimator(100, SLEW, SNAP)
    c.correct(108)
    c.reset(500)
    c.advance(1 / 60)
    expect(c.est).toBeCloseTo(501, 6) // no leftover drain
  })

  it('a stale-burst after a main-thread stall NEVER snaps the clock back', () => {
    // The storm seen live: the thread stalls ~5 s (pipeline compiles while
    // the player starts moving), est keeps counting via wall-time advance,
    // then the queued clock broadcasts drain oldest-first within a few ms.
    const c = new ClockEstimator(1000, SLEW, SNAP)
    let wallMs = 0
    const tickAt = (estSeconds: number): void => {
      for (let i = 0; i < estSeconds * 60; i++) c.advance(1 / 60)
      wallMs += estSeconds * 1000
    }
    tickAt(5) // est ≈ 1300, correct — the stall queued 10 broadcasts behind it
    const before = c.est
    // Burst: hubClocks from 5 s ago up to fresh, delivered 5 ms apart.
    for (let k = 0; k < 10; k++) c.correct(1000 + k * 30, 45, wallMs + k * 5)
    expect(c.est, 'no backwards snap from stale readings').toBeGreaterThanOrEqual(before)
    // The freshest reading (1270+45 > est) implied nothing to fix: quiet.
    expect(Math.abs(c.lastCorrection)).toBeLessThan(SNAP)
  })

  it('a GENUINE hub clock jump is accepted on the second spaced reading', () => {
    const c = new ClockEstimator(1000, SLEW, SNAP)
    // The hub's stall guard moved its clock 200 ticks back; every subsequent
    // broadcast repeats the lower reading at ~500 ms cadence.
    c.correct(800, 45, 0) // first sighting: held
    const afterFirst = c.est
    expect(afterFirst).toBe(1000) // no snap yet
    c.correct(830, 45, 500) // second reading, spaced past the burst window
    expect(c.est, 'confirmed — snapped down to hub + slack').toBeLessThan(900)
  })

  it('a fresh in-band reading clears a pending downward suspicion', () => {
    const c = new ClockEstimator(1000, SLEW, SNAP)
    c.correct(800, 45, 0) // stale sighting: held
    c.correct(1000, 45, 100) // fresh reading — settled is fine, suspicion cleared
    c.correct(830, 45, 600) // another stale one much later: held AGAIN, not confirmed
    expect(c.est).toBe(1000)
  })

  it('counts corrections above a quarter tick for the probe', () => {
    const c = new ClockEstimator(100, SLEW, SNAP)
    c.correct(100.1) // dust — uncounted
    expect(c.corrections).toBe(0)
    c.correct(103)
    expect(c.corrections).toBe(1)
    // settled was 100.1 (the dust correction still slews) → 2.9 to go.
    expect(c.lastCorrection).toBeCloseTo(2.9, 5)
  })
})
