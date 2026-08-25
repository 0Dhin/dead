import { describe, expect, it } from 'vitest'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { bootstrap } from '../../content/world/world'
import { defs } from '../manifest.sim'

/**
 * A PARKED VEHICLE SLEEPS (2026-08-24). An unmanned idle truck used to cost
 * ~1 ms/tick of solver forever — ~30 % of a horde-300 tick — because three
 * things re-woke it every tick: the suspension's nonzero position-motor
 * target (the engine's motor wake fired on every re-assert), the auto-hold's
 * impulse (a wake even at zero magnitude), and the trailer's weld lattice
 * ringing below Rapier's sleep threshold indefinitely. The fixes: the
 * MotorCap identical-write latch (engine), the hold's creep floor, and
 * `parkAssembly` (both kit). This suite pins the invariant end-to-end in the
 * shipped world, because each of the three regressions would be silent — the
 * truck still LOOKS parked while the solver pays for it.
 *
 * The other half of the contract — the car still STARTS, rides its springs,
 * and drifts — is `vehicles.test.ts`, which possesses and drives through the
 * same latch.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  bootstrap(seq, { mode: 'sandbox', horde: 0 })
  const pawnId = seq.spawn('pawn', [0, 0.9, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawnId, client: 1, seat: '' } as never)
  world.step(seq.drain())
  return { world, seq }
}

const awakeOf = (world: SimWorld, defName: string): string[] => {
  const out: string[] = []
  for (const rec of world.bodies.values()) {
    if (rec.fixed || rec.defName !== defName) continue
    if (!rec.rb.isSleeping()) out.push(rec.part)
  }
  return out
}

describe('a parked vehicle sleeps', () => {
  it('the shipped world settles its truck AND trailer to zero awake parts', async () => {
    const { world } = await setup()
    for (let t = 0; t < 720; t++) world.step()
    expect(awakeOf(world, 'truck'), 'truck parts still awake').toEqual([])
    expect(awakeOf(world, 'trailer'), 'trailer parts still awake').toEqual([])
    // …and STAYS asleep: the re-wakers were per-tick, so any regression
    // shows within a second of further sim.
    for (let t = 0; t < 120; t++) world.step()
    expect(awakeOf(world, 'truck')).toEqual([])
    expect(awakeOf(world, 'trailer')).toEqual([])
  })

  it('a shove still wakes it — sleep is parking, not petrification', async () => {
    const { world } = await setup()
    for (let t = 0; t < 720; t++) world.step()
    const chassis = [...world.bodies.values()].find((r) => r.defName === 'truck' && r.part === 'chassis')!
    chassis.rb.applyImpulse({ x: 0, y: 0, z: 4000 }, true)
    world.step()
    expect(chassis.rb.isSleeping(), 'the shove woke the hull').toBe(false)
    // The push moves it; the hold + springs then re-settle it — the park is
    // a cycle, not a one-way door. (Generous window: the shove has to damp.)
    let regained = false
    for (let t = 0; t < 1800; t++) {
      world.step()
      if (awakeOf(world, 'truck').length === 0) { regained = true; break }
    }
    expect(regained, 're-settled to sleep after the shove').toBe(true)
  })
})
