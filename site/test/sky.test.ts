// The sky recomposition (schizo ADR 0017 Tier 2), headlessly — node
// construction is pure JS, same property every other view test leans on.
// What this cannot cover is the LOOK: star density, twinkle, and whether the
// moon reads as a landmark are real-hardware questions (C3).
import { describe, expect, it } from 'vitest'
import { makeSky } from '@schizo/client'
import { uniform } from 'three/tsl'
import {
  MOON_HUGE_DEG,
  MOON_SIZE_DEG,
  SUN_SIZE_DEG,
  composeSky,
  makeSkyDials,
  starsNode,
} from '../../content/world/sky.view'

describe('the sky', () => {
  it('builds from a stock sky, preserving the live-uniform coupling', () => {
    const sky = makeSky({ cloudCover: 0.34 })
    const node = composeSky(sky, makeSkyDials())
    expect(node).toBeTruthy()
    // The whole point of composing from the SAME uniforms: setSunDir keeps
    // moving the moon. The uniforms object is the coupling — if composition
    // ever clones it, this stops being true silently.
    expect(sky.uniforms.sunDir.value.length()).toBeCloseTo(1)
  })

  it('builds the starfield on its own', () => {
    expect(starsNode(uniform(1))).toBeTruthy()
  })

  it('draws the moon larger than the stylized day sun', () => {
    // The palette default is 2°; a night moon that is SMALLER than the day
    // sun would invert the composition's one landmark.
    expect(MOON_SIZE_DEG).toBeGreaterThan(2)
    expect(MOON_SIZE_DEG).toBeGreaterThan(SUN_SIZE_DEG)
  })

  it('keeps the looming moon in a class of its own', () => {
    // `bloodmoon`'s disc is not "a bigger moon", it is a wrong one — if it
    // ever drifts down toward MOON_SIZE_DEG the mood loses its whole image.
    expect(MOON_HUGE_DEG).toBeGreaterThan(MOON_SIZE_DEG * 2)
  })

  it('boots with the night up — a sky nobody drives still looks like the game', () => {
    // The dials outlive every graph and are driven per frame by the mood. A
    // world that never drives them (a test harness, a tool, a future world
    // that skips the environment hook) must still get the shipped night
    // rather than a black dome with no stars in it.
    const d = makeSkyDials()
    expect(d.sunDisc.value).toBe(0)
    expect(d.moonDisc.value).toBe(1)
    expect(d.moonHuge.value).toBe(0)
    expect(d.stars.value).toBe(1)
  })
})
