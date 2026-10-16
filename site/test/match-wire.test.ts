import { describe, expect, it } from 'vitest'
import { encodeStatePacketFor } from '@schizo/engine/net'
import { createHub } from '@schizo/server'
import { matchHubConfig } from '../hub-config'

/**
 * WHAT AN IDLE MATCH COSTS ON THE WIRE (protocol v12).
 *
 * Measured live on akuma before the fix: an empty, zombie-free match sent
 * every client ~210 kB/s — 20 packets a second of ~9.4 kB, ~7.7 kB of each
 * the warehouse's 133 FIXED walls, floors and shelves, dragged on because two
 * motorised ceiling fans sit after them in the part list and the trims only
 * ever cut the tail. On a phone's link that is the difference between a
 * match and a stall. The fixed run is skipped now (`first`), and this pins it.
 */
describe('an idle match world on the wire', () => {
  it('streams the warehouse fans, not the warehouse', async () => {
    const hub = await createHub({ ...matchHubConfig({ persist: null }), log: () => {} })
    for (let t = 1; t <= 600; t++) hub.pump((t * 1000) / 60)
    const states = hub.world.collectOwnedStates()
    const wh = [...hub.world.entities.values()].find((e) => e.defName === 'warehouse')!
    const msg = states.find((s) => s.entityId === wh.id)!
    expect(msg, 'the fans keep it awake').toBeDefined()
    expect(msg.first ?? 0, 'the fixed lead is skipped').toBeGreaterThan(100)
    expect(msg.parts.length, 'only the moving tail ships').toBeLessThan(20)
    // The whole awake world in one packet — what every client is sent, 20×/s.
    const bytes = encodeStatePacketFor(0, hub.world.tick, states)!.length
    expect(bytes, `idle packet is ${bytes} B`).toBeLessThan(6000)
    hub.stop()
  }, 120_000)

  it('a LATE join is sent kilobytes, not the physics engine (the second-player crash)', async () => {
    // Measured on deadaxe.com AND akuma before the fix: the first player's
    // welcome went out at hub boot (829 B — the world was still pending
    // ops), the SECOND player's after it had run — a 28 MB Rapier snapshot,
    // 38 MB of JSON — and the Durable Object died with every socket on it.
    const hub = await createHub({ ...matchHubConfig({ persist: null }), log: () => {} })
    for (let t = 1; t <= 600; t++) hub.pump((t * 1000) / 60)
    const size = JSON.stringify(hub.world.exportStateLite()).length
    expect(size, `late welcome state is ${size} B`).toBeLessThan(1_000_000)
    hub.stop()
  }, 120_000)
})
