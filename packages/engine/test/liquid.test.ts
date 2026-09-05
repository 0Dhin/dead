import { describe, expect, it } from 'vitest'
import { Registry, SimWorld, box, cylinder, defineEntity, qIdent, type OpEnvelope } from '../src'
import { FLOW_MAX_WADE } from '../src/sim/flow'
import { LIQUID_BUOYANCY } from '../src/sim/world'

/**
 * THE WATER (ADR 0105) — what a liquid volume promises, from the engine's
 * side of the seam.
 *
 *  1. `waterAt` answers the volume's TOP inside its footprint (a cylinder's
 *     disc, a box's rectangle) and `-Infinity` outside it.
 *  2. The step FLOATS a dynamic body: dropped in, it comes to rest bobbing
 *     near the surface, with most of its bound sphere under; a body that
 *     integrates its own gravity is left alone.
 *  3. The flow raster blocks a cell only where the water is deeper than
 *     `FLOW_MAX_WADE` — a shallow pool is walked through, a deep one round.
 *  4. Rays: a probe with `excludeSensors` passes through to the bed; a shot
 *     that asks for `liquids` stops at the surface and reads `water`.
 *  5. The flag survives a snapshot round trip — a late joiner's world floats
 *     the same crate.
 */

/** A 60 m slab at y ∈ [−1, 0] and two pools cut INTO it: a cylinder whose
 *  top is `top` m over the slab, and a box. The slab is what a crate rests
 *  on outside them; inside, a crate sinks to the slab and the water above
 *  it decides whether it floats. */
const slabDef = defineEntity({ parts: { slab: { geometry: box(60, 1, 60), pos: [0, -0.5, 0], fixed: true, friction: 0.8 } } })
const poolDef = (top: number) =>
  defineEntity({
    parts: {
      water: { geometry: cylinder(top + 4, 6), pos: [0, top - (top + 4) / 2, 0], fixed: true, liquid: true, surface: 'water' },
    },
  })
const tankDef = defineEntity({
  parts: { water: { geometry: box(8, 6, 8), pos: [20, 0, 20], fixed: true, liquid: true, surface: 'water' } },
})
const crateDef = defineEntity({ parts: { body: { geometry: box(0.5, 0.5, 0.5), density: 1 } } })
/** A body that owns its vertical motion, the way the pawn does. */
const walkerDef = defineEntity({ parts: { body: { geometry: box(0.5, 0.5, 0.5), density: 1, gravityScale: 0 } } })
const probeDef = defineEntity({ parts: { body: { geometry: box(0.2, 0.2, 0.2), sensor: true, extraMass: 1 } } })

const registry = (): Registry => {
  const r = new Registry()
  r.register('slab', slabDef)
  r.register('pool', poolDef(1.5))
  r.register('puddle', poolDef(0.8))
  r.register('tank', tankDef)
  r.register('crate', crateDef)
  r.register('walker', walkerDef)
  r.register('probe', probeDef)
  return r
}

const spawn = (seq: number, id: number, def: string, pos: [number, number, number]): OpEnvelope => ({
  seq,
  op: { t: 'spawn', id, def, pos, rot: qIdent(), owner: 0 },
})

const boot = async (pool: 'pool' | 'puddle' = 'pool') => {
  const world = await SimWorld.create({ registry: registry(), seed: 3, localClient: 1 })
  world.step([spawn(1, 1, 'slab', [0, 0, 0]), spawn(2, 2, pool, [0, 0, 0]), spawn(3, 3, 'tank', [0, 3, 0]), spawn(4, 4, 'probe', [0, 30, 0])])
  return world
}

const bodyY = (world: SimWorld, entityId: number): number => {
  const ent = world.entities.get(entityId)!
  return world.bodies.get(ent.partIds.get('body')!)!.rb.translation().y
}
const bodyVy = (world: SimWorld, entityId: number): number => {
  const ent = world.entities.get(entityId)!
  return world.bodies.get(ent.partIds.get('body')!)!.rb.linvel().y
}

describe('a liquid volume', () => {
  it('answers its top inside its footprint and -Infinity outside', async () => {
    const world = await boot()
    const ctx = world.entities.get(4)!.ctx
    expect(ctx.waterAt(0, 0)).toBe(1.5)
    expect(ctx.waterAt(4, 4)).toBe(1.5) // inside the 6 m disc
    expect(ctx.waterAt(5, 5)).toBe(-Infinity) // the disc's corner — a cylinder, not a box
    expect(ctx.waterAt(15, 0)).toBe(-Infinity)
    // The box tank: spawned at y = 3 with a 6 m tall part → top at 6.
    expect(ctx.waterAt(20, 20)).toBe(6)
    expect(ctx.waterAt(23.9, 16.1)).toBe(6)
    expect(ctx.waterAt(24.1, 20)).toBe(-Infinity)
    // Dry ground with no volumes at all.
    expect(world.groundAt(0, 0)).toBe(0)
  })

  it('floats a crate dropped in, and leaves a self-gravity body alone', async () => {
    const world = await boot()
    world.step([spawn(5, 5, 'crate', [0, 4, 0]), spawn(6, 6, 'crate', [12, 4, 0]), spawn(7, 7, 'walker', [2, 1.2, 0])])
    for (let t = 0; t < 420; t++) world.step()
    const y = bodyY(world, 5)
    // Equilibrium: buoyancy equals weight when 1/LIQUID_BUOYANCY of the bound
    // sphere is under. For a 0.25 m half-box that is a centre ~0.19 m below
    // the top; drag has to have killed the bob by now.
    const r = 0.25
    const expectY = 1.5 + r - (2 * r) / LIQUID_BUOYANCY
    expect(Math.abs(y - expectY), `afloat near ${expectY.toFixed(3)}, got ${y.toFixed(3)}`).toBeLessThan(0.12)
    expect(Math.abs(bodyVy(world, 5))).toBeLessThan(0.15)
    // The crate outside the pool rests on the slab.
    expect(Math.abs(bodyY(world, 6) - 0.25)).toBeLessThan(0.05)
    // The walker owns its gravity: no gravity, no water, no motion.
    expect(bodyY(world, 7)).toBeCloseTo(1.2, 5)
  })

  it('blocks the flow raster only where it is deeper than a wade', async () => {
    const deep = await boot('pool')
    const probe = deep.entities.get(4)!.ctx
    probe.setFlowGoals([[-20, 0, 0]])
    for (let t = 0; t < 60; t++) deep.step()
    expect(FLOW_MAX_WADE).toBeLessThan(1.5)
    expect(probe.flowAt([0, 0, 0]), 'the middle of a 1.5 m pool').toBeNull()
    expect(probe.flowReaches([20, 0, 0]), 'the far bank, round the pool').toBe(true)
    expect(probe.flowAt([0, 0, 12]), 'beside the pool').not.toBeNull()

    const shallow = await boot('puddle')
    const p2 = shallow.entities.get(4)!.ctx
    p2.setFlowGoals([[-20, 0, 0]])
    for (let t = 0; t < 60; t++) shallow.step()
    expect(p2.flowAt([0, 0, 0]), 'a 0.8 m pool is waded').not.toBeNull()
  })

  it('is passed by a probe and stops a shot', async () => {
    const world = await boot()
    const ctx = world.entities.get(4)!.ctx
    const probe = ctx.raycast([0, 5, 0], [0, -1, 0], 10, { excludeSensors: true })
    expect(probe).not.toBeNull()
    expect(Math.abs(probe!.point[1] - 0)).toBeLessThan(1e-3)
    const shot = ctx.raycast([0, 5, 0], [0, -1, 0], 10, { excludeSensors: true, liquids: true })
    expect(shot).not.toBeNull()
    expect(Math.abs(shot!.point[1] - 1.5)).toBeLessThan(1e-3)
    expect(shot!.surface).toBe('water')
  })

  it('keeps floating after a snapshot round trip', async () => {
    const a = await boot()
    a.step([spawn(5, 5, 'crate', [0, 4, 0])])
    for (let t = 0; t < 60; t++) a.step()
    const b = await SimWorld.create({ registry: registry(), seed: 3, localClient: 2 })
    b.importState(a.exportState())
    expect(b.entities.get(4)!.ctx.waterAt(0, 0)).toBe(1.5)
    for (let t = 0; t < 360; t++) {
      a.step()
      b.step()
    }
    expect(Math.abs(bodyY(b, 5) - bodyY(a, 5))).toBeLessThan(0.05)
    expect(bodyY(b, 5)).toBeGreaterThan(1.0)
  })
})
