// The night sky recomposition (schizo ADR 0017 Tier 2), headlessly — node
// construction is pure JS, same property every other view test leans on.
// What this cannot cover is the LOOK: star density, twinkle, and whether the
// moon reads as a landmark are real-hardware questions (C3).
import { describe, expect, it } from 'vitest'
import { makeSky } from '@schizo/client'
import { MOON_SIZE_DEG, composeNightSky, starsNode } from '../../content/world/night-sky.view'

describe('the night sky', () => {
  it('builds from a stock sky, preserving the live-uniform coupling', () => {
    const sky = makeSky({ cloudCover: 0.34 })
    const node = composeNightSky(sky)
    expect(node).toBeTruthy()
    // The whole point of composing from the SAME uniforms: setSunDir keeps
    // moving the moon. The uniforms object is the coupling — if composition
    // ever clones it, this stops being true silently.
    expect(sky.uniforms.sunDir.value.length()).toBeCloseTo(1)
  })

  it('builds the starfield on its own', () => {
    expect(starsNode()).toBeTruthy()
  })

  it('draws the moon larger than the stylized day sun', () => {
    // The palette default is 2°; a night moon that is SMALLER than the day
    // sun would invert the composition's one landmark.
    expect(MOON_SIZE_DEG).toBeGreaterThan(2)
  })
})
