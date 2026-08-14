import { describe, expect, it } from 'vitest'
import { Registry, TICK_RATE } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { createHub } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * The join/leave matrix: a second client sees the first's pawn through the
 * op lane; a leaver's pawn despawns everywhere; a silent client is swept
 * by the timeout.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

describe('join / leave', () => {
  it('peers see each other spawn and despawn', async () => {
    const h = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
      },
      log: () => {},
    })
    const a = await Mirror.connect(h, registry())
    h.pump(0)
    let tick = 0
    const advance = (n: number): void => {
      for (let i = 0; i < n; i++) {
        tick++
        a.step(1)
        b?.step(1)
        h.pump(msForTick(tick))
      }
    }
    let b: Mirror | null = null
    advance(10)
    b = await Mirror.connect(h, registry())
    expect(b.welcomed).toBe(true)
    advance(10)

    // B's world has A's pawn (came in the welcome snapshot or the op lane).
    expect(b.world.entities.get(a.pawnId), "A's pawn on B").toBeTruthy()
    // A's world has B's pawn (op lane only — A joined first).
    expect(a.world.entities.get(b.pawnId), "B's pawn on A").toBeTruthy()

    // A leaves: its pawn despawns on the server and on B.
    a.disconnect()
    advance(10)
    expect(h.world.entities.get(a.pawnId)).toBeUndefined()
    expect(b.world.entities.get(a.pawnId), "A's pawn gone on B").toBeUndefined()
    expect(h.clientCount()).toBe(1)
    h.stop()
  })

  it('sweeps a silent client after the timeout', async () => {
    const h = await createHub({ defs: entities, pawnDef: 'player', log: () => {} })
    const m = await Mirror.connect(h, registry())
    expect(m.welcomed).toBe(true)
    h.pump(0)
    expect(h.clientCount()).toBe(1)
    // 12 s of pumps with no client messages → timeout sweep drops it.
    for (let s = 1; s <= 12; s++) h.pump(s * 1000)
    expect(h.clientCount()).toBe(0)
    expect(h.world.entities.get(m.pawnId), 'pawn cleaned up').toBeUndefined()
    h.stop()
  })
})
