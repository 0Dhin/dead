import { describe, expect, it } from 'vitest'
import { Registry, neutralInput } from '@schizo/engine'
import { STATE_SEND_INTERVAL_TICKS } from '@schizo/engine/net'
import { entities } from '../../engine/test/fixtures'
import { createHub, type HubConfig } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * THE CONTACT LANE (ADR 0031): between the 20 Hz snapshots, the hub streams
 * just the bodies players touch — other clients' pawns and possessed
 * entities — at PAWN_SEND_INTERVAL_TICKS (every tick). These pin who rides
 * it and who never does: the receiver's own pawn stays on the snapshot lane
 * (the predictor's cadence is unchanged), the world (a crate) never rides
 * it (hordes must not), a lone client gets no lane at all, and
 * `pawnRate: false` restores the pre-v9 snapshot-only wire.
 */

const MS = 1000 / 60

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const boot = async (over: Partial<HubConfig> = {}) => {
  const hub = await createHub({
    defs: entities,
    pawnDef: 'player',
    bootstrap: (s) => {
      s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
      s.spawn('crate', [3, 0.5, 6], [0, 0, 0, 1], 0)
    },
    log: () => {},
    ...over,
  })
  return hub
}

/** Packets at `m` whose entity list contains `id`, bucketed by whether the
 *  packet's tick is a snapshot tick or an off-tick. */
const countBy = (m: Mirror, id: number): { snap: number; off: number } => {
  let snap = 0
  let off = 0
  for (const pkt of m.pending) {
    if (!pkt.entities.some((e) => e.entityId === id)) continue
    if (pkt.tick % STATE_SEND_INTERVAL_TICKS === 0) snap++
    else off++
  }
  return { snap, off }
}

describe('the contact lane (ADR 0031)', () => {
  it('a remote pawn arrives every tick; your own pawn and the world stay at snapshot rate', async () => {
    const hub = await boot()
    const A = await Mirror.connect(hub, registry())
    const B = await Mirror.connect(hub, registry())
    B.applySnapshots = false // accumulate, so the test can read the wire
    let tick = 0
    const step = (): void => {
      tick++
      A.step(1)
      B.step(1)
      hub.pump(tick * MS)
    }
    for (let t = 0; t < 120; t++) step() // settle: spawns land, pawns drop
    expect(B.welcomed).toBe(true)

    // A walks (its pawn is awake and moving); B stands and watches the wire.
    A.setInput({ ...neutralInput(), move: [0, 0, 1] })
    B.pending = []
    const WINDOW = 60
    for (let t = 0; t < WINDOW; t++) step()

    let crateId = -1
    for (const ent of hub.world.entities.values()) if (ent.defName === 'crate') crateId = ent.id
    expect(crateId, 'the crate exists').toBeGreaterThan(0)

    const remote = countBy(B, A.pawnId)
    const own = countBy(B, B.pawnId)
    const crate = countBy(B, crateId)
    // The lane: A's pawn reaches B on (almost) every off-tick AND every
    // snapshot tick — ~60 Hz total against the old 20.
    expect(remote.snap + remote.off, "A's pawn arrives at ~tick rate").toBeGreaterThan(WINDOW * 0.8)
    expect(remote.off, 'most of it on the contact lane').toBeGreaterThan(WINDOW * 0.5)
    // B's own pawn: snapshots only — the predictor's reconcile cadence is
    // deliberately unchanged (its corrections already measure zero).
    expect(own.off, "B's own pawn never rides the contact lane").toBe(0)
    // The world never rides it: the lane must not become a second firehose.
    expect(crate.off, 'the crate never rides the contact lane').toBe(0)
    hub.stop()
  })

  it('a lone client gets no contact lane at all', async () => {
    const hub = await boot()
    const A = await Mirror.connect(hub, registry())
    A.applySnapshots = false
    let tick = 0
    for (let t = 0; t < 120; t++) {
      tick++
      A.step(1)
      hub.pump(tick * MS)
    }
    A.setInput({ ...neutralInput(), move: [0, 0, 1] })
    A.pending = []
    for (let t = 0; t < 60; t++) {
      tick++
      A.step(1)
      hub.pump(tick * MS)
    }
    for (const pkt of A.pending) {
      expect(pkt.tick % STATE_SEND_INTERVAL_TICKS, 'every packet is a snapshot-tick packet').toBe(0)
    }
    hub.stop()
  })

  it('pawnRate: false restores the snapshot-only wire', async () => {
    const hub = await boot({ pawnRate: false })
    const A = await Mirror.connect(hub, registry())
    const B = await Mirror.connect(hub, registry())
    B.applySnapshots = false
    let tick = 0
    const step = (): void => {
      tick++
      A.step(1)
      B.step(1)
      hub.pump(tick * MS)
    }
    for (let t = 0; t < 120; t++) step()
    A.setInput({ ...neutralInput(), move: [0, 0, 1] })
    B.pending = []
    for (let t = 0; t < 60; t++) step()
    const remote = countBy(B, A.pawnId)
    expect(remote.off, 'no off-tick packets when the lane is off').toBe(0)
    expect(remote.snap, 'the snapshot lane still carries the pawn').toBeGreaterThan(10)
    hub.stop()
  })
})
