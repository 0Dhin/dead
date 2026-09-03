import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import tree, { TREE_SHAPES } from '../../content/scenery/tree/view'
import rock from '../../content/scenery/rock/view'

/**
 * THE GROWN SCENERY (ADR 0094) — what a skin built from a seed promises:
 * it builds for every kind, it is the same tree for the same seed, it is
 * bounded in triangles, and its drawn height matches the collider's unit.
 */

type Scene = { scene: THREE.Group }
const makeTree = (p: Record<string, unknown>): Scene => tree.model.make(p) as Scene
const tris = (m: THREE.Object3D): number => {
  let n = 0
  m.traverse((o) => {
    const mesh = o as THREE.Mesh
    if (mesh.isMesh) n += mesh.geometry.getAttribute('position').count / 3
  })
  return n
}

describe('the grown tree', () => {
  it('builds every kind within a triangle budget, leaves where leaves belong', () => {
    for (const kind of ['round', 'pine', 'bush', 'dead'] as const) {
      const g = makeTree({ kind, size: 1, tint: 0.5, seed: 3 })
      const n = tris(g.scene)
      expect(n, `${kind} has geometry`).toBeGreaterThan(300)
      expect(n, `${kind} stays under budget`).toBeLessThan(14000)
      expect(g.scene.children.length).toBe(kind === 'dead' ? 1 : 2)
      const box = new THREE.Box3().setFromObject(g.scene)
      // A unit tree stands about its shape's height, scaled by `size`.
      expect(box.max.y).toBeGreaterThan(TREE_SHAPES[kind].height * 0.6)
      expect(box.max.y).toBeLessThan(TREE_SHAPES[kind].height * 1.25)
    }
  })

  it('is the same tree for the same seed, and a different one for the next', () => {
    const a = makeTree({ kind: 'round', size: 1, tint: 0.5, seed: 7 })
    const b = makeTree({ kind: 'round', size: 1, tint: 0.5, seed: 7 })
    const c = makeTree({ kind: 'round', size: 1, tint: 0.5, seed: 8 })
    const pos = (g: Scene) => (g.scene.children[0] as THREE.Mesh).geometry.getAttribute('position')
    expect(pos(a).array).toEqual(pos(b).array)
    expect(pos(a).count).not.toBe(pos(c).count)
  })

  it('scales with size and carries the fade the cel material reads', () => {
    const small = makeTree({ kind: 'round', size: 0.5, tint: 0.5, seed: 3 })
    const big = makeTree({ kind: 'round', size: 1.5, tint: 0.5, seed: 3 })
    const h = (g: Scene) => new THREE.Box3().setFromObject(g.scene).max.y
    expect(h(big) / h(small)).toBeCloseTo(3, 1)
    for (const o of big.scene.children) expect((o as THREE.Mesh).geometry.getAttribute('aFade')).toBeDefined()
  })
})

describe('the cragged rock', () => {
  it('builds, is seeded, and sits about its size', () => {
    const r = rock.model.make({ size: 1, tint: 0.5, seed: 5 }) as Scene
    expect(tris(r.scene)).toBeGreaterThan(60)
    expect(tris(r.scene)).toBeLessThan(1200)
    const box = new THREE.Box3().setFromObject(r.scene)
    expect(box.max.y).toBeGreaterThan(0.6)
    expect(box.max.y).toBeLessThan(2.2)
    const again = rock.model.make({ size: 1, tint: 0.5, seed: 5 }) as Scene
    const pos = (g: Scene) => (g.scene.children[0] as THREE.Mesh).geometry.getAttribute('position').array
    expect(pos(again)).toEqual(pos(r))
  })
})
