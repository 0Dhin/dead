import { describe, expect, it } from 'vitest'
import { BODY, LocalSequencer, PILOT_SEAT, Registry, SimWorld, qIdent } from '@schizo/engine'
import { bootstrap, defs } from '../manifest.sim'

/**
 * Plaza buildings (workshop / office) — staging, flow, and part-budget pins.
 *
 * The car park's cases lived here too (three levels, a driveable switchback,
 * the ground floor that had to stay walkable) and went with the building in
 * the 2026-09-01 level cleanup. What they were really guarding — that a
 * player on high ground does not strand the flow field's only goal — is still
 * held, by the office case below and by `platform.test.ts`.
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
  it('bootstrap hangs three exit signs', async () => {
    const world = await setup()
    const n = [...world.entities.values()].filter((e) => e.defName === 'exitsign').length
    expect(n, 'exit signs').toBe(3)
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
    // Mid-run on the sloped slab, not a cube stack and not the old full slab.
    const well = ctx.raycast([40 + 5.55, 5, 36 - 2.8], [0, -1, 0], 8, { excludeSensors: true })
    expect(well, 'stair in the well').not.toBeNull()
    expect(well!.point[1], 'not punching through a slab').toBeLessThan(2.6)
    expect(well!.point[1], 'a real stair, not the ground').toBeGreaterThan(1.0)
    // Landing at the top of the run is L2.
    const last = ctx.raycast([40 + 5.55, 5, 36 - 0.6], [0, -1, 0], 6, { excludeSensors: true })
    expect(last, 'landing').not.toBeNull()
    expect(last!.point[1], 'landing meets L2').toBeCloseTo(3.2, 1)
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

    // Judge each body where the Director PUT it — its first-seen position —
    // not where 600 ticks of walking took it. The warehouse is an open
    // parkour gym on the straight line from the spawn band to the pawn, so
    // a walker can legitimately clip its box; the rule under test is
    // findSpot's, and it is a placement rule.
    const kinds = ['zombie', 'zombie-tiny', 'zombie-tank', 'zombie-super']
    const placed = new Map<number, { def: string; x: number; z: number }>()
    for (let t = 0; t < 600; t++) {
      world.step()
      for (const e of world.entities.values()) {
        if (!kinds.includes(e.defName) || placed.has(e.id)) continue
        const bodyId = e.partIds.get('body')
        if (bodyId === undefined) continue
        const p = world.bodies.get(bodyId)!.rb.translation()
        placed.set(e.id, { def: e.defName, x: p.x, z: p.z })
      }
    }
    for (const { def, x, z } of placed.values()) {
      const inWarehouse = x > -22 && x < 22 && z > -62 && z < -22
      const inOffice = x > 32 && x < 48 && z > 29 && z < 43
      expect(inWarehouse, `zombie ${def} placed in warehouse at (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(false)
      expect(inOffice, `zombie ${def} placed in office at (${x.toFixed(1)}, ${z.toFixed(1)})`).toBe(false)
    }
    expect(placed.size, 'director placed someone').toBeGreaterThan(0)
  }, 60_000)

  it('one of each item, all of them on the platform deck', async () => {
    // The map's item rule since the 2026-09-01 cleanup, asserted rather than
    // described: the buildings used to hold a spare of every gun plus crates
    // and drums around the plaza, and now the five items are the opening kit
    // and nothing else is loose. A placement that creeps back into a building
    // fails here — which is the point, because the studio's world tool can
    // add one with a drag (ADR 0056).
    const world = await setup()
    for (let t = 0; t < 180; t++) world.step()
    const allOf = (def: string) => [...world.entities.values()].filter((e) => e.defName === def)
    for (const def of ['deagle', 'combat-pistol', 'rifle', 'axe', 'jetpack', 'crate', 'drum']) {
      const all = allOf(def)
      expect(all.length, `${def} placements`).toBe(def === 'crate' || def === 'drum' ? 0 : 1)
      for (const e of all) {
        const p = world.bodies.get(e.partIds.get('body')!)!.rb.translation()
        expect(p.y, `${def} rests on the deck`).toBeGreaterThan(3.0)
        expect(Math.abs(p.x), `${def} still on the platform (x)`).toBeLessThan(4)
        expect(Math.abs(p.z - 6), `${def} still on the platform (z)`).toBeLessThan(4)
      }
    }
  })
})
