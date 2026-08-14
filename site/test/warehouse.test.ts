import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'

/**
 * The warehouse's two moving pieces — the motor-driven ceiling fans and the
 * sectional overhead door — pinned as world content (they used to ride in
 * vehicles.test beside the truck; the truck moved to the dunes world, so the
 * warehouse's own coverage lives here now).
 */

describe('warehouse', () => {
  it('warehouse ceiling fans spin continuously at their target rate', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const wh = seq.spawn('warehouse', [0, 0, 0], qIdent(), 0)
    world.step(seq.drain())
    for (let t = 0; t < 600; t++) world.step()

    const ent = world.entities.get(wh)!
    for (const f of ['fanA', 'fanB']) {
      const hub = world.bodies.get(ent.partIds.get(`${f}Hub`)!)!.rb
      // The windmill's regression, inherited: blade roots overlapping the
      // hub + a weak motor made the rotor stutter and wobble instead of
      // turning (target 0.9 rad/s about the vertical axis).
      const av = hub.angvel()
      expect(Math.abs(av.y), `${f} spins`).toBeGreaterThan(0.7)
      expect(Math.hypot(av.x, av.z), `${f} on-axis`).toBeLessThan(0.3)
      // Blades stay welded at their radius from the hub.
      const hp = hub.translation()
      for (const name of [0, 1, 2, 3]) {
        const b = world.bodies.get(ent.partIds.get(`${f}Blade${name}`)!)!.rb.translation()
        const radial = Math.hypot(b.x - hp.x, b.z - hp.z)
        expect(Math.abs(radial - 1.95), `${f} blade ${name} welded`).toBeLessThan(0.15)
      }
    }
  }, 60_000)

  it('warehouse overhead door: parks closed, a hard pull up sends it gliding open', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const wh = seq.spawn('warehouse', [0, 0, 0], qIdent(), 0)
    world.step(seq.drain())
    const ent = world.entities.get(wh)!
    const s0 = world.bodies.get(ent.partIds.get('doorS0')!)!.rb
    const s3 = world.bodies.get(ent.partIds.get('doorS3')!)!.rb
    const rail = world.bodies.get(ent.partIds.get('doorBumper')!)!.rb
    const CLOSED_Y = 0.795
    const off = (): number => s0.translation().y - CLOSED_Y
    const gap0 = s3.translation().y - s0.translation().y

    // Settles CLOSED — gravity is the latch — and sits DEAD STILL: the
    // detent's park dead-zone regression (a servo pressing into the limit
    // sign-flipped every tick and the door visibly vibrated).
    for (let t = 0; t < 240; t++) world.step()
    expect(off()).toBeLessThan(0.1)
    let lo = Infinity
    let hi = -Infinity
    for (let t = 0; t < 90; t++) {
      world.step()
      const y = s0.translation().y
      lo = Math.min(lo, y)
      hi = Math.max(hi, y)
    }
    expect(hi - lo).toBeLessThan(0.002) // parked means STILL, not buzzing
    // The buzz regression's strongest pin: with same-entity contacts off
    // (selfCollide false — the welded stack's overlapping faces used to
    // fight the welds and pump ~2 mm of jiggle forever) the parked door
    // truly SLEEPS.
    for (let t = 0; t < 240; t++) world.step()
    expect(s0.isSleeping()).toBe(true)

    // Pull the yellow BUMPER RAIL up the way the grab beam does: force =
    // accel-class × the grabbed part's mass (the rail carries ~22 kg for
    // exactly this reason — a light grab target left the door immovable).
    // 80 m/s² is beam mid-range; past the midpoint the detent takes over.
    const railPull = 80 * rail.mass()
    for (let t = 0; t < 240 && off() < 2.5; t++) {
      rail.applyImpulse({ x: 0, y: (railPull / 60) * 1, z: 0 }, true)
      world.step()
    }
    for (let t = 0; t < 360; t++) world.step() // release — the motor glides it
    expect(off()).toBeGreaterThan(4.3) // parked OPEN
    expect(off()).toBeLessThan(4.9) // ...at the limit, not launched

    // The opening is actually clear: the door bottom is above the 4.8 header
    // line, so a truck-height hull fits under.
    expect(s0.translation().y - 0.575).toBeGreaterThan(4.8)

    // It PARKS there (stable, motor pressing the limit)...
    const parked = off()
    for (let t = 0; t < 180; t++) world.step()
    expect(Math.abs(off() - parked)).toBeLessThan(0.05)
    // ...and the sections stayed welded through the whole ride.
    expect(Math.abs(s3.translation().y - s0.translation().y - gap0)).toBeLessThan(0.05)

    // Pull the rail back down past the midpoint: it glides closed and parks.
    for (let t = 0; t < 240 && off() > 2.2; t++) {
      rail.applyImpulse({ x: 0, y: -railPull / 60, z: 0 }, true)
      world.step()
    }
    for (let t = 0; t < 360; t++) world.step()
    expect(off()).toBeLessThan(0.1)
  }, 60_000)
})
