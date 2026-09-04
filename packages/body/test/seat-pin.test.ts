import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope, type V3 } from '@schizo/engine'

/**
 * A SEATED RIDER SITS ON ITS PIN. Exactly, every tick.
 *
 * Reported from play as "our character will sometimes pop up and down real
 * quick", and it was neither the rig nor the vehicle: `driveDoll`'s seat branch
 * called `deriveUpright`, which re-solidified the capsule on `PAWN_FILTER`
 * every tick — one call after the boarding flow had ghosted the whole entity
 * to a sensor for precisely this reason.
 *
 * A rider's capsule is 1.75 m tall and pinned at the HIP, so on any seat below
 * about 0.9 m a third of it is inside the floor. Solid, the solver ejected a
 * fraction of that penetration every tick: the rider floated ~10 cm above its
 * own seat, and whenever the fraction changed the whole body jumped. Measured
 * on the wheelchair at 6.9 cm of drop and recovery inside ONE tick, while the
 * chair it was bolted to moved 0.2 mm.
 *
 * The truck never showed it — a cab seat is 0.98 m up and the capsule clears
 * the floor there — which is why this is pinned on a LOW bench, and why the
 * `bench` fixture's seat sits at 0.6 m. Anything that raises it above a
 * standing capsule's half-height stops testing the thing.
 */

const PAWN = 2
const MOUNT = 3
/** The bench's mount, in its SLAB's frame (`fixtures/index.ts`); the slab's
 *  own centre is 0.25 up, so the seat sits 0.85 off the ground. A standing
 *  capsule half is 0.875, so a rider pinned there reaches 2.5 cm below the
 *  floor — low enough to eject, which is the whole point of the fixture. */
const MOUNT_Y = 0.6
const SLAB_Y = 0.25

const boarded = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 13, localClient: 1 })
  world.setInput(1, neutralInput())
  world.step([
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [3, 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'spawn', id: MOUNT, def: 'bench', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 4, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ] as OpEnvelope[])
  for (let t = 0; t < 90; t++) world.step()
  world.step([
    { seq: 5, op: { t: 'possess', id: PAWN, client: null, seat: '' } },
    { seq: 6, op: { t: 'ghost', id: PAWN, on: true } },
    { seq: 7, op: { t: 'possess', id: MOUNT, client: 1, seat: 'rider' } },
  ] as OpEnvelope[])
  const pawn = world.entities.get(PAWN)!
  return {
    world,
    step: (n: number): void => {
      for (let t = 0; t < n; t++) {
        world.setInput(1, neutralInput())
        world.step()
      }
    },
    /** How far the drawn/anchored body is from where the seat says it should be. */
    drift: (): number => {
      const seat = world.ownerSeatOf(pawn)!
      const b = pawn.ctx.part('body').position() as V3
      return b[1] - seat.pos[1]
    },
    bodyY: (): number => (pawn.ctx.part('body').position() as V3)[1],
  }
}

describe('a rider on a low seat', () => {
  it('sits ON the mount, not above it', async () => {
    const r = await boarded()
    r.step(120)
    // The bench slab is 0.5 tall, so the mount is 0.6 off the ground and the
    // capsule reaches 0.275 m below it. Solid, that ejection put the rider a
    // full 10 cm high — enough that the wheelchair's seat mount carried a
    // measured fudge to cancel it.
    expect(Math.abs(r.drift())).toBeLessThan(0.005)
    expect(r.bodyY()).toBeCloseTo(SLAB_Y + MOUNT_Y, 2)
  })

  it('does not POP — no tick moves it more than a millimetre', async () => {
    const r = await boarded()
    r.step(60)
    let worst = 0
    let prev = r.bodyY()
    for (let t = 0; t < 400; t++) {
      r.step(1)
      const y = r.bodyY()
      worst = Math.max(worst, Math.abs(y - prev))
      prev = y
    }
    // The report was a body jumping and snapping back inside a single tick.
    // On a still mount there is nothing for the rider to do but stay put.
    expect(worst).toBeLessThan(0.001)
  })

  it('and the capsule is GHOSTED while seated, which is why', async () => {
    const r = await boarded()
    r.step(60)
    const rec = r.world.bodies.get(r.world.entities.get(PAWN)!.partIds.get('body')!)!
    // Membership kept so the body is still found (a zombie picks its target by
    // proximity, so a seated rider stays attackable — `seat-crash.test.ts`
    // drives that end to end); filter zeroed so nothing touches it. The seat
    // flow's own `ghost` op says the same thing with the sensor flag, and
    // `deriveUpright` used to overrule it one call later.
    expect(rec.rb.collider(0).collisionGroups() & 0xffff).toBe(0)
  })
})
