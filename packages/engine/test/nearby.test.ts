import { describe, expect, it } from 'vitest'
import { Registry, SimWorld, qIdent, type OpEnvelope } from '../src'
import { registerAll } from './fixtures'

/**
 * The proximity sense (ADR 0008): set semantics, sorted, self-excluded.
 * The sort IS the contract's determinism clause — Rapier's callback order is
 * an implementation detail, so the assertion here is on ORDER, not just
 * membership.
 */

const mk = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    // A line of crates: two inside a 3 m sphere of the first, one far outside.
    { seq: 2, op: { t: 'spawn', id: 10, def: 'crate', pos: [0, 0.5, 0], rot: qIdent(), owner: 0 } },
    { seq: 3, op: { t: 'spawn', id: 11, def: 'crate', pos: [1.5, 0.5, 0], rot: qIdent(), owner: 0 } },
    { seq: 4, op: { t: 'spawn', id: 12, def: 'crate', pos: [0, 0.5, 2], rot: qIdent(), owner: 0 } },
    { seq: 5, op: { t: 'spawn', id: 13, def: 'crate', pos: [30, 0.5, 0], rot: qIdent(), owner: 0 } },
  ]
  world.step(ops)
  for (let t = 0; t < 30; t++) world.step()
  return world
}

describe('ctx.nearby', () => {
  it('returns the intersecting set, sorted by body id, without itself', async () => {
    const world = await mk()
    const me = world.entities.get(10)!
    const got = me.ctx.nearby(me.ctx.part('body').position(), 3)
    const ids = got.map((n) => n.ref.entityId)
    // The ground slab intersects too (a 512 m box under everything) — the
    // capability does not editorialize; callers filter. What matters: both
    // near crates present, the far one and MYSELF absent, order ascending.
    expect(ids).toContain(11)
    expect(ids).toContain(12)
    expect(ids).not.toContain(13)
    expect(ids).not.toContain(10)
    expect([...ids].sort((a, b) => a - b)).toEqual(ids)
    // Caps are live: a near crate reports its real mass and dynamics.
    const crate = got.find((n) => n.ref.entityId === 11)!
    expect(crate.body.isDynamic()).toBe(true)
    expect(crate.body.mass()).toBeGreaterThan(1)
  })

  it('radius is a real gate', async () => {
    const world = await mk()
    const me = world.entities.get(10)!
    const tight = me.ctx.nearby(me.ctx.part('body').position(), 0.2)
    expect(tight.map((n) => n.ref.entityId)).not.toContain(12) // 2 m away
  })
})
