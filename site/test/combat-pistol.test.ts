import { describe, expect, it } from 'vitest'
import { Buttons, LocalSequencer, Registry, SimWorld, neutralInput, qIdent } from '@schizo/engine'
import { defs } from '../manifest.sim'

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
  const gun = (id: number) =>
    world.entities.get(id)!.state as unknown as { mag: number; reload: number; reloadLen: number }
  const arm = (def: string, slot: string): number => {
    const id = seq.spawn(def, [2, 0.5, 0], qIdent(), 0)
    run(60)
    seq.submit({ t: 'gear', id: pawn, slot, item: id })
    run(4)
    run(1, { ...neutralInput(), buttons: Buttons.HOLSTER })
    run(30)
    return id
  }
  const press = (bit: number, ticks = 1): void => {
    run(ticks, { ...neutralInput(), buttons: bit })
    run(1)
  }
  return { gun, arm, press, run }
}

describe('combat-pistol magazine', () => {
  it('holds 15 and spends one on a trigger press', async () => {
    const { gun, arm, press, run } = await setup()
    const GUN = arm('combat-pistol', 'hipR')
    expect(gun(GUN).mag).toBe(15)
    press(Buttons.GRAB, 1)
    run(15)
    expect(gun(GUN).mag).toBe(14)
  })

  it('R on a part-spent mag starts a 110-tick reload and lands 15', async () => {
    const { gun, arm, press, run } = await setup()
    const GUN = arm('combat-pistol', 'hipR')
    press(Buttons.GRAB, 1)
    run(15)
    press(Buttons.RELOAD)
    expect(gun(GUN).reloadLen).toBe(110)
    run(140)
    expect(gun(GUN).mag).toBe(15)
    expect(gun(GUN).reload).toBe(0)
  })
})
