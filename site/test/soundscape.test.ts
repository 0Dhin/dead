import { describe, expect, it } from 'vitest'
import { crossfadeGains, equalPowerFade } from '../../content/world/soundscape-mix.view'

/**
 * The soundscape's join math, headless. The WebAudio voices live in
 * soundscape.view.ts; this pins the thing that used to click — the
 * equal-power handoff across a loop point.
 */
describe('soundscape mix', () => {
  it('equal-power endpoints are silent on the incoming / outgoing side', () => {
    const start = equalPowerFade(0)
    expect(start.out).toBeCloseTo(1, 5)
    expect(start.inn).toBeCloseTo(0, 5)
    const end = equalPowerFade(1)
    expect(end.out).toBeCloseTo(0, 5)
    expect(end.inn).toBeCloseTo(1, 5)
  })

  it('equal-power midpoint keeps energy near 1 (no +3 dB bump)', () => {
    const mid = equalPowerFade(0.5)
    const energy = mid.out * mid.out + mid.inn * mid.inn
    expect(energy).toBeCloseTo(1, 5)
  })

  it('a bed stays solo until the fade window, then asks for the next voice', () => {
    const duration = 20
    const fade = 4
    const early = crossfadeGains(10, duration, fade)
    expect(early.nextShouldPlay).toBe(false)
    expect(early.current).toBe(1)
    expect(early.next).toBe(0)

    const atFade = crossfadeGains(duration - fade, duration, fade)
    expect(atFade.nextShouldPlay).toBe(true)
    expect(atFade.current).toBeCloseTo(1, 5)
    expect(atFade.next).toBeCloseTo(0, 5)

    const midFade = crossfadeGains(duration - fade / 2, duration, fade)
    expect(midFade.nextShouldPlay).toBe(true)
    expect(midFade.current).toBeGreaterThan(0.6)
    expect(midFade.next).toBeGreaterThan(0.6)

    const done = crossfadeGains(duration, duration, fade)
    expect(done.current).toBe(0)
    expect(done.next).toBe(1)
    expect(done.nextShouldPlay).toBe(true)
  })
})
