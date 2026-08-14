import { describe, expect, it } from 'vitest'
import { Registry } from '@schizo/engine'
import { ENGINE_VERSION, PROTOCOL_VERSION, encodeMsg } from '@schizo/engine/net'
import { entities } from '../../engine/test/fixtures'
import { createHub, type Hub } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * The hello door (invariant 5): protocol, engine, and world-content skew
 * refuse AT THE DOOR with a reason — a mismatched pair would join happily
 * and then genuinely diverge, which is strictly worse.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const hub = (worldHash?: string): Promise<Hub> =>
  createHub({ defs: entities, pawnDef: 'player', worldHash, log: () => {} })

describe('the hello door', () => {
  it('welcomes a matching client with the world and its pawn ops', async () => {
    const h = await hub('abc123')
    const m = await Mirror.connect(h, registry(), { world: 'abc123' })
    expect(m.welcomed).toBe(true)
    expect(m.clientId).toBeGreaterThan(0)
    expect(m.pawnId).toBeGreaterThan(0)
    expect(h.clientCount()).toBe(1)
    h.stop()
  })

  it('refuses a protocol mismatch', async () => {
    const h = await hub()
    const errors: string[] = []
    let closed = false
    const conn = h.connection(
      (d) => {
        if (typeof d === 'string') errors.push(d)
      },
      () => {
        closed = true
      },
    )
    conn.message(encodeMsg({ t: 'hello', version: PROTOCOL_VERSION + 1, engine: ENGINE_VERSION }))
    expect(errors.join()).toContain('protocol mismatch')
    expect(closed).toBe(true)
    expect(h.clientCount()).toBe(0)
    h.stop()
  })

  it('refuses an engine mismatch', async () => {
    const h = await hub()
    const errors: string[] = []
    const conn = h.connection((d) => {
      if (typeof d === 'string') errors.push(d)
    }, () => {})
    conn.message(encodeMsg({ t: 'hello', version: PROTOCOL_VERSION, engine: '0.0.0-else' }))
    expect(errors.join()).toContain('engine mismatch')
    h.stop()
  })

  it('refuses a world-content mismatch, passes a hashless client', async () => {
    const h = await hub('abc123')
    const refused = await Mirror.connect(h, registry(), { world: 'def456' })
    expect(refused.welcomed).toBe(false)
    expect(refused.errors.join()).toContain('world content mismatch')
    // Additive gate: a client that carries no hash (custom embedding) passes.
    const hashless = await Mirror.connect(h, registry())
    expect(hashless.welcomed).toBe(true)
    h.stop()
  })
})
