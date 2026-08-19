// The particle sprite texture, and two defects in how it was built. Neither is
// visible in code review — they live in `CanvasTexture`'s inherited defaults
// and in the fact that a canvas backing store is premultiplied — so both get
// assertions.
//
// HONEST PROVENANCE: these were found while chasing a "black squares" report
// and were twice mistaken for its cause. They were not. That was the AO normal
// buffer (ADR 0041). These are real but separate, and they cause their own
// quieter artifacts — a flat block for a distant puff, and a dark rim on any
// sprite that takes its colour from `map`.
import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { puffTexture, skidTexture } from '../src/render/puff'

const tex = puffTexture()
const data = tex.image.data as Uint8Array
const W = tex.image.width as number
const H = tex.image.height as number
const alpha = (x: number, y: number): number => data[(y * W + x) * 4 + 3]

describe('puffTexture — the sprite every particle system draws', () => {
  it('is NOT mipmapped, because these sprites are small', () => {
    // THE DEFECT: `CanvasTexture` inherits `generateMipmaps = true` and
    // `minFilter = LinearMipmapLinearFilter`. A smoke puff at distance is
    // under 2 px, and at that size the sampler reaches a mip where box
    // averaging has flattened the radial gradient to ONE uniform value —
    // measured 0 % alpha contrast at 2x2 and below, so a distant puff draws as
    // a flat block instead of a soft one.
    //
    // This cannot be fixed with a nicer gradient: averaging a blob down to a
    // single texel is what a mip level IS, so the shape is gone by
    // construction. The only fix is to not build the chain.
    expect(tex.generateMipmaps).toBe(false)
    expect(tex.minFilter).toBe(THREE.LinearFilter)
    expect(tex.magFilter).toBe(THREE.LinearFilter)
  })

  it('keeps RGB white where alpha is ZERO — which a canvas cannot do', () => {
    // THE OTHER DEFECT, and the reason this is a `DataTexture`. A canvas backing
    // store is PREMULTIPLIED: write (255,255,255,0) and it stores (0,0,0,0),
    // so the colour is destroyed wherever the sprite is fully transparent.
    // Verified against the real thing in Chrome — a canvas-built puff reads
    // back `cornerRGBA: [0,0,0,0]` however carefully the bytes were written.
    //
    // It matters because bilinear filtering interpolates RGB independently of
    // alpha: a texel just inside the rim gets dragged toward black while its
    // alpha is still non-zero, which is a dark halo on every sprite that takes
    // its colour from `map`. Nothing dark may exist in the image at all.
    let transparent = 0
    for (let i = 0; i < data.length; i += 4) {
      expect(data[i]).toBe(255)
      expect(data[i + 1]).toBe(255)
      expect(data[i + 2]).toBe(255)
      if (data[i + 3] === 0) transparent++
    }
    // And there MUST be transparent texels — a disc, so a billboard never
    // shows its own square outline. Zero here means the falloff stopped
    // reaching the edge.
    expect(transparent).toBeGreaterThan(0)
  })

  it('actually falls off — solid core, zero corners, no rim', () => {
    // An even-sized image has no texel exactly on centre, so the peak sits
    // half a texel out at ~0.93 rather than 1.0.
    expect(alpha(W >> 1, H >> 1)).toBeGreaterThan(230)
    expect(alpha(0, 0)).toBe(0)
    expect(alpha(W - 1, H - 1)).toBe(0)
    let prev = alpha(W >> 1, H >> 1)
    for (let x = (W >> 1) + 1; x < W; x++) {
      const a = alpha(x, H >> 1)
      expect(a).toBeLessThanOrEqual(prev)
      prev = a
    }
  })

  it('holds real gradient at the sizes these sprites are actually drawn', () => {
    // The regression this stands against, stated as the thing that broke: box
    // the image down the way a mip chain would and the contrast collapses.
    // Here at mip 0 — the only level that now exists — it must not.
    let lo = 255
    let hi = 0
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < lo) lo = data[i]
      if (data[i] > hi) hi = data[i]
    }
    expect((hi - lo) / hi).toBeGreaterThan(0.9) // ~100 % contrast, not a flat block
  })
})

describe('skidTexture — the opposite case, deliberately', () => {
  it('KEEPS its mipmaps', () => {
    // Not an oversight, and worth an assertion so nobody "fixes" it to match
    // the puff above. A skid mark is a large ground decal seen at grazing
    // angles across many metres — the regime mipmaps exist for. The puff's
    // problem is that it is TINY, not that mips are bad.
    //
    // It also stays a CanvasTexture: `skids.ts` reads only its alpha (colour
    // rides the `aTint` attribute), so the premultiplied store costs nothing.
    const g = globalThis as { document?: unknown }
    const had = 'document' in g
    if (!had) {
      // skidTexture is still canvas-built; give it the minimum to run.
      g.document = {
        createElement: () => ({
          width: 0,
          height: 0,
          getContext: () => ({
            createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
            putImageData: () => {},
          }),
        }),
      }
    }
    expect(skidTexture().generateMipmaps).toBe(true)
    if (!had) delete g.document
  })
})
