import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { CHASE_MIN, chaseDistance } from '@schizo/client'
import { LocalSequencer, Registry, SimWorld, geomBoundRadius, qIdent } from '@schizo/engine'

/**
 * THE CHASE DISTANCE, MEASURED ON THE SHIPPED TRUCK.
 *
 * `chase-cam.test.ts` covers the arithmetic on invented parts. This is the
 * half that unit test cannot reach: whether the number the arithmetic produces
 * is big enough for the vehicle this game actually has. The bug it exists for
 * was a flat 3.5 m floor, which is a perfectly reasonable distance right up
 * until you measure it against a 5 m chassis and find the camera 0.7 m past
 * the tailgate — "too zoomed in, we can't even see the back of the vehicle".
 *
 * So it asserts a RELATION, not a number: the orbit must clear the vehicle's
 * own tail with room to spare. A remodelled truck, a longer one, a new vehicle
 * — all stay honest, and none of them needs this file edited.
 */

const spawned = async (def: string) => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const id = seq.spawn(def, [0, 0.4, 0], qIdent(), 0)
  world.step(seq.drain())
  for (let t = 0; t < 90; t++) world.step() // settle onto the suspension
  const ent = world.entities.get(id)!
  const parts = [...ent.partIds.values()].map((b) => world.bodies.get(b)!).filter(Boolean)
  return { world, ent, parts }
}

describe('the vehicle chase distance', () => {
  it('sits well clear of the truck it is framing', async () => {
    const { parts } = await spawned('truck')
    expect(parts.length).toBeGreaterThan(50) // the real 111-part truck, not a stub

    // The truck's own reach along its length, from the parts as spawned.
    const tail = Math.max(...parts.map((p) => Math.abs(p.localPos[2]) + geomBoundRadius(p.geom)))
    const dist = chaseDistance(parts)

    expect(dist).toBeGreaterThan(tail + 2) // metres of clear air behind the tailgate
    expect(dist).toBeGreaterThan(CHASE_MIN) // the measurement is what's binding, not the floor
    // …and not so far the truck is a speck: a chase camera, not a drone.
    expect(dist).toBeLessThan(tail * 3)
  }, 60_000)

  it('the old flat 3.5 m floor would NOT have cleared it', async () => {
    // The regression, stated as the test that was missing. Left as a positive
    // assertion about the truck rather than a comment, so a remodel that
    // happened to shrink the truck below this would say so out loud.
    const { parts } = await spawned('truck')
    const tail = Math.max(...parts.map((p) => Math.abs(p.localPos[2]) + geomBoundRadius(p.geom)))
    expect(tail).toBeGreaterThan(CHASE_MIN) // the truck is LONGER than the old floor
  }, 60_000)
})
