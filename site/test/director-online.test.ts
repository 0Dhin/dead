import { afterEach, describe, expect, it } from 'vitest'
import { Registry, TICK_RATE, qIdent, type SpawnSubmitter } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * The SPAWN route, end-to-end on the wire, with the Director driving it. Its
 * siblings are pinned (`zombie-online.test.ts`: the hit route, the detach
 * route) and this one was not — and every one of those wires has a history of
 * existing client-side only, green in every offline test, and silently
 * no-oping online. The Director is hub-driven, so its `ctx.spawn` runs
 * SERVER-side and must come back to every client as a sequenced spawn op:
 * same bodies, same ids, same order, or replicas fork.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

/** A small population target: enough to need multiple spawn bursts, small
 *  enough that the whole test is a few seconds of simulated time. */
const TARGET = 6

const bootstrap = (s: SpawnSubmitter): void => {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
  s.spawn('director', [0, 0, 0], qIdent(), 0, { target: TARGET })
}

const hubs: Hub[] = []
afterEach(() => {
  for (const h of hubs.splice(0)) h.stop()
})

describe('the director (hub-driven, online)', () => {
  it('the hub claims it, its spawns replicate with identical ids, the caps hold', async () => {
    const hub = await createHub({
      defs,
      bootstrap,
      pawnDef: 'pawn',
      worldHash: 'test',
      spawnPoint: () => [0, 3, 0],
      log: () => {},
    })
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

    const zombiesOf = (w: { entities: Map<number, { defName: string; id: number }> }): number[] =>
      [...w.entities.values()].filter((e) => e.defName === 'zombie').map((e) => e.id).sort((a, b) => a - b)

    // The claim scan runs every 30 ticks; give it one pass, then poll for the
    // population to arrive (spawnPeriod 6 × spawnBurst 2, plus the relaxed
    // spot-search pass while the flow field is still empty).
    advance(40)
    const director = [...hub.world.entities.values()].find((e) => e.defName === 'director')
    expect(director, 'the director exists on the hub').toBeDefined()
    expect(director!.authHolder, 'and the hub claimed it (hubDriven)').toBe(0)

    for (let i = 0; i < 20 && zombiesOf(hub.world).length === 0; i++) advance(30)
    expect(zombiesOf(hub.world).length, 'the hub-side script spawned a horde').toBeGreaterThan(0)

    // Let the population settle to its calm-state fill, then compare worlds.
    advance(300)
    const hubIds = zombiesOf(hub.world)
    const mirrorIds = zombiesOf(m.world)
    expect(mirrorIds, 'the client grew the SAME horde — ids and all').toEqual(hubIds)
    // The hard cap holds online exactly as it does offline; with nobody
    // pressed the director feeds the relaxed valley, never the full target.
    expect(hubIds.length, 'never past the hard cap').toBeLessThanOrEqual(TARGET)
    expect(hubIds.length, 'and the calm-state fill actually arrived').toBeGreaterThanOrEqual(
      Math.round(TARGET * 0.55),
    )
  }, 60_000)
})
