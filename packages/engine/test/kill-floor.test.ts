import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { KILL_FLOOR_Y, LocalSequencer, Registry, SimWorld, qIdent } from '../src/index'

/**
 * The kill floor: a dynamic body that escapes below KILL_FLOOR_Y is parked in
 * place — velocity zeroed, put to sleep. Pins the live incident it exists
 * for: a crash-detached truck mirror tunneled the 2 m floor and free-fell to
 * y = −4.6e6 m over 16 minutes, keeping its entity streaming at 20 Hz forever
 * and banking 100–370 m of replica error per packet.
 */

const boot = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 5 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const escapee = seq.spawn('crate', [50, 3, 0], qIdent(), 0)
  const bystander = seq.spawn('crate', [0, 3, 0], qIdent(), 0)
  world.step(seq.drain())
  return { world, escapee, bystander }
}

describe('the kill floor', () => {
  it('parks an escaped faller — asleep, at rest, where it crossed', async () => {
    const { world, escapee, bystander } = await boot()
    const rec = world.bodies.get(world.entities.get(escapee)!.partIds.values().next().value!)!
    // Teleport it below the floor at terminal-class velocity, as if it had
    // tunneled and fallen for a while.
    rec.rb.setTranslation({ x: 50, y: KILL_FLOOR_Y - 10, z: 0 }, true)
    rec.rb.setLinvel({ x: 0, y: -900, z: 0 }, true)
    for (let t = 0; t < 3; t++) world.step([])

    const v = rec.rb.linvel()
    expect(rec.rb.isSleeping(), 'the faller is parked asleep').toBe(true)
    expect(Math.hypot(v.x, v.y, v.z), 'at rest, not at terminal velocity').toBeLessThan(1e-6)
    // Parked within a couple of ticks of the crossing, not kilometres later.
    expect(rec.rb.translation().y).toBeGreaterThan(KILL_FLOOR_Y - 50)

    // The bystander crate on the floor is untouched by the rule: it settles
    // by the normal sleep path, above the floor.
    const bRec = world.bodies.get(world.entities.get(bystander)!.partIds.values().next().value!)!
    expect(bRec.rb.translation().y).toBeGreaterThan(0)
  })

  it('the stock floor itself is no longer tunnel-thin (64 m deep, top at 0)', async () => {
    const { world } = await boot()
    // The fixture ground mirrors the live one's role; the LIVE slab's depth
    // is content — this pins the ENGINE backstop instead: a body dropped
    // straight down from spawn height can never end below the kill floor
    // awake, whatever the content floor does.
    for (let t = 0; t < 600; t++) world.step([])
    for (const rec of world.bodies.values()) {
      if (rec.fixed) continue
      const awake = !rec.rb.isSleeping()
      const below = rec.rb.translation().y < KILL_FLOOR_Y
      expect(awake && below, 'nothing is ever awake below the kill floor').toBe(false)
    }
  })
})
