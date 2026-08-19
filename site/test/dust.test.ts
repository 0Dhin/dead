// The ambient dust field, headlessly. Node CONSTRUCTION is pure JS — no GPU is
// touched until a renderer compiles the graph — which is the property
// `post.test.ts` and `night-sky.test.ts` already lean on. That buys three real
// things here: the graph is proven to BUILD, the tier lever is proven to move
// only a draw parameter (ADR 0016), and the two invariants the fold depends on
// are pinned as assertions rather than as comments.
//
// What this cannot cover: whether it LOOKS like dust. Density, mote size and
// whether the field reads as air or as a dirty lens are real-hardware
// questions (C3), and the headless GPU is SwiftShader and lies.
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { pass } from 'three/tsl'
import type { View } from '@schizo/client'
import { dustAlloc, dustCount, foldAxis, makeDust, seedMotes } from '../../content/world/dust.view'
import { QUALITY, QUALITY_NAMES } from '../../content/world/quality.view'

/** Everything `makeDust` touches: a scene to add the mesh to, a perspective
 *  camera for the FOV, and a renderer that can only answer its size. */
function stubView(): View {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
  return {
    scene,
    camera,
    scenePass: pass(scene, camera),
    post: { outputColorTransform: true, outputNode: null, needsUpdate: false },
    renderer: { getDrawingBufferSize: (t: THREE.Vector2) => t.set(1920, 1080) },
    render: () => {},
  } as unknown as View
}

const meshOf = (view: View): THREE.Mesh =>
  view.scene.children.find((c) => (c as THREE.Mesh).isMesh) as THREE.Mesh

describe('foldAxis', () => {
  it('answers in [0, m) for negatives, which is the whole reason it exists', () => {
    // The camera-relative fold feeds this negatives constantly (the camera is
    // at positive world coordinates most of the time), and `%` would answer
    // in (-m, m) and pile half the field onto one face of the box.
    for (const v of [-0.001, -1, -25.5, -1e4, -1e7]) {
      const f = foldAxis(v, 26)
      expect(f, `${v}`).toBeGreaterThanOrEqual(0)
      expect(f, `${v}`).toBeLessThan(26)
    }
  })

  it('agrees with % on positives and is congruent modulo m', () => {
    for (const v of [0, 0.5, 13, 25.999, 26, 51]) {
      expect(foldAxis(v, 26)).toBeCloseTo(v % 26, 9)
    }
    for (const v of [-70.25, 12.5, 333.75]) {
      expect((foldAxis(v, 26) - v) / 26).toBeCloseTo(Math.round((foldAxis(v, 26) - v) / 26), 9)
    }
  })
})

describe('the mote field', () => {
  it('stays UNIFORM across the box, because the fold assumes it', () => {
    // Not a style preference. The box is folded around the CAMERA, so a seed
    // distribution biased toward (say) the floor would not read as dust
    // settling — the bias would slide up and down with the camera and show as
    // a band of density travelling with the player. Height falloff is a
    // function of world y in the shader for exactly this reason.
    const { seed } = seedMotes(20_000)
    const buckets = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    for (let axis = 0; axis < 3; axis++) {
      buckets.fill(0)
      for (let i = axis; i < seed.length; i += 3) {
        expect(seed[i]).toBeGreaterThanOrEqual(0)
        expect(seed[i]).toBeLessThan(1)
        buckets[Math.min(9, Math.floor(seed[i] * 10))]++
      }
      // 20k samples over 10 buckets: 2000 each. A 15% band is loose enough
      // never to flake and tight enough to catch a real bias.
      for (const b of buckets) expect(b, `axis ${axis}`).toBeGreaterThan(1700)
    }
  })

  it('is the same field every session', () => {
    // Render domain, so native randomness is legal (D3 stops at the layer
    // boundary) — but a fixed field means a change on screen is a change
    // someone made, which is what makes a look judgeable at all.
    expect(Array.from(seedMotes(8).seed)).toEqual(Array.from(seedMotes(8).seed))
    expect(Array.from(seedMotes(8, 1).seed)).not.toEqual(Array.from(seedMotes(8, 2).seed))
  })

  it('sizes its buffers for the richest tier in the table', () => {
    // The failure this stops is silent: a tier added at a higher density than
    // the buffers were built for would set `instanceCount` past the end of
    // the attributes and draw garbage, with no error anywhere.
    for (const name of QUALITY_NAMES) {
      expect(dustCount(QUALITY[name].dust), name).toBeLessThanOrEqual(dustAlloc())
    }
    expect(dustAlloc()).toBeGreaterThan(0)
  })
})

describe('makeDust', () => {
  it('builds one instanced draw, uncullable, that never moves', () => {
    const view = stubView()
    makeDust(view)
    const mesh = meshOf(view)
    expect(mesh).toBeTruthy()
    // The volume is defined relative to the camera inside the shader, so the
    // object's own bounds describe nothing true — culling against them would
    // cull the entire field the moment you looked away from the origin.
    expect(mesh.frustumCulled).toBe(false)
    expect(mesh.matrixAutoUpdate).toBe(false)
    expect(mesh.castShadow).toBe(false)
    const geo = mesh.geometry as THREE.InstancedBufferGeometry
    expect(geo.isInstancedBufferGeometry).toBe(true)
    expect(geo.getAttribute('aSeed').count).toBe(dustAlloc())
    expect(geo.getAttribute('aRand').count).toBe(dustAlloc())
  })

  it('wires every node slot the sprite path reads', () => {
    const view = stubView()
    makeDust(view)
    const mat = meshOf(view).material as THREE.Material & Record<string, unknown>
    // `positionNode` is the sprite CENTRE and `scaleNode` its size — losing
    // either silently collapses the field to the origin or to zero area,
    // which looks like "the dust did not turn on" rather than like a bug.
    for (const slot of ['positionNode', 'scaleNode', 'colorNode', 'opacityNode']) {
      expect(mat[slot], slot).toBeTruthy()
    }
    expect(mat.transparent).toBe(true)
    expect(mat.depthWrite).toBe(false)
  })

  it('draws NO texture — the mote is procedural, and that is load-bearing', () => {
    // This is the black-squares fix, as an assertion. A canvas sprite here
    // drew squares: `CanvasTexture` inherits mipmaps, a mote is 1.6-8 px, and
    // at that size the sampler reaches a mip where box averaging has flattened
    // the radial gradient to one uniform value — 0 % alpha contrast at 2x2 and
    // below. A uniform alpha over a quad IS a square, and filled with the mote
    // tint it reads as a dark block floating in the air.
    //
    // Turning mipmaps off (what `render/puff.ts` must do, because it feeds
    // plain SpriteMaterials) only trades the square for shimmer at this size.
    // Evaluated per fragment there is no sampling grid to lose the shape to,
    // so it is exact at 1 px and at 200 px. If a texture ever reappears in
    // this graph, the squares come back with it.
    const view = stubView()
    makeDust(view)
    const mat = meshOf(view).material as unknown as Record<string, unknown>
    const seen = new Set<unknown>()
    let textures = 0
    const walk = (n: unknown, d: number): void => {
      if (!n || typeof n !== 'object' || seen.has(n) || d > 40) return
      seen.add(n)
      // The graph legitimately reaches the scene pass's own textures — the
      // soft fade samples scene depth — so "any texture" is the wrong test.
      // A SPRITE texture is what must not come back, and every one of them is
      // either a canvas or (as any freshly constructed `Texture`) mipmapped;
      // a render-target texture is neither.
      const t = n as { isTexture?: boolean; isCanvasTexture?: boolean; generateMipmaps?: boolean }
      if (t.isTexture && (t.isCanvasTexture === true || t.generateMipmaps === true)) textures++
      for (const v of Object.values(n as Record<string, unknown>)) walk(v, d + 1)
    }
    for (const slot of ['positionNode', 'scaleNode', 'colorNode', 'opacityNode']) walk(mat[slot], 0)
    expect(textures).toBe(0)
    expect(mat.map ?? null).toBe(null)
    expect(mat.alphaMap ?? null).toBe(null)
  })

  it('DISCARDS its empty fragments, or AO paints a square over every mote (ADR 0041)', () => {
    // The black-squares bug, and it was never about the sprite at all. On the
    // AO tiers `post.view.ts` gives the scene pass a second attachment
    // (`normal: normalView`) which is NOT alpha-blended, and this quad carries
    // no `normal` attribute — so every fragment, corners included and at alpha
    // 0.001, overwrote the normal buffer with garbage, while `depthWrite:
    // false` left the depth of the ground behind it. GTAO read the mismatch
    // and multiplied a dark block the exact size of the quad over the
    // composite: a black square with the mote glowing in the middle of it.
    //
    // `discard` writes nothing — not colour, not depth, not the normal.
    // Blending only ever said "adds nothing to the COLOUR".
    const view = stubView()
    makeDust(view)
    const mat = meshOf(view).material as THREE.Material
    expect(mat.transparent).toBe(true)
    expect(mat.depthWrite).toBe(false)
    expect(mat.alphaTest, 'ADR 0041 — zero here is the black-square bug').toBeGreaterThan(0)
    // And it has to stay small, or the mote loses the soft edge that makes it
    // read as dust rather than as a hard dot.
    expect(mat.alphaTest).toBeLessThan(0.1)
  })

  it('changes tier without rebuilding anything (ADR 0016)', () => {
    const view = stubView()
    const dust = makeDust(view)
    const mesh = meshOf(view)
    const geo = mesh.geometry
    const mat = mesh.material
    for (const name of QUALITY_NAMES) {
      dust.setTier(QUALITY[name])
      const want = dustCount(QUALITY[name].dust)
      expect((geo as THREE.InstancedBufferGeometry).instanceCount, name).toBe(want)
      expect(mesh.visible, name).toBe(want > 0)
      // A preset change is a menu click, and rebuilding a graph on one is
      // ADR 0011's headlight stall wearing a different hat. The instance
      // COUNT is a draw parameter — no buffer moves, no shader recompiles.
      expect(mesh.geometry, name).toBe(geo)
      expect(mesh.material, name).toBe(mat)
    }
    expect(view.scene.children.filter((c) => (c as THREE.Mesh).isMesh)).toHaveLength(1)
  })

  it('survives a session long enough for an unfolded accumulator to die', () => {
    // The boundedness invariant itself belongs to `foldAxis` and is pinned up
    // there; what this covers is that `update` keeps calling it and that the
    // field is still live afterwards. The failure it stands against: the wind
    // is sub-metre per second into a float32 uniform, so an unfolded
    // accumulator reaches a magnitude where float32 stops resolving the
    // increment, and the dust silently stops drifting hours in — the kind of
    // bug nobody reproduces on purpose.
    const view = stubView()
    const dust = makeDust(view)
    dust.setTier(QUALITY.high)
    const mesh = meshOf(view)
    const geo = mesh.geometry as THREE.InstancedBufferGeometry
    expect(() => {
      for (let i = 0; i < 60 * 60 * 8; i++) dust.update(view, 1) // eight hours
    }).not.toThrow()
    expect(geo.instanceCount).toBe(dustCount(QUALITY.high.dust))
    expect(mesh.visible).toBe(true)
  })

  it('skips its per-frame work entirely at a tier that draws none', () => {
    const view = stubView()
    const dust = makeDust(view)
    dust.setTier(QUALITY.off)
    const size = vi.fn((t: THREE.Vector2) => t.set(1920, 1080))
    ;(view as unknown as { renderer: unknown }).renderer = { getDrawingBufferSize: size }
    dust.update(view, 0.016)
    expect(size).not.toHaveBeenCalled()
  })
})
