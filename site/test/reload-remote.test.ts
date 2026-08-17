import { describe, expect, it } from 'vitest'
import { Buttons, Registry, neutralInput, type V3 } from '@schizo/engine'
import { createHub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs as liveDefs } from '../manifest.sim'
import { WeaponFlags } from '../../content/weapons/kit'

/**
 * A TEAMMATE'S RELOAD IS VISIBLE NOW (ADR 0031). It was audible (the action
 * lane carries the mag click) and invisible: the reload pose weight is a
 * pure function of the magazine countdown, which is script state, which
 * never rides the wire — so the watching replica's derive path posed the
 * carry, forever. The holder now streams a RELOAD level on the gun's own
 * animFlags, `WielderCtx.itemFlags` hands it to the derive path, and the
 * eased weight swings the remote gun into the reload and back.
 *
 * Driven through the REAL online route: A auto-picks a spawned deagle
 * (empty hands), fires a round, presses R; B watches the whole thing over
 * the wire and its copy of the gun must move.
 */

const MS = 1000 / 60

const liveRegistry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(liveDefs)) r.register(name, def)
  return r
}

describe('remote reload visibility', () => {
  it("B sees A's gun swing into the reload pose and back", async () => {
    const hub = await createHub({
      defs: liveDefs,
      pawnDef: 'pawn',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
      },
      log: () => {},
    })
    const A = await Mirror.connect(hub, liveRegistry())
    const B = await Mirror.connect(hub, liveRegistry())
    hub.pump(0)
    let tick = 0
    const step = (n = 1): void => {
      for (let i = 0; i < n; i++) {
        tick++
        A.step(1)
        B.step(1)
        hub.pump(tick * MS)
      }
    }
    step(120) // settle: pawns land

    // Drop a deagle at A's feet; empty hands auto-take it (ADR 0026).
    const aRec = hub.world.bodies.get(hub.world.entities.get(A.pawnId)!.partIds.values().next().value!)!
    const at: V3 = [aRec.currPos[0], aRec.currPos[1] + 0.3, aRec.currPos[2]]
    A.send({ t: 'reqSpawn', def: 'deagle', pos: at, rot: [0, 0, 0, 1] })
    step(90) // op margin + pickup + draw sweep

    let gunId = -1
    for (const ent of hub.world.entities.values()) if (ent.defName === 'deagle') gunId = ent.id
    expect(gunId, 'the deagle exists').toBeGreaterThan(0)
    // Vacuity guard: the auto-pickup actually put it in A's hands, AS B
    // SEES IT — B's wieldPairs is exactly what B's derive path keys on
    // (the hub's own pairs are empty by construction: authoritative
    // effectiveHolder answers 0, and no pawn is owned by client 0).
    let wielded = false
    for (const pair of B.world.wieldPairs().values()) {
      if (pair.pawn.id === A.pawnId && pair.weapon.id === gunId) wielded = true
    }
    expect(wielded, "A wields it on B's replica (auto-pickup + claim)").toBe(true)

    // Fire one round (GRAB edge), so the magazine is short and R has work.
    A.setInput({ ...neutralInput(), buttons: Buttons.GRAB })
    step(2)
    A.setInput(neutralInput())
    step(30)

    /** The gun's pose relative to A's capsule, in B's world — the carry
     *  baseline the reload must visibly leave. */
    const relOnB = (): V3 => {
      const gun = B.world.bodies.get(B.world.entities.get(gunId)!.partIds.values().next().value!)!
      const pawn = B.world.bodies.get(B.world.entities.get(A.pawnId)!.partIds.values().next().value!)!
      return [
        gun.currPos[0] - pawn.currPos[0],
        gun.currPos[1] - pawn.currPos[1],
        gun.currPos[2] - pawn.currPos[2],
      ]
    }
    const carry = relOnB()

    // R: the early reload.
    A.setInput({ ...neutralInput(), buttons: Buttons.RELOAD })
    step(2)
    A.setInput(neutralInput())

    // Mid-reload (deagle: 66 ticks), B's copy of the gun: the replicated
    // flag is up, the derive weight followed it, and the pose visibly left
    // the carry.
    step(30)
    const bGun = B.world.entities.get(gunId)!
    expect(bGun.animFlags & WeaponFlags.RELOAD, "the RELOAD flag reached B's replica").not.toBe(0)
    const w = bGun.state.remoteReloadW
    expect(typeof w === 'number' && w > 0.5, `the derive weight followed it (${String(w)})`).toBe(true)
    const mid = relOnB()
    const moved = Math.hypot(mid[0] - carry[0], mid[1] - carry[1], mid[2] - carry[2])
    expect(moved, 'the remote gun visibly left the carry pose (m)').toBeGreaterThan(0.02)

    // Reload done: flag clears, the weight decays, the gun returns to carry.
    step(90)
    const after = B.world.entities.get(gunId)!
    expect(after.animFlags & WeaponFlags.RELOAD, 'the flag cleared').toBe(0)
    const w2 = after.state.remoteReloadW
    expect(typeof w2 === 'number' && w2 < 0.1, `the weight decayed (${String(w2)})`).toBe(true)
    const back = relOnB()
    const returned = Math.hypot(back[0] - carry[0], back[1] - carry[1], back[2] - carry[2])
    expect(returned, 'the remote gun returned to the carry pose (m)').toBeLessThan(0.05)
  })
})
