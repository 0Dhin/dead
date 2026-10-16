import { describe, expect, it } from 'vitest'
import { Buttons, Registry, TICK_RATE, qIdent } from '@schizo/engine'
import { createHub } from '@schizo/server'
import { Mirror } from '../../packages/server/src/testkit'
import { WeaponFlags } from '../../content/weapons/kit'
import { defs } from '../manifest.sim'

/**
 * A TEAMMATE'S GUN (protocol v12, `heldAnim`).
 *
 * The reported bug: "when shooting guns he don't even point out the gun and
 * hold correctly". A held gun's script runs on its holder only, so the anim
 * lane it writes — POINT on hip-fire, RELOAD, the fire one-shot every remote
 * recoil, muzzle flash and tracer key off — never left the holder's phone,
 * and the hub streamed a gun frozen at flags 0. Measured before the fix: the
 * hub's rifle sat at flags 0 / seq 0 through aim, fire, hip-fire and reload.
 */

const reg = () => {
  const r = new Registry()
  for (const [n, d] of Object.entries(defs)) r.register(n, d)
  return r
}
const ms = (n: number) => (n * 1000) / TICK_RATE + 1

describe("another player's view of a held gun", () => {
  it('sees it point, fire and reload', async () => {
    const hub = await createHub({
      defs,
      pawnDef: 'pawn',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], qIdent(), 0)
        s.spawn('rifle', [0, 0.3, 0.6], qIdent(), 0) // under A — auto-pickup
      },
      spawnPoint: (id) => (id === 1 ? [0, 1.2, 0] : [4, 1.2, 0]),
      log: () => {},
    })
    const a = await Mirror.connect(hub, reg())
    const b = await Mirror.connect(hub, reg())
    hub.pump(0)
    let t = 0
    const adv = (n: number) => {
      for (let i = 0; i < n; i++) {
        t++
        a.step(1)
        b.step(1)
        hub.pump(ms(t))
      }
    }
    adv(120)
    const rifle = [...b.world.entities.values()].find((e) => e.defName === 'rifle')!
    const pair = [...b.world.wieldPairs().values()].find((p) => p.pawn.id === a.pawnId)
    expect(pair?.weapon.id, 'B pairs the rifle with A').toBe(rifle.id)

    const seq0 = rifle.animActionSeq
    a.setInput({ buttons: Buttons.GRAB, pitch: -0.1 }) // hip-fire
    adv(20)
    expect(rifle.animFlags & WeaponFlags.POINT, 'B sees the point stance').not.toBe(0)
    expect(rifle.animActionSeq, 'B sees the shots (recoil, flash, tracer)').not.toBe(seq0)

    a.setInput({ buttons: Buttons.RELOAD })
    adv(3)
    a.setInput({})
    adv(20)
    expect(rifle.animFlags & WeaponFlags.RELOAD, 'B sees the reload').not.toBe(0)
    hub.stop()
  }, 120_000)
})
