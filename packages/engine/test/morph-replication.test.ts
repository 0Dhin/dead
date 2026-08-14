import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { DEFAULT_MORPH, MORPH_RANGE, Registry, SimWorld, morphOf, neutralInput, qIdent, type OpEnvelope } from '../src'

/**
 * The morph is authoritative SIM state (ADR 0007): it sizes the capsule, the
 * mass and the doll, so a replica that disagrees about it disagrees about
 * physics. It therefore has to ride the spawn op — which every replica applies
 * in order, and every late joiner receives — and survive a snapshot resync.
 *
 * These are the replication properties, asserted through the real ops rather
 * than by calling the deriver: the ways this breaks are all at the boundary
 * (a param dropped by the codec, a clamp applied on one side only, an entity
 * rebuilt from a snapshot without it), not in the arithmetic.
 */

const mk = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 9, localClient: 1 })
  world.setInput(1, neutralInput())
  return world
}

const spawn = (id: number, params?: Record<string, unknown>): OpEnvelope => ({
  seq: id,
  op: { t: 'spawn', id, def: 'player', pos: [id * 3, 0.9, 0], rot: qIdent(), owner: 1, params },
})

describe('morph replication', () => {
  it('an unsized entity shares the identity morph — no allocation, no drift', async () => {
    const w = await mk()
    w.step([spawn(2)])
    // Reference equality, not deep equality: the common case must not build a
    // fresh object per entity, and identity short-circuits downstream compare
    // against this very reference.
    expect(w.entities.get(2)!.morph).toBe(DEFAULT_MORPH)
  })

  it('carries a morph from the spawn op onto the entity', async () => {
    const w = await mk()
    w.step([spawn(2, { morph: { height: 1.4, arm: { len: 1.2 } } })])
    const m = w.entities.get(2)!.morph
    expect(m.height).toBe(1.4)
    expect(m.arm.len).toBe(1.2)
    expect(m.arm.wid).toBe(1) // completed
    expect(m.leg).toEqual({ len: 1, wid: 1 })
  })

  it('clamps at the boundary, so a hand-written op cannot spawn a degenerate body', async () => {
    // The spawn op is JSON off the network. This is the one place an untrusted
    // number becomes a collider, and a 0-height capsule has no collider at all.
    const w = await mk()
    w.step([spawn(2, { morph: { height: 99, girth: 0 } })])
    const m = w.entities.get(2)!.morph
    expect(m.height).toBe(MORPH_RANGE.max)
    expect(m.girth).toBe(MORPH_RANGE.min)
  })

  it('survives a JSON round-trip — the op lane is JSON, and the morph is nested', async () => {
    // Nested objects are exactly what a flat scalar codec would silently drop.
    const env = spawn(2, { morph: { height: 1.6, torso: { wid: 1.3 } } })
    const wire = JSON.parse(JSON.stringify(env)) as OpEnvelope
    const w = await mk()
    w.step([wire])
    const m = w.entities.get(2)!.morph
    expect(m.height).toBe(1.6)
    expect(m.torso.wid).toBe(1.3)
  })

  it('survives a snapshot resync, morph and all', async () => {
    // A late joiner rebuilds entities from exportState, not from the ops it
    // never saw. If params did not ride the snapshot the body would come back
    // canonical — right pose, wrong size, silently.
    const a = await mk()
    a.step([spawn(2, { morph: { height: 1.7, leg: { len: 1.25 } } })])
    for (let t = 0; t < 5; t++) a.step()
    const b = await mk()
    b.importState(a.exportState())
    const m = b.entities.get(2)!.morph
    expect(m.height).toBe(1.7)
    expect(m.leg.len).toBe(1.25)
  })

  it('morphOf reads what the entity resolved — one definition of the boundary', () => {
    // The def factories (parts/joints) read params directly; the entity
    // resolves its own copy. Both must agree or the drawn body and the
    // physical one are different sizes.
    const params = { morph: { height: 1.3, foot: { len: 1.1 } } }
    const m = morphOf(params)
    expect(m.height).toBe(1.3)
    expect(m.foot.len).toBe(1.1)
    expect(morphOf({})).toBe(DEFAULT_MORPH)
  })
})
