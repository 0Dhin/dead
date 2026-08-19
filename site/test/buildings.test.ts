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
    expect(into === null || into.toi > 6, 'bay is open, not a shutter').toBe(true)
    const floor = ctx.raycast([50, 3, -22], [0, -1, 0], 5, { excludeSensors: true })
    expect(floor, 'workshop floor').not.toBeNull()
    expect(floor!.point[1], 'slab top').toBeCloseTo(0.2, 1)
  })
})
