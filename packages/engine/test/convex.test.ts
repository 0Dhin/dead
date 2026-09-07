import { describe, expect, it } from 'vitest'
import { Registry, SimWorld, bodyIdOf, box, convex, defineEntity, geomBoundRadius, geomHalfExtents, qIdent, type OpEnvelope } from '../src'

/**
 * THE CONVEX HULL (ADR 0120) — what a hull collider promises:
 *
 *  1. A body rests on the hull's own top, not on its bounding shape — the
 *     whole point: a squashed stone's sphere put its top half a metre high.
 *  2. A ray through the bound but outside the hull MISSES: the corners of the
 *     box a hexagonal prism sits in are air.
 *  3. A degenerate cloud does not crash the spawn; it collides as its bound.
 */

/** A hexagonal prism, radius 1, from y = −0.5 to 0.5: twelve points. */
const prism = (): Float32Array => {
  const pts: number[] = []
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2
    pts.push(Math.cos(a), -0.5, Math.sin(a), Math.cos(a), 0.5, Math.sin(a))
  }
  return new Float32Array(pts)
}

const boot = async (points: Float32Array) => {
  const registry = new Registry()
  registry.register('hull', defineEntity({ parts: { stone: { geometry: convex(points), fixed: true, friction: 0.8 } } }))
  registry.register('probe', defineEntity({ parts: { body: { geometry: box(0.2, 0.2, 0.2), sensor: true, extraMass: 1 } } }))
  registry.register('crate', defineEntity({ parts: { body: { geometry: box(0.2, 0.2, 0.2), friction: 0.8 } } }))
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'hull', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: 2, def: 'probe', pos: [0, 30, 0], rot: qIdent(), owner: 0 } },
  ]
  world.step(ops)
  return world
}

describe('the convex hull', () => {
  it('bounds itself from its points', () => {
    const g = convex(prism())
    expect(geomHalfExtents(g)).toEqual([1, 0.5, Math.sin(Math.PI / 3)].map((v) => expect.closeTo(v, 5)))
    expect(geomBoundRadius(g)).toBeCloseTo(1, 5)
  })

  it('is stood on at its own top, and missed where its bound is air', async () => {
    const world = await boot(prism())
    const probe = world.entities.get(2)!.ctx
    // Straight down through the middle: the prism's top face.
    const top = probe.raycast([0.2, 5, 0.1], [0, -1, 0], 20, { excludeSensors: true })
    expect(top).not.toBeNull()
    expect(top!.point[1]).toBeCloseTo(0.5, 3)
    // The bound box's corner (0.95, 0.75): inside a box, outside a hexagon.
    const corner = probe.raycast([0.95, 5, 0.75], [0, -1, 0], 20, { excludeSensors: true })
    expect(corner, 'a hull is not its box').toBeNull()
    // A crate dropped on it settles with its base on the top face.
    world.step([{ seq: 3, op: { t: 'spawn', id: 3, def: 'crate', pos: [0, 2, 0], rot: qIdent(), owner: 0 } }])
    for (let t = 0; t < 240; t++) world.step()
    const y = world.bodies.get(bodyIdOf(3, 0))!.rb.translation().y
    expect(Math.abs(y - 0.6), `crate centre at ${y.toFixed(3)}`).toBeLessThan(0.02)
  }, 30_000)

  it('spawns a degenerate cloud as its bound rather than refusing it', async () => {
    // Four coplanar points: no volume, so Rapier declines the hull.
    const flat = new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1])
    const world = await boot(flat)
    const g = convex(flat)
    expect(geomHalfExtents(g)[1]).toBe(1e-3)
    const probe = world.entities.get(2)!.ctx
    const hit = probe.raycast([0, 5, 0], [0, -1, 0], 20, { excludeSensors: true })
    expect(hit, 'the flat box is still there to hit').not.toBeNull()
  }, 30_000)
})
