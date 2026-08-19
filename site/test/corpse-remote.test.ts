import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnimFlags, Registry, type V3 } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'
import { zombieFade } from '../../content/creatures/kit.view'
import { CORPSE_LINGER, FADE_TICKS } from '../../content/creatures/corpse'

/**
 * A CORPSE DISSOLVES ON EVERY REPLICA (ADR 0040). Script state never rides
 * the state lane, so in a match every client's copy of a zombie holds its
 * spawn defaults forever — health 100, gone 0 — and the fade driver's
 * script-clocked branches were dead code there: corpses stayed solid until
 * the despawn op popped them, and two players over the same body watched
 * different things. The fix is the derive discipline (RULES S4): the dying
 * brain levels AnimFlags.DEAD, which DOES ride the lane, and the view runs
 * the same fade curves off a local clock keyed on first observation.
 *
 * Pinned end-to-end: kill on the hub, read the flag off the WATCHING
 * replica, drive the view's fade fn against that replica's entity.
 */

const MS = 1000 / 60

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

const hubs: Hub[] = []
afterEach(() => {
  for (const h of hubs.splice(0)) h.stop()
  vi.restoreAllMocks()
})

describe('the replica-side corpse (ADR 0040)', () => {
  it('DEAD reaches the watcher, and the derived fade dissolves the body on its clock', async () => {
    const hub = await createHub({
      defs,
      pawnDef: 'pawn',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
        s.spawn('zombie', [3, 1, -6], [0, 0, 0, 1], 0)
      },
      spawnPoint: (): V3 => [0, 1, 0],
      log: () => {},
    })
    hubs.push(hub)
    const a = await Mirror.connect(hub, registry())
    const b = await Mirror.connect(hub, registry())
    hub.pump(0)
    let tick = 0
    const step = (n = 1): void => {
      for (let i = 0; i < n; i++) {
        tick++
        a.step(1)
        b.step(1)
        hub.pump(tick * MS)
      }
    }
    step(120)
    const zid = [...hub.world.entities.values()].find((e) => e.defName === 'zombie')!.id
    const zp = hub.world.bodies.get(hub.world.entities.get(zid)!.partIds.values().next().value!)!

    // Kill it through the real lane (two sequenced 60s), source bound to A.
    for (let s = 0; s < 2; s++) {
      a.send({
        t: 'reqHit',
        target: zid,
        part: '',
        point: [zp.currPos[0], zp.currPos[1], zp.currPos[2]],
        dir: [0, 0, 1],
        amount: 60,
        impulse: 5,
        kind: 'bullet',
        source: a.pawnId,
      })
      step(30)
    }
    step(120) // the corpse lands, DEAD streams with the tumble

    expect((hub.world.entities.get(zid)!.state as { health: number }).health, 'dead on the hub').toBe(0)
    const entB = b.world.entities.get(zid)!
    expect(entB.animFlags & AnimFlags.DEAD, "DEAD reached the watcher's replica").not.toBe(0)
    // The replica's own script state is frozen at spawn defaults — the very
    // condition that killed the old fade, and the signature the derived
    // path keys on.
    expect((entB.state as { health: number }).health, 'replica script state is frozen (by design)').toBe(100)

    // The derived fade: first call arms the clock (still inside the linger),
    // then the same call fades once the clock passes CORPSE_LINGER. The
    // clock is wall time, so the test owns the wall.
    const t0 = 100_000
    const now = vi.spyOn(performance, 'now').mockReturnValue(t0)
    expect(zombieFade(entB), 'solid through the linger').toBeNull()
    // Half-faded: linger + half the fade, converted from ticks to ms.
    now.mockReturnValue(t0 + ((CORPSE_LINGER + FADE_TICKS / 2) / 60) * 1000)
    const fade = zombieFade(entB)
    expect(fade, 'the corpse is dissolving on the replica').not.toBeNull()
    expect(typeof fade, 'per-bone map (allOthers covers the whole body)').toBe('object')
    const values = Object.values(fade as Record<string, number>)
    expect(values.length, 'every bone got a value').toBeGreaterThan(5)
    for (const v of values) {
      expect(v).toBeGreaterThan(0)
      expect(v).toBeLessThan(1)
    }
  }, 120_000)
})
