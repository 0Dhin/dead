import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { LocalSequencer, Registry, SimWorld, qIdent } from '../src/index'

/**
 * THE ISLAND TAKE, through the gated poll (ADR 0045).
 *
 * `authorityPass` claims any neutral dynamic entity a held body touches — the
 * Fiedler island rule. It used to answer "is anything touchable?" by querying
 * Rapier for the contact pairs of every held awake body, every tick, which in
 * a crush was 26 % of the tick spent proving no take exists. The pass is now
 * gated: below ISLAND_DIRECT_MAX held parts it polls exactly as before, above
 * it a cell grid of neutral parts lets a held body skip the query when its
 * neighbourhood holds nothing takeable.
 *
 * What this suite pins is that the GATE IS INVISIBLE: the same contacts
 * produce the same takes in both modes. The failure it exists for is the
 * silent one — a sweep radius or cell key wrong by one, and a crush claims
 * nothing while every test built on small worlds stays green. That is why the
 * grid-mode case here force-crosses the threshold with ballast entities
 * rather than trusting any scene to do it.
 */

const setup = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const taken: number[] = []
  world.reconfigure({ localClient: 1, onLocalTake: (id) => taken.push(id) })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  return { world, taken, seq }
}

/** Settle, then keep the world honest about sleep states. */
const run = (world: SimWorld, ticks: number): void => {
  for (let t = 0; t < ticks; t++) world.step()
}

describe('the island take, direct mode (few held parts)', () => {
  it('a held crate resting against a neutral one takes it', async () => {
    const { world, taken, seq } = await setup()
    // Adjacent so they settle into resting contact — the crate fixture is a
    // 0.5 m box, so 0.5 m apart is surface-on-surface.
    const a = seq.spawn('crate', [0, 0.3, 0], qIdent(), 0)
    const b = seq.spawn('crate', [0.5, 0.3, 0], qIdent(), 0)
    world.step(seq.drain())
    run(world, 60)
    world.takeAuthority(a)
    taken.length = 0
    run(world, 3)
    expect(taken, 'the touched neutral crate is claimed').toContain(b)
  })

  it('a neutral crate out of reach is left alone', async () => {
    const { world, taken, seq } = await setup()
    const a = seq.spawn('crate', [0, 0.3, 0], qIdent(), 0)
    const far = seq.spawn('crate', [30, 0.3, 0], qIdent(), 0)
    world.step(seq.drain())
    run(world, 60)
    world.takeAuthority(a)
    taken.length = 0
    run(world, 10)
    expect(taken, 'nothing touches it, nothing takes it').not.toContain(far)
  })
})

describe('the island take, grid mode (a crush-sized held set)', () => {
  /**
   * Force the pass over ISLAND_DIRECT_MAX by holding a field of ballast
   * crates, then assert the SAME take the direct-mode test asserts. If the
   * occupancy gate mis-keys a cell or under-sweeps, this is the test that
   * goes red while every small-world test stays green.
   */
  const grid = async () => {
    const { world, taken, seq } = await setup()
    const ballast: number[] = []
    // 40 crates in a well-spaced grid, all to be held: 40 parts > 32.
    for (let i = 0; i < 40; i++) {
      ballast.push(seq.spawn('crate', [-40 - (i % 8) * 3, 0.3, -40 - Math.floor(i / 8) * 3], qIdent(), 0))
    }
    const a = seq.spawn('crate', [0, 0.3, 0], qIdent(), 0)
    const b = seq.spawn('crate', [0.5, 0.3, 0], qIdent(), 0)
    world.step(seq.drain())
    run(world, 60)
    for (const id of ballast) world.takeAuthority(id)
    world.takeAuthority(a)
    return { world, taken, a, b }
  }

  it('still takes the touched neutral crate', async () => {
    const { world, taken, b } = await grid()
    taken.length = 0
    run(world, 3)
    expect(taken, 'the gate must be invisible to the take').toContain(b)
  })

  it('a take crossing a CELL BOUNDARY still fires', async () => {
    // The pair straddles x = 0 with ISLAND_CELL = 8: held at −0.3, neutral at
    // +0.2 sit in different cells only if the key were floored wrong — the
    // neighbourhood sweep must cover it either way. Guards the off-by-one that
    // a same-cell test can never see.
    const { world, taken, seq } = await setup()
    const ballast: number[] = []
    for (let i = 0; i < 40; i++) {
      ballast.push(seq.spawn('crate', [-40 - (i % 8) * 3, 0.3, -40 - Math.floor(i / 8) * 3], qIdent(), 0))
    }
    const a = seq.spawn('crate', [-0.3, 0.3, 0], qIdent(), 0)
    const b = seq.spawn('crate', [0.2, 0.3, 0], qIdent(), 0)
    world.step(seq.drain())
    run(world, 60)
    for (const id of ballast) world.takeAuthority(id)
    world.takeAuthority(a)
    taken.length = 0
    run(world, 3)
    expect(taken).toContain(b)
  })

  it('negative x/z cells key correctly', async () => {
    // The packed key biases by 0x8000 before shifting; a sign bug there makes
    // the whole third quadrant unclaimable. All the action at (−20, −20).
    const { world, taken, seq } = await setup()
    const ballast: number[] = []
    for (let i = 0; i < 40; i++) {
      ballast.push(seq.spawn('crate', [40 + (i % 8) * 3, 0.3, 40 + Math.floor(i / 8) * 3], qIdent(), 0))
    }
    const a = seq.spawn('crate', [-20, 0.3, -20], qIdent(), 0)
    const b = seq.spawn('crate', [-19.5, 0.3, -20], qIdent(), 0)
    world.step(seq.drain())
    run(world, 60)
    for (const id of ballast) world.takeAuthority(id)
    world.takeAuthority(a)
    taken.length = 0
    run(world, 3)
    expect(taken).toContain(b)
  })
})

describe('determinism through the gate', () => {
  it('two replicas hash identically across the mode boundary', async () => {
    // The gate must be a pure function of replicated state. Run the same ops
    // on two worlds and cross the threshold mid-run by taking ballast — any
    // replica-local divergence in the pass shows up as a hash split.
    const build = async () => {
      const { world, seq } = await setup()
      const ids: number[] = []
      for (let i = 0; i < 40; i++) {
        ids.push(seq.spawn('crate', [-40 - (i % 8) * 3, 0.3, -40 - Math.floor(i / 8) * 3], qIdent(), 0))
      }
      const a = seq.spawn('crate', [0, 0.3, 0], qIdent(), 0)
      seq.spawn('crate', [0.5, 0.3, 0], qIdent(), 0)
      world.step(seq.drain())
      run(world, 30)
      for (const id of ids) world.takeAuthority(id)
      world.takeAuthority(a)
      run(world, 30)
      return world.hash()
    }
    expect(await build()).toBe(await build())
  })
})
