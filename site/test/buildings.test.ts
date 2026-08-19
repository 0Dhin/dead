import { describe, expect, it } from 'vitest'
import { BODY, LocalSequencer, PILOT_SEAT, Registry, SimWorld, qIdent } from '@schizo/engine'
import { bootstrap, defs } from '../manifest.sim'

/**
 * Plaza buildings (carpark / workshop / office) — staging, flow, and
 * part-budget pins. Workshop/office cases land with those shells.
 */
const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  bootstrap(seq, { horde: 0 })
  world.step(seq.drain())
  return world
}

const entOf = (world: SimWorld, def: string) =>
  [...world.entities.values()].find((e) => e.defName === def)

describe('plaza buildings', () => {
  it('bootstrap places the carpark', async () => {
    expect(entOf(await setup(), 'carpark'), 'carpark').toBeDefined()
  })

  it('carpark L1 underside clears the walker band and the ground stays open', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    bootstrap(seq, { horde: 0 })
    // Player on L2 puts the horde's only goal under the decks — the
    // platform tie-beam failure mode. Ground under the car park must stay
    // a walk (ADR 0020).
    const pawn = seq.spawn('pawn', [-56, 6.4 + BODY.capsuleHalf + 0.05, 22], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: PILOT_SEAT })
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()

    const ctx = world.entities.get(pawn)!.ctx
    const hit = ctx.raycast([-56, 5, 22], [0, -1, 0], 6, { excludeSensors: true })
    expect(hit, 'L1 deck').not.toBeNull()
    expect(hit!.point[1], 'L1 top').toBeCloseTo(3.2, 1)
    expect(ctx.flowReaches([-56, 0, 22]), 'ground under the decks is a walk').toBe(true)
    expect(ctx.flowReaches([0, 0, 6]), 'plaza still reaches').toBe(true)
  }, 60_000)

  it('carpark stays under the part budget', async () => {
    const world = await setup()
    const e = entOf(world, 'carpark')!
    expect(e.partIds.size, 'carpark parts').toBeLessThanOrEqual(80)
  })

  it('bootstrap places the workshop and the west bay is a hole', async () => {
    const world = await setup()
    const e = entOf(world, 'workshop')
    expect(e, 'workshop').toBeDefined()
    expect(e!.partIds.size, 'workshop parts').toBeLessThanOrEqual(50)
    const ctx = [...world.entities.values()][0]!.ctx
    // Through the west bay at chest height — a wall here means the split failed.
    const into = ctx.raycast([50 - 14, 1.2, -22], [1, 0, 0], 10, { excludeSensors: true })
    expect(into === null || into.distance > 6, 'bay is open, not a shutter').toBe(true)
    const floor = ctx.raycast([50, 3, -22], [0, -1, 0], 5, { excludeSensors: true })
    expect(floor, 'workshop floor').not.toBeNull()
    expect(floor!.point[1], 'slab top').toBeCloseTo(0.2, 1)
  })

  it('bootstrap places the office', async () => {
    const world = await setup()
    const e = entOf(world, 'office')
    expect(e, 'office').toBeDefined()
    expect(e!.partIds.size, 'office parts').toBeLessThanOrEqual(55)
  })

  it('office stairwell is a hole and the last tread meets L2', async () => {
    const world = await setup()
    const ctx = [...world.entities.values()][0]!.ctx
    // L2 west of the well, clear of the staged deagle at the origin.
    const deck = ctx.raycast([38, 5, 38], [0, -1, 0], 6, { excludeSensors: true })
    expect(deck, 'L2 deck').not.toBeNull()
    expect(deck!.point[1], 'L2 top').toBeCloseTo(3.2, 1)
    // Mid-run in the well: a stair, not the old full slab at 3.2.
    const well = ctx.raycast([40 + 5.55, 5, 36 - 4.75 + 1.8], [0, -1, 0], 8, { excludeSensors: true })
    expect(well, 'stair in the well').not.toBeNull()
    expect(well!.point[1], 'not punching through a slab').toBeLessThan(2.6)
    expect(well!.point[1], 'a real step, not the ground').toBeGreaterThan(1.0)
    // Last tread top is L2.
    const last = ctx.raycast([40 + 5.55, 5, 36 - 4.75 + 7 * 0.45 + 0.22], [0, -1, 0], 6, {
      excludeSensors: true,
    })
    expect(last, 'last tread').not.toBeNull()
    expect(last!.point[1], 'last tread meets L2').toBeCloseTo(3.2, 1)
  })

  it('a pawn inside the office does not kill plaza flow', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    bootstrap(seq, { horde: 0 })
    const pawn = seq.spawn('pawn', [40, BODY.capsuleHalf + 0.05, 36], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: PILOT_SEAT })
    world.step(seq.drain())
    for (let t = 0; t < 90; t++) world.step()
    const ctx = world.entities.get(pawn)!.ctx
    expect(ctx.flowReaches([0, 0, 6]), 'plaza still reaches with a pawn in the office').toBe(true)
    expect(ctx.flowReaches([40, 0, 20]), 'south of the office still reaches').toBe(true)
  }, 60_000)

  it('director findSpot skips the office AABB (and still skips the warehouse)', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const seq = new LocalSequencer()
    bootstrap(seq, { horde: 30 })
    const pawn = seq.spawn('pawn', [0, BODY.capsuleHalf + 0.05, 6], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: PILOT_SEAT })
    world.step(seq.drain())
    for (let t = 0; t < 600; t++) world.step()

    const kinds = ['zombie', 'zombie-tiny', 'zombie-tank', 'zombie-super']
    let seen = 0
    for (const e of world.entities.values()) {
      if (!kinds.includes(e.defName)) continue
      const bodyId = e.partIds.get('body')
      if (bodyId === undefined) continue
      const t = world.bodies.get(bodyId)!.rb.translation()
      seen++
      const inWarehouse = t.x > -22 && t.x < 22 && t.z > -62 && t.z < -22
      const inOffice = t.x > 32 && t.x < 48 && t.z > 29 && t.z < 43
      expect(inWarehouse, `zombie ${e.defName} in warehouse`).toBe(false)
      expect(inOffice, `zombie ${e.defName} in office`).toBe(false)
    }
    expect(seen, 'director placed someone').toBeGreaterThan(0)
  }, 60_000)

  it('opening guns stay on the platform; each building has a spare', async () => {
    const world = await setup()
    for (let t = 0; t < 180; t++) world.step()
    const allOf = (def: string) => [...world.entities.values()].filter((e) => e.defName === def)
    expect(allOf('deagle')).toHaveLength(2)
    expect(allOf('combat-pistol')).toHaveLength(2)
    expect(allOf('rifle')).toHaveLength(2)
    const first = allOf('deagle')[0]!
    const bodyId = first.partIds.get('body')!
    const p = world.bodies.get(bodyId)!.rb.translation()
    expect(p.y, 'first deagle on the deck').toBeGreaterThan(3.0)
    expect(Math.abs(p.x), 'first deagle still on the platform').toBeLessThan(4)
  })
})
