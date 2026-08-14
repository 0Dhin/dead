import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, box, defineEntity, qIdent } from '../src/index'

/**
 * Group-ghosted bodies (schizo ADR 0026 R2): a part with `collidesWith: 0` interacts
 * with NOTHING — no contacts, and no raycast hits either. Rays are
 * interactions (Rapier's own ray-vs-group rule); the engine's predicate-based
 * raycast has to enforce that itself, and this is the spec for it. Without
 * the skip, the standing doll's ghosted parts would eat the shots and probes
 * meant for the pawn capsule behind them.
 */

const makeRegistry = (): Registry => {
  const registry = new Registry()
  registry.register('floor', defineEntity({
    parts: { body: { geometry: box(20, 0.2, 20), pos: [0, -0.1, 0], fixed: true } },
  }))
  // A ghosted slab floating in front of a solid one, both across the x-ray.
  registry.register('slabs', defineEntity({
    parts: {
      ghost: { geometry: box(0.4, 2, 2), pos: [0, 1, 0], collidesWith: 0, gravityScale: 0 },
      solid: { geometry: box(0.4, 2, 2), pos: [2, 1, 0], gravityScale: 0 },
    },
  }))
  registry.register('probe', defineEntity({
    parts: { body: { geometry: box(0.2, 0.2, 0.2), pos: [0, 0.1, 0], density: 1 } },
  }))
  return registry
}

const boot = async () => {
  const world = await SimWorld.create({ registry: makeRegistry(), seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('floor', [0, 0, 0], qIdent(), 0)
  const slabs = seq.spawn('slabs', [0, 0, 0], qIdent(), 0)
  const probe = seq.spawn('probe', [-4, 0, 0], qIdent(), 0)
  world.step(seq.drain())
  return { world, slabs, probe }
}

describe('collision groups — ghosted bodies', () => {
  it('a collidesWith:0 part is invisible to rays; the solid part behind it is hit', async () => {
    const { world, slabs, probe } = await boot()
    // Ray from the probe through BOTH slabs: the ghost (x=0) must be skipped,
    // the solid (x=2) hit — excluding the caster, like every script raycast.
    const hit = world.raycast([-4, 1, 0], [1, 0, 0], 10, probe)
    expect(hit).not.toBeNull()
    expect(hit!.ref.entityId).toBe(slabs)
    expect(hit!.ref.part).toBe('solid')
    expect(hit!.distance).toBeGreaterThan(5) // past the ghost at ~3.8, onto the solid at ~5.8
  })

  it('runtime setCollisionGroups flips ray visibility both ways', async () => {
    const { world, slabs, probe } = await boot()
    const ent = world.entities.get(slabs)!
    const cap = ent.ctx!.part('ghost')
    // Un-ghost: the formerly-ghosted slab now takes the ray first.
    cap.setCollisionGroups(0xffff, 0xffff)
    let hit = world.raycast([-4, 1, 0], [1, 0, 0], 10, probe)
    expect(hit!.ref.part).toBe('ghost')
    // Re-ghost: rays pass through again.
    cap.setCollisionGroups(0xffff, 0)
    hit = world.raycast([-4, 1, 0], [1, 0, 0], 10, probe)
    expect(hit!.ref.part).toBe('solid')
  })

  it('ghosted parts generate no contacts: the ghost slab ignores a body dropped onto it', async () => {
    const { world, slabs } = await boot()
    const ent = world.entities.get(slabs)!
    // Drop the ghost slab: gravityScale 0 held it; give it gravity via velocity.
    const ghost = ent.ctx!.part('ghost')
    ghost.setVelocity([0, -5, 0])
    for (let i = 0; i < 60; i++) world.step([])
    // It fell straight through the floor — no contact ever formed.
    expect(ghost.position()[1]).toBeLessThan(-2)
    // The sibling solid slab still rests ON the floor (gravityScale 0, untouched).
    expect(ent.ctx!.part('solid').position()[1]).toBeCloseTo(1, 1)
  })
})
