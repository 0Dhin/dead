import { afterEach, describe, expect, it } from 'vitest'
import { Registry, TICK_RATE, qIdent, type SpawnSubmitter } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * The hub-driven lane, end-to-end on the NEW wire (schizo ADR 0013): the wisp is
 * claimed holder 0 by the hub, its script runs SERVER-side (seeking the
 * nearest pawn), and its motion reaches the client through the snapshot
 * stream with zero client-side special-casing. The solo behavior twin
 * lives in wisp.test.ts.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

/** Test-local scene: the curated world no longer carries a wisp (the 2026-08-11
 *  sweep — the zombies are the population now), but the wisp REMAINS the
 *  hub-driven lane's proof entity, so this e2e stages its own. The seeking
 *  target is the connected client's own pawn (golden-angle spawn near origin). */
const bootstrap = (s: SpawnSubmitter): void => {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
  s.spawn('wisp', [-2, 1.4, 4], qIdent(), 0)
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

const hubs: Hub[] = []
afterEach(() => {
  for (const h of hubs.splice(0)) h.stop()
})

describe('wisp (hub-driven, online)', () => {
  it('the hub claims it, drives it toward the player, and streams it', async () => {
    const hub = await createHub({ defs, bootstrap, pawnDef: 'pawn', worldHash: 'test', log: () => {} })
    hubs.push(hub)
    const m = await Mirror.connect(hub, registry(), { world: 'test' })
    expect(m.welcomed).toBe(true)

    hub.pump(0)
    let tick = 0
    const advance = (n: number): void => {
      for (let i = 0; i < n; i++) {
        tick++
        m.step(1)
        hub.pump(msForTick(tick))
      }
    }
    advance(60) // bootstrap ops + the pawn spawn land

    const wispId = [...hub.world.entities.values()].find((e) => e.defName === 'wisp')?.id ?? 0
    expect(wispId, 'wisp bootstrapped hub-side').toBeGreaterThan(0)

    // The 30-tick scan claims holder 0, and the claim op replicates.
    advance(60)
    expect(hub.world.entities.get(wispId)!.authHolder, 'hub holds the wisp').toBe(0)
    expect(m.world.entities.get(wispId)!.authHolder, 'the claim replicated').toBe(0)

    // Server-side seeking: the wisp closes on its NEAREST pawn.
    const nearestPawnDist = (): number => {
      const w = hub.world.bodies.get(hub.world.entities.get(wispId)!.partIds.get('body')!)!.rb.translation()
      let best = Infinity
      for (const ent of hub.world.entities.values()) {
        if (ent.defName !== 'pawn') continue
        const p = hub.world.bodies.get(ent.partIds.get('body')!)!.rb.translation()
        best = Math.min(best, Math.hypot(p.x - w.x, p.z - w.z))
      }
      return best
    }
    const d0 = nearestPawnDist()
    for (let i = 0; i < 20 && nearestPawnDist() > 2.6; i++) advance(60)
    expect(nearestPawnDist(), `wisp closed from ${d0.toFixed(1)}m`).toBeLessThanOrEqual(2.6)

    // The stream reached the client: its copy tracks the hub's.
    const mine = m.world.bodies.get(m.world.entities.get(wispId)!.partIds.get('body')!)!.rb.translation()
    const theirs = hub.world.bodies.get(hub.world.entities.get(wispId)!.partIds.get('body')!)!.rb.translation()
    expect(Math.hypot(mine.x - theirs.x, mine.y - theirs.y, mine.z - theirs.z)).toBeLessThan(1.5)
  }, 60_000)
})
