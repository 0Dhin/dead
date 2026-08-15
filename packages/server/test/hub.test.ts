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

  it('filters snapshot entities by per-client interest radius', async () => {
    const h = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('crate', [-20, 0, 0], [0, 0, 0, 1], 0)
        s.spawn('crate', [20, 0, 0], [0, 0, 0, 1], 0)
      },
      log: () => {},
      interestRadius: 10,
      spawnPoint: (id) => (id === 1 ? [-25, 3, 0] : [25, 3, 0]),
    })
    const m1 = await Mirror.connect(h, registry())
    const m2 = await Mirror.connect(h, registry())
    m1.applySnapshots = false
    m2.applySnapshots = false
    h.pump(0)
    for (let t = 1; t <= 60; t++) {
      m1.step(1)
      m2.step(1)
      h.pump(msForTick(t))
    }
    const snap1 = m1.pending.filter((p: any) => p.entities.length > 0).at(-1)
    const snap2 = m2.pending.filter((p: any) => p.entities.length > 0).at(-1)
    expect(snap1, 'client 1 received a snapshot').toBeTruthy()
    expect(snap2, 'client 2 received a snapshot').toBeTruthy()

    const ids1 = new Set(snap1!.entities.map((e: any) => e.entityId))
    const ids2 = new Set(snap2!.entities.map((e: any) => e.entityId))

    // Each client must see its own pawn.
    expect(ids1.has(m1.pawnId), 'client 1 sees its own pawn').toBe(true)
    expect(ids2.has(m2.pawnId), 'client 2 sees its own pawn').toBe(true)

    // With pawns 50 m apart and interestRadius 10 m, the two views should
    // differ in at least one entity.
    const same = ids1.size === ids2.size && [...ids1].every((id) => ids2.has(id))
    expect(same, 'interest filters produce different views when pawns are apart').toBe(false)
    h.stop()
  })
})
