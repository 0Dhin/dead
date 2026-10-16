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
})
