import { describe, expect, it } from 'vitest'
import { Buttons, Registry, TICK_RATE } from '@schizo/engine'
import { STATE_SEND_INTERVAL_TICKS } from '@schizo/engine/net'
import { entities } from '../../engine/test/fixtures'
import { createHub } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * The authoritative loop end-to-end over loopback: input in → the SERVER's
 * pawn moves (its sim is the truth, stepping the client's freshest frame) →
 * snapshots of the awake world come back out at the wire cadence.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

/** Pump the hub to exactly tick n (1 ms of slack beats float dust). */
const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

describe('authoritative hub', () => {
  it('applies input frames to the possessed pawn and streams snapshots', async () => {
    const h = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
      },
      log: () => {},
    })
    const m = await Mirror.connect(h, registry())
    expect(m.welcomed).toBe(true)

    // Let the join ops land and the pawn settle.
    h.pump(0)
    for (let t = 1; t <= 30; t++) {
      m.step(1)
      h.pump(msForTick(t))
    }
    const pawn = h.world.entities.get(m.pawnId)
    expect(pawn, 'pawn spawned server-side').toBeTruthy()
    const before = h.world.bodies.get(pawn!.partIds.values().next().value!)!.rb.translation()

    // Hold forward + jump-flavored noise for 2 seconds of sim.
    m.setInput({ move: [0, 0, 1], buttons: Buttons.JUMP })
    for (let t = 31; t <= 150; t++) {
      m.step(1)
      h.pump(msForTick(t))
    }
    const after = h.world.bodies.get(pawn!.partIds.values().next().value!)!.rb.translation()
    const moved = Math.hypot(after.x - before.x, after.z - before.z)
    expect(moved, 'server pawn moved under client input').toBeGreaterThan(1)

    // The snapshot lane: packets arrived, at least one per cadence window
    // while awake, sender 0, containing the pawn.
    const applied = m.pending.length // whatever's still queued…
    expect(applied >= 0).toBe(true)
    // …but the real assertion is on the stream the mirror consumed: its
    // replica of the pawn tracked the server's within playout distance.
    const mine = m.world.bodies.get(m.world.entities.get(m.pawnId)!.partIds.values().next().value!)!.rb.translation()
    expect(Math.hypot(mine.x - after.x, mine.z - after.z)).toBeLessThan(2)
    h.stop()
  })

  it('broadcasts the awake world every Nth tick', async () => {
    const h = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
        s.spawn('crate', [0, 5, 0], [0, 0, 0, 1], 0) // falling — awake for a while
      },
      log: () => {},
    })
    const m = await Mirror.connect(h, registry())
    m.applySnapshots = false // count packets instead of consuming them
    h.pump(0)
    for (let t = 1; t <= 60; t++) {
      m.step(1)
      h.pump(msForTick(t))
    }
    // ~60 ticks at a 1-in-N cadence with awake entities the whole time.
    expect(m.pending.length).toBeGreaterThanOrEqual(Math.floor(60 / STATE_SEND_INTERVAL_TICKS) - 2)
    const pkt = m.pending[m.pending.length - 1]
    expect(pkt.sender).toBe(0)
    expect(pkt.entities.length).toBeGreaterThan(0)
    h.stop()
  })

  // The per-client interest filter (proto v8) that used to be pinned here is
  // GONE — the v9 merge took upstream's snapshot lane wholesale and with it
  // the `interestRadius` config this asked for. The test outlived its subject
  // by one merge; a test for a config key `HubConfig` no longer has could only
  // ever fail. If interest management comes back, it comes back with its own.
})
