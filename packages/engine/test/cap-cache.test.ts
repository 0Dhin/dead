import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, qIdent, type OpEnvelope } from '@schizo/engine'

/**
 * The capability cache (BodyRec.caps) and the per-def id index — both exist
 * because a horde's queries were re-building what never changes: a fresh
 * ~25-closure BodyCap per proximity-query RESULT per tick, and a full entity
 * scan per ctx.entityIds call. Both caches are invisible when they work, so
 * what needs pinning is the CONTRACT they must not bend:
 *
 * - a cap is a live VIEW (reads track the body, never a snapshot),
 * - identity is per (body, via) — the pair authority-taking keys on,
 * - entityIds reflects every spawn/despawn and hands out arrays the caller
 *   may mutate freely.
 */

const A = 2
const B = 3

const boot = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: A, def: 'crate', pos: [0, 2, 0], rot: qIdent(), owner: 0 } },
    { seq: 3, op: { t: 'spawn', id: B, def: 'crate', pos: [3, 2, 0], rot: qIdent(), owner: 0 } },
  ]
  world.step(ops)
  return world
}

const partOf = (world: SimWorld, id: number): string =>
  world.entities.get(id)!.partIds.keys().next().value!

describe('the capability cache', () => {
  it('one cap per (body, via): repeated asks return the same object, across ticks', async () => {
    const world = await boot()
    const ctxA = world.entities.get(A)!.ctx
    const ref = { entityId: B, part: partOf(world, B) }
    const first = ctxA.body(ref)
    expect(first).not.toBeNull()
    expect(ctxA.body(ref), 'same ask, same object').toBe(first)
    world.step()
    world.step()
    expect(ctxA.body(ref), 'ticks do not invalidate the pair').toBe(first)
  })

  it('distinct viewers get distinct caps — authority-taking keys on via', async () => {
    const world = await boot()
    const ref = { entityId: B, part: partOf(world, B) }
    const viaA = world.entities.get(A)!.ctx.body(ref)
    const viaB = world.entities.get(B)!.ctx.body(ref)
    expect(viaA).not.toBeNull()
    expect(viaB).not.toBeNull()
    expect(viaA, 'the cache must never hand A a cap that takes as B').not.toBe(viaB)
  })

  it('a cached cap is a live view, not a snapshot', async () => {
    const world = await boot()
    const ctxA = world.entities.get(A)!.ctx
    const cap = ctxA.body({ entityId: B, part: partOf(world, B) })!
    const before = cap.position()[1]
    for (let t = 0; t < 10; t++) world.step() // B is mid-drop
    expect(ctxA.body({ entityId: B, part: partOf(world, B) })).toBe(cap)
    expect(cap.position()[1], 'reads track the falling body').toBeLessThan(before)
  })

  it('proximity results and ctx.body share the cache for the same viewer', async () => {
    const world = await boot()
    for (let t = 0; t < 240; t++) world.step() // let both crates settle
    const entA = world.entities.get(A)!
    const capDirect = entA.ctx.body({ entityId: B, part: partOf(world, B) })!
    const hit = world
      .nearby(capDirect.position(), 1.0, undefined, entA)
      .find((n) => n.ref.entityId === B)
    expect(hit, 'the query sees the crate').toBeDefined()
    expect(hit!.ref.part, 'query results carry the rec part name').toBe(partOf(world, B))
    expect(hit!.body, 'same viewer, same cap object').toBe(capDirect)
  })

  it('a respawn under a reused id gets a cap wrapping the NEW body', async () => {
    const world = await boot()
    const ctxA = world.entities.get(A)!.ctx
    const ref = { entityId: B, part: partOf(world, B) }
    const old = ctxA.body(ref)!
    world.step([{ seq: 4, op: { t: 'despawn', id: B } }])
    expect(ctxA.body(ref), 'no entity, no cap').toBeNull()
    world.step([{ seq: 5, op: { t: 'spawn', id: B, def: 'crate', pos: [0, 9, 0], rot: qIdent(), owner: 0 } }])
    const fresh = ctxA.body({ entityId: B, part: partOf(world, B) })!
    expect(fresh, 'the dead rec took its cache with it').not.toBe(old)
    expect(fresh.position()[1], 'and the cap reads the respawned body').toBeGreaterThan(5)
  })
})

describe('the per-def id index behind ctx.entityIds', () => {
  it('hands out THE cached array, readonly — not a copy per call', async () => {
    // The contract changed with the horde: a fresh slice per call was pure GC
    // churn at one-call-per-think scale, so callers now get the cache itself
    // behind a compile-time `readonly` (mutating it is a type error, which is
    // what replaced the old "a push must not poison the cache" runtime test).
    // Stability across the entity-set edge comes from the cache being
    // REPLACED, never mutated: a held reference is a stale snapshot.
    const world = await boot()
    const ctxA = world.entities.get(A)!.ctx
    const first = ctxA.entityIds('crate')
    expect(first).toEqual([A, B])
    expect(ctxA.entityIds('crate'), 'same tick, same array — no allocation').toBe(first)
    world.step([{ seq: 90, op: { t: 'spawn', id: 8, def: 'crate', pos: [8, 2, 0], rot: qIdent(), owner: 0 } }])
    expect(ctxA.entityIds('crate'), 'a set change replaces the cache').not.toBe(first)
    expect(first, 'the held reference is an untouched stale snapshot').toEqual([A, B])
  })

  it('reflects spawns and despawns, in insertion order', async () => {
    const world = await boot()
    const ctxA = world.entities.get(A)!.ctx
    expect(ctxA.entityIds('crate')).toEqual([A, B])
    world.step([{ seq: 4, op: { t: 'spawn', id: 7, def: 'crate', pos: [6, 2, 0], rot: qIdent(), owner: 0 } }])
    expect(ctxA.entityIds('crate')).toEqual([A, B, 7])
    world.step([{ seq: 5, op: { t: 'despawn', id: B } }])
    expect(ctxA.entityIds('crate')).toEqual([A, 7])
    expect(ctxA.entityIds(), 'the def-less form spans every entity').toContain(1)
  })
})
