import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import tree from '../../content/scenery/tree/view'
import { TREE_UNIT, treeRootY, type TreeKind } from '../../content/scenery/tree/entity'
import rock from '../../content/scenery/rock/view'
import rockDef, { rockRoot, rockSize } from '../../content/scenery/rock/entity'

/**
 * THE GROWN SCENERY (ADR 0094) — what a skin built from a seed promises:
 * it builds for every kind, it is the same tree for the same seed, it is
 * bounded in triangles, its drawn height matches the collider's unit, and
 * IT STANDS ON THE GROUND.
 *
 * That last one is a regression: a skin is bound to the def's ROOT PART, and
 * a trunk collider's body sits half a trunk up, so a tree authored from its
 * own base floated 2.6 m in the air. The check is the one a player makes —
 * where does the drawn base land relative to the entity's origin — and it is
 * why the unit shapes live in `entity.ts` with the view importing them.
 */

const KINDS: TreeKind[] = ['round', 'pine', 'bush', 'dead']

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
    for (const kind of KINDS) {
      const g = makeTree({ kind, size: 1, tint: 0.5, seed: 3 })
      const n = tris(g.scene)
      expect(n, `${kind} has geometry`).toBeGreaterThan(300)
      expect(n, `${kind} stays under budget`).toBeLessThan(14000)
      expect(g.scene.children.length).toBe(kind === 'dead' ? 1 : 2)
      const box = new THREE.Box3().setFromObject(g.scene)
      // A unit tree stands about its shape's height, scaled by `size`.
      const top = box.max.y + treeRootY(kind, 1)
      expect(top).toBeGreaterThan(TREE_UNIT[kind].height * 0.6)
      expect(top).toBeLessThan(TREE_UNIT[kind].height * 1.25)
    }
  })

  it('stands on the ground: the drawn base lands at the entity origin', () => {
    for (const kind of KINDS) {
      for (const size of [0.5, 1, 1.6]) {
        const g = makeTree({ kind, size, tint: 0.5, seed: 5 })
        const box = new THREE.Box3().setFromObject(g.scene)
        // `make` authors in the ROOT PART's frame; the part's own y puts it
        // back in the entity's. A tenth of a metre of bedding either way is
        // a tree in soil; a metre is a tree in the air.
        const base = box.min.y + treeRootY(kind, size)
        expect(Math.abs(base), `${kind} at ${size} plants its base`).toBeLessThan(0.1)
      }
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
  const P = { size: 1, tint: 0.5, seed: 5 }
  it('builds, is seeded, and sits about its size', () => {
    const r = rock.model.make(P) as Scene
    expect(tris(r.scene)).toBeGreaterThan(60)
    expect(tris(r.scene)).toBeLessThan(1400)
    const box = new THREE.Box3().setFromObject(r.scene)
    const root = rockRoot(P)
    expect(box.min.y + root[1], 'the stone sits on the ground').toBeCloseTo(0, 2)
    expect(box.max.y + root[1]).toBeGreaterThan(0.5)
    expect(box.max.y + root[1]).toBeLessThan(2.6)
    const again = rock.model.make(P) as Scene
    const pos = (g: Scene) => (g.scene.children[0] as THREE.Mesh).geometry.getAttribute('position').array
    expect(pos(again)).toEqual(pos(rock.model.make(P) as Scene))
    expect(pos(again)).toEqual(pos(r))
  })

  it('is stood on where it is seen: every drawn vertex is a point of a hull the sim builds (ADR 0120)', () => {
    for (const params of [P, { size: 2.1, tint: 0.1, seed: 9 }, { size: 0.6, tint: 0.9, seed: 3 }]) {
      const size = rockSize(params)
      const parts = Object.values(typeof rockDef.parts === 'function' ? rockDef.parts(params) : rockDef.parts)
      expect(parts.length).toBeGreaterThan(0)
      // The hull's points, in the entity frame.
      const hull: number[][] = []
      for (const part of parts) {
        expect(part.geometry.kind).toBe('convex')
        if (part.geometry.kind !== 'convex') continue
        const pos = part.pos ?? [0, 0, 0]
        const pts = part.geometry.points
        for (let i = 0; i < pts.length; i += 3) hull.push([pts[i]! + pos[0], pts[i + 1]! + pos[1], pts[i + 2]! + pos[2]])
      }
      // The drawn vertices, in the entity frame: the mesh rides the root part
      // and is authored to cancel it, so a vertex is its position × size.
      const mesh = (rock.model.make(params) as Scene).scene.children[0] as THREE.Mesh
      const arr = mesh.geometry.getAttribute('position').array
      let worst = 0
      for (let i = 0; i < arr.length; i += 3) {
        const x = arr[i]! * size, y = arr[i + 1]! * size, z = arr[i + 2]! * size
        let best = Infinity
        for (const h of hull) {
          const d = Math.hypot(h[0]! - x, h[1]! - y, h[2]! - z)
          if (d < best) best = d
        }
        if (best > worst) worst = best
      }
      expect(worst, `size ${size}: a drawn vertex ${worst.toExponential(2)} m from the nearest hull point`).toBeLessThan(1e-4)
    }
  })
})
