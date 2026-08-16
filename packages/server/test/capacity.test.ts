import { describe, expect, it } from 'vitest'
import { Registry } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { createHub, type Hub } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * The capacity door (docs/RULES.md N4's fourth reason). dead runs 1-6 player
 * co-op, and the seventh player has to be told so rather than admitted into a
 * lobby the game was not sized for.
 *
 * It is the only door that refuses a client who did nothing wrong, so what is
 * pinned here is as much about the shape of the refusal as the count: a
 * MESSAGE, at the door, before a pawn exists — and a seat that comes back
 * when somebody leaves.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const hub = (maxClients?: number): Promise<Hub> =>
  createHub({ defs: entities, pawnDef: 'player', maxClients, log: () => {} })

describe('the capacity door', () => {
  it('admits exactly maxClients and refuses the next with a reason', async () => {
    const h = await hub(3)
    for (let i = 0; i < 3; i++) {
      const m = await Mirror.connect(h, registry())
      expect(m.welcomed).toBe(true)
    }
    expect(h.clientCount()).toBe(3)

    const overflow = await Mirror.connect(h, registry())
    expect(overflow.welcomed).toBe(false)
    expect(overflow.errors.join()).toContain('match full (3/3)')
    expect(overflow.closed).toBe(true)
    // Refused AT THE DOOR: no client, and so no pawn spawned into the world
    // for somebody who is not in the match.
    expect(overflow.pawnId).toBe(-1)
    expect(h.clientCount()).toBe(3)
    h.stop()
  })

  it('frees the seat when somebody leaves', async () => {
    const h = await hub(2)
    const first = await Mirror.connect(h, registry())
    await Mirror.connect(h, registry())
    expect((await Mirror.connect(h, registry())).welcomed).toBe(false)

    first.disconnect()
    expect(h.clientCount()).toBe(1)
    expect((await Mirror.connect(h, registry())).welcomed).toBe(true)
    h.stop()
  })

  it('is unbounded when unset — the kit does not know what game it hosts', async () => {
    const h = await hub()
    for (let i = 0; i < 8; i++) expect((await Mirror.connect(h, registry())).welcomed).toBe(true)
    expect(h.clientCount()).toBe(8)
    h.stop()
  })
})
