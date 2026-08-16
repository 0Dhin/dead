import { describe, expect, it } from 'vitest'
import { Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * RELOAD (R / a tap of X) — asking for the magazine EARLY, which is the only
 * thing the button adds. A dry gun already reloaded itself; what it could not
 * do was reload with rounds still in it, because the only way to ask was to
 * pull the trigger on an empty chamber.
 *
 * Driven through a REAL PAWN holding a REAL GUN rather than at the item's
 * `onUse` seam, because most of what can go wrong here is on the way in: the
 * bit has to survive `InputFrame`, the pawn has to edge-detect it (a level
 * read restarts the countdown every tick and the magazine never lands), and
 * `WielderCtx.reload` has to reach whatever is in the hand.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const seq = new LocalSequencer()
  const world: SimWorld = await SimWorld.create({
    registry,
    seed: 3,
    localClient: 1,
    onLocalGearRequest: (id, slot, item) => {
      if (!world.validGear(id, slot, item)) return
      seq.submit({ t: 'gear', id, slot, item })
    },
  })
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  const run = (ticks: number, frame = neutralInput()): void => {
    for (let t = 0; t < ticks; t++) {
      world.setInput(1, frame)
      world.step(seq.drain())
    }
  }
  /** Gun state, by the names the entity keeps it under. */
  const gun = (id: number) =>
    world.entities.get(id)!.state as unknown as { mag: number; reload: number; reloadLen: number }
  const bodyPose = (id: number) => {
    const rec = world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!
    const t = rec.rb.translation()
    const q = rec.rb.rotation()
    return [t.x, t.y, t.z, q.x, q.y, q.z, q.w]
  }
  /** Put a gun straight into the hand: gear it to a slot, then draw. Shorter
   *  than walking the pawn onto it and the pick-up has its own suite. */
  const arm = (def: string, slot: string): number => {
    const id = seq.spawn(def, [2, 0.5, 0], qIdent(), 0)
    run(60)
    seq.submit({ t: 'gear', id: pawn, slot, item: id })
    run(4)
    run(1, { ...neutralInput(), buttons: Buttons.HOLSTER })
    run(30) // the draw sweep (DRAW_TICKS) plus the gear op landing
    return id
  }
  const press = (bit: number, ticks = 1): void => {
    run(ticks, { ...neutralInput(), buttons: bit })
    run(1)
  }
  return { world, seq, pawn, run, gun, arm, press, bodyPose }
}

/** One trigger pull, then long enough for the semi-auto cooldown to clear. */
const FIRE_ONCE = 1
const COOLDOWN = 20

describe('reloading early', () => {
  it('refills a part-spent magazine, and the press only has to be a press', async () => {
    const { run, gun, arm, press } = await setup()
    const GUN = await arm('deagle', 'hipR')
    press(Buttons.GRAB, FIRE_ONCE)
    run(COOLDOWN)
    const spent = gun(GUN).mag
    expect(spent, 'the shot did not come out').toBeLessThan(7)

    // HELD, not tapped — the realistic input, and the one that finds the bug.
    // A level read would restart the countdown on every one of these ticks and
    // the magazine would never land at all.
    run(30, { ...neutralInput(), buttons: Buttons.RELOAD })
    const mid = gun(GUN)
    expect(mid.reload, 'the press never reached the gun').toBeGreaterThan(0)
    expect(mid.mag, 'the magazine landed early').toBe(spent)

    run(80)
    expect(gun(GUN).mag, 'a held reload key never finished').toBe(7)
    expect(gun(GUN).reload).toBe(0)
  })

  it('does nothing at all on a full magazine', async () => {
    // Silently: there is nothing to gain and nothing to say. What must not
    // happen is a countdown that locks the gun for a second for no reason.
    const { gun, arm, run } = await setup()
    const GUN = await arm('deagle', 'hipR')
    expect(gun(GUN).mag).toBe(7)
    run(20, { ...neutralInput(), buttons: Buttons.RELOAD })
    expect(gun(GUN).reload, 'a full gun started a reload').toBe(0)
    expect(gun(GUN).mag).toBe(7)
  })

  it('cannot be restarted by pressing again', async () => {
    // A mashed key would hold the gun empty forever, which is the worst
    // possible failure for a button people mash.
    const { run, gun, arm, press } = await setup()
    const GUN = await arm('deagle', 'hipR')
    press(Buttons.GRAB, FIRE_ONCE)
    run(COOLDOWN)
    press(Buttons.RELOAD)
    const first = gun(GUN).reload
    run(10)
    const after = gun(GUN).reload
    expect(after, 'the countdown did not advance').toBeLessThan(first)
    press(Buttons.RELOAD) // …and again, mid-reload
    expect(gun(GUN).reload, 'a second press restarted the countdown').toBeLessThan(after)
  })

  it('costs MORE when the gun is dry than when it is being topped up', async () => {
    // The whole point of the button: reload in a gap you chose and pay the
    // short one, or run the magazine to nothing and pay for the slide too.
    const { run, gun, arm, press } = await setup()
    const GUN = await arm('deagle', 'hipR')
    press(Buttons.GRAB, FIRE_ONCE)
    run(COOLDOWN)
    press(Buttons.RELOAD)
    const tactical = gun(GUN).reloadLen
    run(120) // let it finish

    for (let i = 0; i < 7; i++) {
      press(Buttons.GRAB, FIRE_ONCE)
      run(COOLDOWN)
    }
    expect(gun(GUN).reloadLen, 'the dry reload is not longer').toBeGreaterThan(tactical)
  })

  it('refuses to fire while it is reloading, and fires the moment it lands', async () => {
    const { run, gun, arm, press } = await setup()
    const GUN = await arm('deagle', 'hipR')
    press(Buttons.GRAB, FIRE_ONCE)
    run(COOLDOWN)
    const spent = gun(GUN).mag
    press(Buttons.RELOAD)
    run(20, { ...neutralInput(), buttons: Buttons.GRAB })
    expect(gun(GUN).mag, 'it fired mid-reload').toBe(spent)

    run(120) // the magazine lands
    expect(gun(GUN).mag).toBe(7)
    press(Buttons.GRAB, FIRE_ONCE)
    run(2)
    expect(gun(GUN).mag, 'it would not fire once loaded').toBeLessThan(7)
  })

  it('freezes a reload in flight when the gun is put away, and resumes on the draw', async () => {
    // Magazine progress is REAL — the same rule the auto-reload already had.
    // Stowing to buy back the second you owe would be a free cancel.
    const { run, gun, arm, press } = await setup()
    const GUN = await arm('deagle', 'hipR')
    press(Buttons.GRAB, FIRE_ONCE)
    run(COOLDOWN)
    press(Buttons.RELOAD)
    run(10)
    const stowedAt = gun(GUN).reload
    expect(stowedAt).toBeGreaterThan(0)

    press(Buttons.HOLSTER) // Q — into the hip
    run(40)
    expect(gun(GUN).reload, 'the countdown ran on in the holster').toBe(stowedAt)
    expect(gun(GUN).mag, 'it reloaded itself in the holster').toBeLessThan(7)

    press(Buttons.HOLSTER) // …and back out
    run(120)
    expect(gun(GUN).mag, 'the reload did not resume on the draw').toBe(7)
  })

  it('leaves the carry pose exactly where it found it', async () => {
    // The reload pose is a blend on the pin (`reloadW`), and the whole reason
    // it is guarded at zero is that the goldens read this pin. A gun that has
    // finished a reload must sit where a gun that never started one sits.
    //
    // The ROTATION is the strict half and it is asserted strictly: it is a
    // pure function of the wielder's yaw and the blend weights, so a reload
    // that leaves anything behind shows up in it exactly. The POSITION cannot
    // be — it is the pawn's own capsule centre plus an offset, and a standing
    // capsule keeps settling against the contact solver in the fifth decimal
    // forever. Asserting bit-equality there would be asserting that physics
    // is quiet, which it is not.
    const { run, gun, arm, press, bodyPose } = await setup()
    const GUN = await arm('deagle', 'hipR')
    run(30)
    const before = bodyPose(GUN)

    press(Buttons.GRAB, FIRE_ONCE)
    run(COOLDOWN)
    press(Buttons.RELOAD)
    run(140)
    expect(gun(GUN).reload, 'it had not finished').toBe(0)
    expect(gun(GUN).mag).toBe(7)
    run(30)
    const after = bodyPose(GUN)
    expect(after.slice(3), 'the pose did not come back').toEqual(before.slice(3))
    for (let i = 0; i < 3; i++) expect(after[i]).toBeCloseTo(before[i], 4)
  })

  it('carries the same verb on the rifle, at the rifle’s own cost', async () => {
    // One button, whichever gun is in your hands — and each gun owns what it
    // costs. The rifle is longer to swap and longer again when it is dry.
    const { run, gun, arm, press } = await setup()
    const RIFLE = await arm('rifle', 'back')
    press(Buttons.GRAB, FIRE_ONCE)
    run(COOLDOWN)
    expect(gun(RIFLE).mag).toBeLessThan(30)
    press(Buttons.RELOAD)
    expect(gun(RIFLE).reloadLen, 'the rifle is not slower than the pistol').toBeGreaterThan(66)
    run(140)
    expect(gun(RIFLE).mag, 'the rifle never reloaded').toBe(30)
  })
})
