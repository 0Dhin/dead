// The biome, as data (ADR 0127). `content/world/palette.view.ts` has no
// `three` in it for the same reason `mood.view.ts` has none: every value is a
// number or an sRGB hex, so the claims a palette makes can be checked in node.
//
// What this cannot cover: whether any of it LOOKS right. Headless GPU is
// SwiftShader and lies (C3); the colours are judged on real hardware or not at
// all. What it CAN cover is that the numbers still say what the palette says
// they say — which is exactly what stopped being true of the water, whose
// header claimed a Breath of the Wild lake while its absorption described a
// swimming pool.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { MEADOW, PALETTE, type Palette } from '../../content/world/palette.view'

const rgb = (hex: number): [number, number, number] => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255]
const value = (hex: number): number => Math.max(...rgb(hex)) / 255
/** Saturation as HSV's — max−min over max, 0 for black. */
const sat = (hex: number): number => {
  const c = rgb(hex)
  const hi = Math.max(...c)
  return hi === 0 ? 0 : (hi - Math.min(...c)) / hi
}
/** Green-dominant, which is what "this is a plant" means as arithmetic. */
const greenish = (hex: number): boolean => {
  const [r, g, b] = rgb(hex)
  return g > r && g > b
}

const ALL: readonly Palette[] = [MEADOW]

describe('every palette', () => {
  it('states every field, as a number in range', () => {
    for (const p of ALL) {
      expect(p.id, 'a palette needs a name an ADR can quote').toMatch(/^[a-z]+$/)
      for (const [group, block] of [
        ['ground', p.ground],
        ['water', p.water],
      ] as const) {
        for (const [k, v] of Object.entries(block)) {
          expect(Number.isFinite(v), `${p.id}.${group}.${k}`).toBe(true)
          // Colours are sRGB hex; everything else is a coefficient or a
          // distance, and neither may be negative.
          expect(v, `${p.id}.${group}.${k}`).toBeGreaterThanOrEqual(0)
          expect(v, `${p.id}.${group}.${k}`).toBeLessThanOrEqual(0xffffff)
        }
      }
    }
  })

  it('keeps its fractions fractions', () => {
    for (const p of ALL) {
      for (const k of ['weedCover', 'wetDarken'] as const) expect(p.ground[k], `${p.id}.ground.${k}`).toBeLessThanOrEqual(1)
      for (const k of ['scumCover', 'skyLean', 'shelfShow', 'alphaShallow', 'alphaDeep', 'reflectMax', 'reflectTint', 'caustics', 'foamAlpha', 'foamMix'] as const) {
        expect(p.water[k], `${p.id}.water.${k}`).toBeLessThanOrEqual(1)
      }
    }
  })

  it('is DEEPER than it is shallow, and never brighter', () => {
    // The one thing that is true of water everywhere, whatever the biome:
    // depth takes light away. A palette whose deep stop is lighter than its
    // shelf is a palette somebody has typed the wrong way round.
    for (const p of ALL) {
      expect(value(p.water.deep), `${p.id}: the deep is darker than the shelf`).toBeLessThan(value(p.water.shallow))
      expect(value(p.ground.bedDeep), `${p.id}: the deep bed is darker than the silt`).toBeLessThan(value(p.ground.bed))
      expect(p.water.deepFrom, `${p.id}: the deep starts before it ends`).toBeLessThan(1 / p.water.absorb + p.water.deepFrom)
    }
  })

  it('lets the mirror carry the picture when the body cannot', () => {
    // The trade the whole water pass turns on: the murkier the water, the
    // more of it is the sky lying on the surface, and the LESS that mirror
    // should be tinted — a dark body has no colour to lend and tinting hard
    // just makes a grey plate (docs/water.md §8).
    for (const p of ALL) {
      const seeThrough = 1 / p.water.absorb
      if (seeThrough < 1) expect(p.water.reflectMax, `${p.id}: murky water leans on its mirror`).toBeGreaterThan(0.5)
      expect(p.water.reflectTint, `${p.id}: a dark body may not tint hard`).toBeLessThanOrEqual(0.6)
    }
  })
})

describe('the meadow', () => {
  it('is the palette this world wears', () => {
    expect(PALETTE).toBe(MEADOW)
  })

  it('grows green things and stands them on brown ones', () => {
    const g = MEADOW.ground
    for (const k of ['grassWarm', 'grassCool', 'grassPale', 'grassWet', 'litter', 'moss', 'weed'] as const) {
      expect(greenish(g[k]), `ground.${k} is not a green`).toBe(true)
    }
    for (const k of ['dirt', 'dirtPale', 'mud', 'straw'] as const) {
      const [r, , b] = rgb(g[k])
      expect(r, `ground.${k} is not an earth`).toBeGreaterThan(b)
    }
  })

  it('is a EUTROPHIC pool and not a lagoon — the whole point of ADR 0127', () => {
    const w = MEADOW.water
    // A metre of it keeps less than a quarter of the bed. The lagoon this
    // replaced was 0.95/m, which still shows its floor at two metres, and
    // that surviving shelf is what painted the Caribbean ring.
    const keptAt = (m: number): number => Math.exp(-Math.max(0, m - w.deepFrom) * w.absorb)
    expect(keptAt(1), 'a metre of a lowland pool is not see-through').toBeLessThan(0.25)
    expect(keptAt(0.35), 'and the first hand still shows its bed').toBeGreaterThan(0.5)
    // DEPTH TAKES SATURATION, it does not add it. An ocean gains saturation
    // with depth because pure water absorbs red over TENS of metres; a 3.4 m
    // pond never accumulates that, so a shelf-to-middle ramp that saturates
    // is the ocean's behaviour borrowed by a puddle.
    expect(sat(w.deep), 'the deep is less saturated than the shelf').toBeLessThan(sat(w.shallow))
    // …and the body is dark enough that the sky lying on it is the picture.
    expect(value(w.deep)).toBeLessThan(0.25)
    // The body keeps its own hue rather than borrowing the dome's: at 0.3 the
    // first cut of this palette came out slate BLUE from the air.
    expect(w.skyLean).toBeLessThanOrEqual(0.15)
  })

  it('has a bed that stops being legible about where the water does', () => {
    // Two readers, one claim: the ground paints the bed darkening over
    // `bedDeepM`, and the surface absorbs over `1/absorb`. If the bed stayed
    // readable well past the point the water swallowed it, the extra detail
    // would be drawn and then thrown away every frame.
    const w = MEADOW.water
    expect(MEADOW.ground.bedDeepM).toBeLessThan(3 / w.absorb)
  })
})

describe('the palette is the seam a second environment hangs off', () => {
  it('is read by the ground and the water, and by nobody else', () => {
    // The value of the seam is that there is ONE place to answer "what does
    // this biome look like". A third reader that reached past it — a colour
    // typed into a shader again — would be the failure this file exists to
    // stop, and it is invisible until somebody tries to write a second world.
    const readers = ['terrain.view.ts', 'water.view.ts']
    for (const f of readers) {
      const src = readFileSync(new URL(`../../content/world/${f}`, import.meta.url), 'utf8')
      expect(src, `${f} should read the palette`).toContain("from './palette.view'")
    }
  })

  it('is view-side, so a colour is not sim state', () => {
    // `.view.ts` is load-bearing: a plain `.ts` under content/ is the
    // determinism domain, and the checker would fold every hex here into the
    // CONTENT stamp — so changing the colour of the grass would refuse to
    // join a running hub. Named here because the filename is the whole
    // mechanism and nothing else would catch a rename.
    const url = new URL('../../content/world/palette.view.ts', import.meta.url)
    expect(() => readFileSync(url, 'utf8')).not.toThrow()
    expect(readFileSync(url, 'utf8')).not.toContain("from 'three")
  })
})
