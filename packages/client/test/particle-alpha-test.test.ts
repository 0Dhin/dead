// ADR 0041 — every transparent billboard must DISCARD its empty fragments.
//
// The bug this stands against was reported as "black squares floating around"
// on every particle system at once, and it is not drawn by the particles. On
// the AO tiers `post.view.ts` gives the scene pass a second attachment
// (`normal: normalView`). That attachment is NOT alpha-blended, and a sprite's
// geometry is `position` + `uv` with no `normal` — so every fragment of a
// billboard, corners included and at any alpha, overwrote the normal buffer
// with garbage. `depthWrite: false` meanwhile left the DEPTH of the surface
// behind it. GTAO read that mismatch and multiplied a dark block the exact
// size of the quad over the composite.
//
// `alphaTest` is the fix because `discard` writes nothing at all — no colour,
// no depth, no normal. Alpha blending only ever claimed "adds nothing to the
// COLOUR", which was never the same claim.
//
// This is worth a test rather than a comment because the defect is invisible
// three ways: it does not exist below MEDIUM (where `ao` is off and no MRT is
// set), it survives every fix aimed at the sprite texture, and it is not in
// the sprite's own colours. It also already happened once before, to the stock
// GridHelper, and was not recognised the second time.
import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { ShotFX } from '../src/render/fx'
import { EmitterSync } from '../src/render/emitters'
import { BulletHoles } from '../src/render/impacts'
import type { ParticleEmitter, Views } from '../src/def'
import type { VehicleFxState } from '../src/render/vehicleFx'

/** Every material that ends up on a THREE.Sprite in a scene. */
const spriteMaterials = (scene: THREE.Scene): THREE.Material[] => {
  const out: THREE.Material[] = []
  scene.traverse((o) => {
    if ((o as THREE.Sprite).isSprite) {
      const m = (o as THREE.Sprite).material as THREE.Material
      if (!out.includes(m)) out.push(m)
    }
  })
  return out
}

describe('ShotFX impact bursts', () => {
  it('discard their empty fragments, so AO cannot read the quad corners', () => {
    const scene = new THREE.Scene()
    const fx = new ShotFX(scene)
    fx.impact([0, 1, 0], [0, 1, 0], 'dust')
    const mats = spriteMaterials(scene)
    expect(mats.length).toBeGreaterThan(0)
    for (const m of mats) {
      expect(m.transparent, 'a burst sprite is transparent').toBe(true)
      // The assertion that matters. Zero here is the black-square bug.
      expect(m.alphaTest, 'ADR 0041: a billboard must discard, not just blend').toBeGreaterThan(0)
    }
  })
})

describe('EmitterSync sprites', () => {
  // Two material paths — plain `SpriteMaterial` and the depth-soft
  // `SpriteNodeMaterial`. Both are billboards, so both need the cutoff; the
  // soft one is the easier of the two to forget, because its own depth fade
  // already makes it LOOK like it handles edges.
  const emitterDef = (soft: boolean): ParticleEmitter => ({
    rate: 20,
    life: 1,
    size: [0.1, 0.5],
    color: 0x888888,
    soft,
    drive: () => 1,
  })

  for (const soft of [false, true]) {
    it(`discard their empty fragments (${soft ? 'depth-soft' : 'plain'} path)`, () => {
      vi.stubGlobal('document', {
        createElement: () => ({
          width: 0,
          height: 0,
          getContext: () => ({
            createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
            putImageData: () => {},
          }),
        }),
      })
      const scene = new THREE.Scene()
      const views = { rig: { emitters: { smoke: emitterDef(soft) } } } as unknown as Views
      const sync = new EmitterSync(scene, views, new THREE.PerspectiveCamera())
      // One entity carrying the emitter def is enough to make it bind its pool.
      const world = {
        entities: new Map([[1, { id: 1, defName: 'rig', partIds: new Map([['hull', 9]]), possessedBy: null, animFlags: 0, animState: 0 }]]),
        bodies: new Map([[9, { currPos: [0, 0, 0], currRot: [0, 0, 0, 1] }]]),
        // Nothing here is worn — the reverse gear index the emitter asks for
        // its wearer's anim lanes (ADR 0077).
        wornOn: () => null,
      } as unknown as Parameters<EmitterSync['frame']>[0]
      sync.frame(world, 0.016, new Map() as unknown as VehicleFxState)
      const mats = spriteMaterials(scene)
      expect(mats.length, 'the emitter should have built its sprite pool').toBeGreaterThan(0)
      for (const m of mats) {
        expect(m.alphaTest, 'ADR 0041: a billboard must discard, not just blend').toBeGreaterThan(0)
      }
      vi.unstubAllGlobals()
    })
  }
})

/**
 * Bullet holes are the third billboard family, and they are drawn a different
 * way — one InstancedMesh of quads rather than sprites — which is exactly how
 * they were missed. Same geometry (`position` + `uv`, no normal), same MRT,
 * same black square.
 *
 * The second assertion is the other half of the same economy. The ring is
 * always drawn WHOLE (192 instances, `frustumCulled = false`, no compaction),
 * so a hole whose alpha reached zero forty-five seconds ago still rasterizes
 * its quad and samples the radial for every fragment unless its matrix is
 * collapsed. `discard` makes the fragment free; a zero scale means there was
 * never a fragment to discard.
 */
describe('BulletHoles', () => {
  const mesh = (scene: THREE.Scene): THREE.InstancedMesh =>
    scene.children.find((c) => (c as THREE.InstancedMesh).isInstancedMesh) as THREE.InstancedMesh

  const scaleOf = (m: THREE.InstancedMesh, i: number): number => {
    const e = m.instanceMatrix.array as Float32Array
    return Math.hypot(e[i * 16], e[i * 16 + 1], e[i * 16 + 2])
  }

  it('discard their empty fragments, so AO cannot read the quad corners', () => {
    const scene = new THREE.Scene()
    const holes = new BulletHoles(scene)
    holes.add([0, 1, 0], [0, 0, 1], 'concrete')
    const m = mesh(scene).material as THREE.Material
    expect(m.transparent, 'a hole is transparent').toBe(true)
    expect(m.alphaTest, 'ADR 0041: a decal quad must discard, not just blend').toBeGreaterThan(0)
  })

  it('collapse an expired hole rather than drawing it at alpha zero', () => {
    const scene = new THREE.Scene()
    const holes = new BulletHoles(scene)
    holes.add([0, 1, 0], [0, 0, 1], 'concrete')
    holes.frame(1)
    const m = mesh(scene)
    expect(scaleOf(m, 0), 'a fresh hole is drawn at its laid size').toBeGreaterThan(0)
    // Far past any life this file could reasonably choose (it is 45 s today).
    holes.frame(1e4)
    expect((m.geometry.getAttribute('aAlpha').array as Float32Array)[0], 'faded out').toBe(0)
    expect(scaleOf(m, 0), 'and GONE from the vertex stage, not merely invisible').toBe(0)
  })
})
