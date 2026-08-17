import { describe, expect, it } from 'vitest'
import { RUN_AHEAD_TICKS, RUN_AHEAD_MAX_TICKS } from '@schizo/engine/net'
import { RunAhead } from '../src/net/runahead'

/**
 * The adaptive run-ahead controller (ADR 0030) as a pure regulator: seeds
 * from the hello RTT, raises fast on a late report, trims slowly on an
 * excessive one, holds inside the band, and respects both bounds. The wire
 * half (does regulating this actually keep inputs on time at real RTT?) is
 * site/test/net-latency.test.ts.
 */

/** Advance in 60 Hz frames, the cadence the session drives it at. */
const settle = (ra: RunAhead, frames: number): void => {
  for (let i = 0; i < frames; i++) ra.advance(1 / 60)
}

describe('RunAhead', () => {
  it('seeds at the v8 floor for a LAN and higher for a real RTT', () => {
    expect(new RunAhead(0).ra).toBe(RUN_AHEAD_TICKS)
    expect(new RunAhead(5).ra).toBe(RUN_AHEAD_TICKS) // sub-tick RTT: still the floor
    const seeded = new RunAhead(120).ra
    // 120 ms ≈ 7.2 ticks of round trip + the safety pad — well past the
    // floor, and enough that a fresh joiner's first frames arrive early.
    expect(seeded).toBeGreaterThanOrEqual(9)
    expect(seeded).toBeLessThanOrEqual(RUN_AHEAD_MAX_TICKS)
  })

  it('a late report raises it, quickly — lateness is live rubber-banding', () => {
    const ra = new RunAhead(0)
    ra.onLead(-4) // frames arriving 4 ticks late at the hub
    settle(ra, 60) // one second
    expect(ra.ra).toBeGreaterThanOrEqual(RUN_AHEAD_TICKS + 5.5) // ≥ +(2−(−4)) at ≥ 5.5/s realized
    // …and the raise is the full measured deficit + the safety band.
    settle(ra, 120)
    expect(ra.ra).toBeCloseTo(RUN_AHEAD_TICKS + 6, 5)
  })

  it('a comfortable lead holds steady — no hunting inside the band', () => {
    const ra = new RunAhead(100)
    const before = ra.ra
    for (let i = 0; i < 10; i++) {
      ra.onLead(4) // inside [2, 7]
      settle(ra, 60)
    }
    expect(ra.ra).toBe(before)
  })

  it('an excessive lead trims slowly, and never below the floor', () => {
    const ra = new RunAhead(200)
    const start = ra.ra
    ra.onLead(15)
    settle(ra, 60)
    expect(ra.ra).toBeLessThan(start)
    expect(start - ra.ra).toBeLessThanOrEqual(1.01) // ≤ 1 tick/s down
    for (let i = 0; i < 120; i++) {
      ra.onLead(30)
      settle(ra, 60)
    }
    expect(ra.ra).toBe(RUN_AHEAD_TICKS)
  })

  it('clamps at the cap under an absurd deficit', () => {
    const ra = new RunAhead(0)
    ra.onLead(-500)
    settle(ra, 600)
    expect(ra.ra).toBe(RUN_AHEAD_MAX_TICKS)
  })
})
