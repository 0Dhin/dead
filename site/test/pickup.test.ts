import { describe, expect, it } from 'vitest'
import {
  Buttons,
  LocalSequencer,
  Registry,
  SimWorld,
  neutralInput,
  qIdent,
  type InputFrame,
} from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * PICKING THINGS UP, and how much help you get doing it.
 *
 * The interact ray is exact — it hits what you are looking at, which is right
 * for a truck door and unreasonable for a pistol on the floor. Measured before
 * any of this: the aim window on a dropped deagle is 6.9° tall by **1.1° wide**
 * at two metres, and 2.9° by 0.0° at four, because a gun lying flat is six
 * centimetres of silhouette. The ray was asking the player to hit a sliver.
 *
 * Two answers, and the split between them is the whole design:
 *
 *   - **the assist** — you pressed the key, so if the ray found only scenery,
 *     the nearest loose weapon roughly in front of you answers instead;
 *   - **automatic pickup** — you did not press anything, so it fires ONLY with
 *     empty hands, where there is no decision to take away and nothing to lose.
 *
 * What both must never do is undo a deliberate act, which is what the drop
 * cases below are about.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const seq = new LocalSequencer()
  const world: SimWorld = await SimWorld.create({
    registry,
    seed: 5,
    localClient: 1,
    onLocalGearRequest: (id, slot, item) => {
      if (!world.validGear(id, slot, item)) return
      seq.submit({ t: 'gear', id, slot, item })
    },
  })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())

  const run = (n: number, inp: InputFrame = neutralInput()): void => {
    for (let i = 0; i < n; i++) {
      world.setInput(1, inp)
      world.step(seq.drain())
    }
  }
  const st = (): Record<string, unknown> => world.entities.get(pawn)!.state as Record<string, unknown>
  const weaponId = (): number | null =>
    (st().weapon as { entityId: number } | null)?.entityId ?? null
  const posOf = (id: number): [number, number, number] => {
    const e = world.entities.get(id)!
    const t = world.bodies.get(e.partIds.get('body')!)!.rb.translation()
    return [t.x, t.y, t.z]
  }
  return { world, seq, pawn, run, st, weaponId, posOf }
}

/** Look flat along −Z, which is where these fixtures put things. */
const looking = (mut?: (f: InputFrame) => void): InputFrame => {
  const f = neutralInput()
  mut?.(f)
  return f
}

describe('automatic pickup', () => {
  it('takes a weapon you walk over with EMPTY hands', async () => {
    const { seq, run, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [0, 0.5, -0.8], qIdent(), 0)
    expect(weaponId(), 'setup: started empty-handed').toBeNull()
    run(40)
    expect(weaponId(), 'walked over a gun with nothing in hand and did not take it').toBe(GUN)
  })

  it('does NOT take one while your hands are full', async () => {
    // The safety argument for it being automatic at all: it can never cost you
    // something you were holding, so there is no decision to get wrong.
    const { seq, run, weaponId } = await setup()
    const FIRST = seq.spawn('deagle', [0, 0.5, -0.8], qIdent(), 0)
    run(40)
    expect(weaponId()).toBe(FIRST)
    const SECOND = seq.spawn('rifle', [0, 0.5, 0.8], qIdent(), 0)
    run(60)
    expect(weaponId(), 'a second weapon jumped into an occupied hand').toBe(FIRST)
    expect(SECOND).toBeGreaterThan(0)
  })

  it('does NOT re-take what you just put down, while you stand over it', async () => {
    // The one an automatic pickup must never get wrong: it would silently undo
    // a deliberate act, and there would be no way to set a gun down at all.
    // A timer cannot do this job — any timer expires while you are still
    // standing there — so the pawn remembers the entity (`autoSkip`).
    const { seq, run, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [0, 0.5, -0.8], qIdent(), 0)
    run(40)
    expect(weaponId()).toBe(GUN)
    run(1, looking((f) => (f.buttons = Buttons.DROP)))
    run(120) // long enough that any plausible lockout would have lapsed
    expect(weaponId(), 'the gun I put down climbed back into my hand').toBeNull()
  })

  it('…and takes it again once you have walked away and come back', async () => {
    const { seq, run, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [0, 0.5, -0.8], qIdent(), 0)
    run(40)
    run(1, looking((f) => (f.buttons = Buttons.DROP)))
    run(20)
    expect(weaponId()).toBeNull()
    run(60, looking((f) => (f.move = [0, 0, 1]))) // walk off, out of range
    expect(weaponId(), 'it followed me').toBeNull()
    run(90, looking((f) => (f.move = [0, 0, -1]))) // …and back over it
    expect(weaponId(), 'coming back to a gun I left should pick it up').toBe(GUN)
  })

  it('leaves a HOLSTERED weapon on the belt', async () => {
    // A weapon in your own slot is dynamic, a metre away, and held by nobody
    // else — it passes every other "is this loose" test. Left in, stowing
    // becomes impossible: the gun comes straight back off your hip.
    const { seq, run, weaponId, world, pawn } = await setup()
    const GUN = seq.spawn('deagle', [0, 0.5, -0.8], qIdent(), 0)
    run(40)
    expect(weaponId()).toBe(GUN)
    run(1, looking((f) => (f.buttons = Buttons.HOLSTER)))
    run(60)
    expect(weaponId(), 'the holstered gun jumped back into my hand').toBeNull()
    expect(world.entities.get(pawn)!.gear.hipR, 'it did not reach the belt').toBe(GUN)
  })
})

describe('the interact assist', () => {
  it('reaches a weapon the ray missed, without your aiming at it', async () => {
    // Placed BETWEEN the two radii — past AUTO_PICKUP_RANGE so nothing takes it
    // on its own, inside PICKUP_ASSIST_RANGE so the key can. That gap is the
    // only place the assist is observable in isolation, and putting the fixture
    // there is what makes this a test of the assist rather than of luck.
    const { seq, run, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [0, 0.5, -1.65], qIdent(), 0)
    run(60)
    expect(weaponId(), 'that is inside the automatic radius, not past it').toBeNull()
    // Looking dead level: the ray finds the floor, which before the assist was
    // the whole answer — the aim window on a gun lying flat is 1.1° of yaw.
    run(1, looking((f) => (f.buttons = Buttons.INTERACT)))
    run(5)
    expect(weaponId(), 'asked for the gun in front of me and got nothing').toBe(GUN)
  })

  it('still lets the RAY win when you are looking at something', async () => {
    // The assist only ever answers when the ray found scenery, so it can never
    // override the thing the player was actually pointing at.
    const { seq, run, weaponId } = await setup()
    const NEAR = seq.spawn('deagle', [0.9, 0.5, 0], qIdent(), 0) // beside me
    const AHEAD = seq.spawn('rifle', [0, 0.5, -2.2], qIdent(), 0) // the one I am looking at
    run(30)
    // Auto-pickup will have taken the near one; put it away so hands are free
    // and the near one is on the belt rather than on the floor.
    expect(weaponId()).toBe(NEAR)
    run(1, looking((f) => (f.buttons = Buttons.HOLSTER)))
    run(40)
    expect(weaponId()).toBeNull()
    // Now look down the −Z axis at the rifle and ask.
    run(1, looking((f) => { f.buttons = Buttons.INTERACT; f.pitch = -0.53 }))
    run(5)
    expect(weaponId(), 'the ray target lost to something nearer my feet').toBe(AHEAD)
  })
})
