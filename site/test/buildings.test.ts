import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld } from '@schizo/engine'
import { bootstrap, defs } from '../manifest.sim'

/**
 * Plaza buildings (carpark / workshop / office) — staging pin. Bootstrap
 * must place all three; later cases pin flow, part budgets, and loot order.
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
  it('bootstrap places carpark, workshop and office', async () => {
    const world = await setup()
    expect(entOf(world, 'carpark'), 'carpark').toBeDefined()
    expect(entOf(world, 'workshop'), 'workshop').toBeDefined()
    expect(entOf(world, 'office'), 'office').toBeDefined()
  })
})
