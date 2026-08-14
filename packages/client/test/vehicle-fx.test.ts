import { describe, expect, it } from 'vitest'
import { integrateHeat } from '../src/render/vehicleFx'

/**
 * The tire-heat model core — the premium "gradual burnout" mechanic. Heat must
 * BUILD under sustained slip and LINGER (cool gradually) after, so smoke and
 * marks that key off heat ramp in and fade out instead of snapping on/off.
 */

const dt = 1 / 60

describe('integrateHeat', () => {
  it('builds toward full under sustained hard slip, then cools to cold', () => {
    let heat = 0
    for (let i = 0; i < 60 * 2; i++) heat = integrateHeat(heat, 14, dt) // 2s of hard drift
    expect(heat).toBeGreaterThan(0.9) // built up

    const hot = heat
    for (let i = 0; i < 30; i++) heat = integrateHeat(heat, 0, dt) // 0.5s off-throttle
    expect(heat).toBeLessThan(hot) // cooling…
    expect(heat).toBeGreaterThan(0.5) // …but LINGERS (not instant off)

    for (let i = 0; i < 60 * 4; i++) heat = integrateHeat(heat, 0, dt)
    expect(heat).toBe(0) // fully cold after a few seconds
  })

  it('stays cold below the slip threshold (rolling / gentle steering)', () => {
    let heat = 0
    for (let i = 0; i < 120; i++) heat = integrateHeat(heat, 2, dt) // slip under SLIP_ON
    expect(heat).toBe(0)
  })

  it('a quick flick heats far less than a sustained drift', () => {
    let flick = 0
    for (let i = 0; i < 10; i++) flick = integrateHeat(flick, 14, dt) // ~0.16s
    let sustained = 0
    for (let i = 0; i < 60; i++) sustained = integrateHeat(sustained, 14, dt) // 1s
    expect(flick).toBeLessThan(sustained)
    expect(flick).toBeLessThan(0.5)
  })
})
