import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * THE FLOW FIELD (docs/horde.md phase 4, ADR 0013) — the horde's navigation
 * on ground nobody hand-annotated, derived at runtime from static colliders.
 *
 * The test that matters most is the last one: L4D's robustness invariant,
 * *"there can never be a place where a Survivor can stand that a zombie
 * cannot navigate to"* — asserted as ARRIVAL, through the real brain, around
 * a real building. That is the acceptance test every generated world will
 * have to pass forever; today it runs against the one world we have.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  // The warehouse: the one big occluder, and the wall the straight line
  // scrubs against. North of the plaza, as bootstrap places it.
  seq.spawn('warehouse', [0, 0, -40], qIdent(), 0)
  return { world, seq }
}

const posOf = (world: SimWorld, id: number): [number, number, number] => {
  const ent = world.entities.get(id)!
  const t = world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
  return [t.x, t.y, t.z]
}

describe('the flow field', () => {
  it('rasters the warehouse as blocked and the plaza as open', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 10], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: 0 })
    world.step(seq.drain())
    // Let the budgeted build finish (a full field is ~10 ticks of budget).
    for (let t = 0; t < 90; t++) world.step()

    const ctx = world.entities.get(pawn)!.ctx
    expect(ctx.flowReaches([0, 0, 20]), 'open plaza reaches the pawn').toBe(true)
    expect(ctx.flowReaches([40, 0, -40]), 'beside the warehouse reaches too').toBe(true)
    // Inside the warehouse WALL itself: blocked cells have no field value.
    // (The warehouse spans x -22..22, z -62..-22; its west wall is near
    // x=-22.) A cell in the wall is not walkable.
    expect(ctx.flowAt([-22, 0, -40]) === null, 'a wall is not a walk').toBe(true)
  })

  it('routes AROUND the warehouse, and the route arrives', async () => {
    // The invariant, end to end: a zombie due NORTH of the warehouse, the
    // pawn due SOUTH — the straight line goes through 40 m of building. The
    // zombie is given a mark (the director's own mechanism), so it takes the
    // search branch and follows the field.
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: 0 })
    const z = seq.spawn('zombie', [0, 0.95, -80], qIdent(), 0, { mark: [0, 0], band: 400 })
    world.step(seq.drain())

    const pawnBody = world.bodies.get(world.entities.get(pawn)!.partIds.get('body')!)!
    let arrived = false
    // ~75 m walk at SEARCH_SPEED 1.4 ≈ 55 s straight; the detour is longer.
    // 90 s of sim leaves margin without masking a stuck zombie.
    for (let t = 0; t < 5400 && !arrived; t++) {
      pawnBody.rb.setTranslation({ x: 0, y: 0.9, z: 0 }, true)
      world.step()
      if (t % 30 === 0) {
        const q = posOf(world, z)
        if (Math.hypot(q[0], q[2]) < 14) arrived = true
      }
    }
    expect(arrived, 'nowhere a pawn can stand that a zombie cannot reach').toBe(true)
  }, 240_000)

  it('never leads INTO a wall — the descent respects the raster', async () => {
    const { world, seq } = await setup()
    const pawn = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
    seq.spawn('director', [0, 0, 0], qIdent(), 0, { target: 0 })
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()
    const ctx = world.entities.get(pawn)!.ctx
    // Sample a ring of positions around the warehouse: every non-null
    // direction, followed one metre, must land on a cell the field also
    // reaches (walkable) — a field that points into masonry is worse than
    // no field at all.
    let checked = 0
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2
      const x = Math.cos(a) * 34
      const z = -40 + Math.sin(a) * 34
      const dir = ctx.flowAt([x, 0, z])
      if (dir === null) continue
      checked++
      expect(
        ctx.flowReaches([x + dir[0], 0, z + dir[1]]),
        `step from (${x.toFixed(0)}, ${z.toFixed(0)}) lands on walkable ground`,
      ).toBe(true)
    }
    expect(checked, 'the ring was actually on the field').toBeGreaterThan(30)
  })
})
