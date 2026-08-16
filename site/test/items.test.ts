import { describe, expect, it } from 'vitest'
import { Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

/**
 * THE ITEM VERBS (ADR 0021) — one gesture per idea, the same for every kind of
 * thing you can be holding.
 *
 * What the pawn could do before this: equip whatever the interact ray hit,
 * stow it, and draw back whatever the slot scan found first. What it could not
 * do at all, and each of these is a whole verb rather than a rough edge:
 *
 *  · CHOOSE. With a pistol on the hip and a rifle on the sling, `holster`
 *    takes `lastGearSlot` or the first key in `PLAYER_SLOTS` — the player got
 *    whichever the object order handed them, with no way to ask again.
 *  · TAKE SOMETHING OFF. `requestGear(slot, null)` existed and nothing called
 *    it. A pack went on and stayed on for the rest of the session.
 *  · PUT SOMETHING DOWN. The only way to part with a weapon was to THROW it.
 *
 * These run against DEAD's own content (a deagle, a rifle), because the point
 * is the game's four item classes sharing one vocabulary — not that a function
 * returns a value.
 */

const setup = async () => {
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const seq = new LocalSequencer()
  const world: SimWorld = await SimWorld.create({
    registry,
    seed: 3,
    localClient: 1,
    // The offline gear mirror, verbatim from createApp: one place validates,
    // and the gear op is what actually moves an item between slot and hand.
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
  /** One tick of a slot request, then let the gear ops land. A slot press is a
   *  TAP in the real scheme, so holding it for many ticks would be wrong. */
  const askSlot = (slot: number): void => {
    run(1, { ...neutralInput(), slot })
    run(12)
  }
  const st = () => world.entities.get(pawn)!.state as Record<string, unknown>
  const gearOf = () => world.entities.get(pawn)!.gear
  const weaponId = (): number | null => (st().weapon as { entityId: number } | null)?.entityId ?? null
  const posOf = (id: number): [number, number, number] => {
    const e = world.entities.get(id)!
    const t = world.bodies.get(e.partIds.get('body')!)!.rb.translation()
    return [t.x, t.y, t.z]
  }
  /** The pitch that points the pawn's eye at `id`, yaw 0 (forward is -Z).
   *  Computed from where things ACTUALLY settled — a hardcoded angle makes a
   *  pick-up test about fixture geometry instead of about the pick-up. */
  const lookAt = (id: number): number => {
    const [, py, pz] = posOf(pawn)
    const [, ty, tz] = posOf(id)
    return Math.atan2(ty - (py + 0.76), Math.abs(tz - pz)) // EYE_HEIGHT 0.76
  }
  return { world, seq, pawn, run, askSlot, st, gearOf, weaponId, lookAt }
}

describe('a slot is the unit, and one verb works it', () => {
  it('draws a chosen slot, puts it back, and swaps between two', async () => {
    const { pawn, seq, run, askSlot, gearOf, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    const RIFLE = seq.spawn('rifle', [-2, 0.5, 0], qIdent(), 0)
    run(120) // settle

    // Both stowed: pistol on a hip, rifle across the back.
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    seq.submit({ t: 'gear', id: pawn, slot: 'sling', item: RIFLE })
    run(10)
    expect(gearOf().hipR).toBe(GUN)
    expect(gearOf().sling).toBe(RIFLE)

    // Slot 1 is the first key in PLAYER_SLOTS — the hip. Asking for it puts
    // that gun in your hands, and the slot is now empty because the item is
    // in exactly one place at a time.
    askSlot(1)
    expect(weaponId(), 'slot 1 did not reach the hand').toBe(GUN)
    expect(gearOf().hipR).toBeUndefined()

    // THE CHOICE, which is the verb that did not exist: with a pistol already
    // in hand, ask for the rifle and get the rifle — not "whatever the scan
    // finds first", which was the pistol you are already holding.
    askSlot(3) // sling
    expect(weaponId(), 'asking for the rifle gave something else').toBe(RIFLE)
    // …and the pistol went back to its own slot rather than onto the floor.
    // A swap is a swap; losing a weapon to a keypress is never the answer to
    // "give me the other one".
    expect(gearOf().hipR, 'the held pistol was dropped instead of stowed').toBe(GUN)

    // Pressing the slot you are already holding is the way back — the toggle
    // is what makes one key per slot enough for the whole belt.
    askSlot(3)
    expect(weaponId()).toBeNull()
    expect(gearOf().sling).toBe(RIFLE)
  })

  it('cycles to the next occupied slot, which is all a pad can ask for', async () => {
    // A controller has no digit row and one spare button, so `-1` means "the
    // next one that has something in it". Resolved in the sim because only the
    // sim knows what is worn — a client that guessed would disagree with the
    // hub the first time a pickup was in flight.
    const { pawn, seq, run, askSlot, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    const RIFLE = seq.spawn('rifle', [-2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    seq.submit({ t: 'gear', id: pawn, slot: 'sling', item: RIFLE })
    run(10)

    askSlot(-1)
    const first = weaponId()
    expect(first, 'the cycle drew nothing').not.toBeNull()
    askSlot(-1)
    const second = weaponId()
    expect(second, 'the cycle stuck on one item').not.toBe(first)
    expect([GUN, RIFLE], 'the cycle produced something that was not in a slot').toContain(second)
  })

  it('acts ONCE however long the key is held', async () => {
    // `InputFrame.slot` is a LEVEL, not an event — the wire carries a level
    // for the same reason `buttons` does, so a one-frame pulse cannot be lost
    // when the hub steps between two client frames. Which means the SIM has to
    // find the edge, exactly as it already does for LIGHT and HOLSTER.
    //
    // Without that, holding the key oscillates: draw on one tick, stow on the
    // next (the item is now in hand, so the toggle branch fires), draw again —
    // sixty times a second, for as long as a finger rests on a digit.
    const { pawn, seq, run, gearOf, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    // A realistic press: ~200 ms of held key, which is 12 ticks.
    run(12, { ...neutralInput(), slot: 1 })
    run(12)
    expect(weaponId(), 'a held slot key did not settle on drawn').toBe(GUN)
    expect(gearOf().hipR, 'the gun bounced back into its slot').toBeUndefined()
  })

  it('puts what you are holding INTO an empty slot you name', async () => {
    // The other half of "that slot ↔ my hands", and the reason the toggle
    // needs no separate branch: pressing the slot you are already holding IS
    // this case, because the item came out of it and left it empty.
    const { pawn, seq, run, askSlot, gearOf, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    askSlot(1)
    expect(weaponId()).toBe(GUN)
    askSlot(2) // hipL — empty, and a pistol fits a hip
    expect(weaponId(), 'the gun stayed in hand').toBeNull()
    expect(gearOf().hipL, 'it did not land in the slot the player named').toBe(GUN)
  })

  it('refuses a slot the item does not fit, rather than choosing another', async () => {
    // The player named a slot. Quietly putting the rifle somewhere else would
    // be a different answer to a different question.
    const { pawn, seq, run, askSlot, gearOf, weaponId } = await setup()
    const RIFLE = seq.spawn('rifle', [-2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'sling', item: RIFLE })
    run(10)
    askSlot(3) // sling → into the hands
    expect(weaponId()).toBe(RIFLE)
    askSlot(1) // hipR — empty, but a longgun does not fit a hip
    expect(weaponId(), 'the rifle went somewhere it does not fit').toBe(RIFLE)
    expect(gearOf().hipR).toBeUndefined()
  })

  it('does nothing for an empty slot with empty hands', async () => {
    const { seq, run, askSlot, weaponId } = await setup()
    seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    run(120)
    askSlot(2)
    expect(weaponId()).toBeNull()
  })
})

describe('putting a thing down', () => {
  it('drops what is in hand, and leaves it where the hand was', async () => {
    const { pawn, world, seq, run, askSlot, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    askSlot(1)
    expect(weaponId()).toBe(GUN)

    const gunPos = (): [number, number, number] => {
      const e = world.entities.get(GUN)!
      const t = world.bodies.get(e.partIds.get('body')!)!.rb.translation()
      return [t.x, t.y, t.z]
    }
    const held = gunPos()
    run(1, { ...neutralInput(), buttons: Buttons.DROP })
    run(30)
    expect(weaponId(), 'the drop did not let go').toBeNull()

    // It fell, rather than vanishing into a slot or teleporting away: still
    // near where the hand was, and now lower than it.
    const down = gunPos()
    expect(down[1], 'the gun did not fall').toBeLessThan(held[1])
    expect(Math.hypot(down[0] - held[0], down[2] - held[2]), 'it landed somewhere else').toBeLessThan(2)
  })

  it('does not immediately pick it back up', async () => {
    // The trap this guards: `runWield`'s draw fires on a held AIM, so without
    // a lockout the same frame's input re-draws what you just set down and the
    // item looks glued to your hand.
    const { pawn, seq, run, askSlot, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    askSlot(1)
    run(1, { ...neutralInput(), buttons: Buttons.DROP | Buttons.AIM })
    run(10, { ...neutralInput(), buttons: Buttons.AIM })
    expect(weaponId(), 'the gun jumped back into my hand').toBeNull()
  })
})

describe('carrying more than one gun', () => {
  it('HOLSTERS the gun in your hand when you pick another one up', async () => {
    // The bug this whole pass is about. `runInteract` assigned
    // `st.weapon = hit.ref` and stopped — no gear op, no pin — so the weapon
    // already in your hands stopped being pinned and fell on the floor behind
    // you. Walking over a rifle while carrying a pistol cost you the pistol,
    // silently, and the only way to find out was to go looking for it.
    const { pawn, world, seq, run, weaponId, lookAt } = await setup()
    const GUN = seq.spawn('deagle', [0, 0.5, -1.2], qIdent(), 0)
    const RIFLE = seq.spawn('rifle', [0, 0.5, -1.6], qIdent(), 0)
    run(120)

    // Take the pistol, then look at the rifle and take that.
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    run(1, { ...neutralInput(), slot: 1 })
    run(12)
    expect(weaponId(), 'setup: not holding the pistol').toBe(GUN)

    // E, aimed at the rifle wherever it actually settled. Computed rather
    // than guessed: a hardcoded pitch makes the test about the geometry of
    // this fixture instead of about the pick-up.
    run(1, { ...neutralInput(), buttons: Buttons.INTERACT, pitch: lookAt(RIFLE) })
    run(20)

    expect(weaponId(), 'the rifle did not reach the hand').toBe(RIFLE)
    expect(world.entities.get(pawn)!.gear.hipR, 'the pistol was dropped, not holstered').toBe(GUN)
  })

  it('refuses the pick-up rather than dropping a weapon it cannot stow', async () => {
    // Both hips full and a pistol in hand: there is nowhere for it to go, so
    // the new gun stays on the floor. Keeping what you have beats leaving it
    // on the ground behind you — a refusal is recoverable and a drop is not.
    const { pawn, world, seq, run, weaponId, lookAt } = await setup()
    const A = seq.spawn('deagle', [0, 0.5, -1.2], qIdent(), 0)
    const B = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    const C = seq.spawn('deagle', [-2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: B })
    seq.submit({ t: 'gear', id: pawn, slot: 'hipL', item: C })
    run(10)
    // A third pistol in hand, both hips taken.
    ;(world.entities.get(pawn)!.state as Record<string, unknown>).weapon = { entityId: A, part: 'body' }
    run(10)
    const before = weaponId()
    run(1, { ...neutralInput(), buttons: Buttons.INTERACT, pitch: lookAt(A) })
    run(10)
    expect(weaponId(), 'it swapped when it had nowhere to put the old one').toBe(before)
  })

  it('turns the flashlight off when you holster', async () => {
    // The switch used to survive the holster, which was invisible — the beam
    // is gated on being wielded — right up until you drew the gun again and it
    // came out lit. `WielderCtx.stow` is what tells the item (ADR 0023).
    const { pawn, world, seq, run, weaponId } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    run(1, { ...neutralInput(), slot: 1 })
    run(12)
    run(1, { ...neutralInput(), buttons: Buttons.LIGHT })
    run(6)
    const lit = () => (world.entities.get(GUN)!.state as { light: boolean }).light
    expect(lit(), 'setup: the light never came on').toBe(true)

    // Q — the ordinary holster.
    run(1, { ...neutralInput(), buttons: Buttons.HOLSTER })
    run(20)
    expect(weaponId(), 'the holster did not land').toBeNull()
    expect(lit(), 'the gun is on the belt with its torch still on').toBe(false)
  })

  it('leaves the light alone while it is in your hands', async () => {
    // The switch is still a switch: only PUTTING IT AWAY turns it off, and
    // walking around with a light on is the whole point of having one.
    const { pawn, world, seq, run } = await setup()
    const GUN = seq.spawn('deagle', [2, 0.5, 0], qIdent(), 0)
    run(120)
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: GUN })
    run(10)
    run(1, { ...neutralInput(), slot: 1 })
    run(12)
    run(1, { ...neutralInput(), buttons: Buttons.LIGHT })
    run(60)
    expect((world.entities.get(GUN)!.state as { light: boolean }).light).toBe(true)
  })
})
