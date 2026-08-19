import { describe, expect, it } from 'vitest'
import { Registry, TICK_RATE } from '@schizo/engine'
import { OP_STAMP_MARGIN_TICKS, decodeServerMsg } from '@schizo/engine/net'
import { entities } from '../../engine/test/fixtures'
import { createHub, type Hub } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * THE OP MARGIN TRACKS NEED, NOT FEAR (ADR 0038). The ratchet this replaced
 * widened on any squeezed slack report and decayed 0.5 t/s only while EVERY
 * fresh report beat a fixed comfort bar — a conjunction a real lobby almost
 * never satisfied, so the margin parked wherever its first bad second put it
 * (measured: 13–15 ticks forever on a 3×20 ms LAN lobby, the 24-tick cap for
 * the whole life of a mixed one). The controller now moves toward the largest
 * fresh NEED (margin − slack + target headroom): up immediately, down at a
 * bounded slew — so a lobby's margin follows what its clients measure rather
 * than what its worst second feared.
 *
 * Measured the only honest way: through op stamps on the wire, not a peek at
 * the variable. The margin IS `execTick − hub tick` on the op it stamps.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

/** Wrap hub.connection BEFORE anyone joins: record every op broadcast to the
 *  FIRST connection, with the hub tick at the send — margin = exec − tick. */
const tapMargins = (hub: Hub): Array<{ t: string; margin: number }> => {
  const seen: Array<{ t: string; margin: number }> = []
  let lane = 0
  const orig = hub.connection.bind(hub)
  ;(hub as { connection: Hub['connection'] }).connection = (send, close) => {
    const mine = lane++
    return orig((data) => {
      if (mine === 0 && typeof data === 'string') {
        const m = decodeServerMsg(data)
        if (m.t === 'op') seen.push({ t: m.op.op.t, margin: m.op.execTick - hub.world.tick })
      }
      send(data)
    }, close)
  }
  return seen
}

describe('the adaptive op margin (ADR 0038)', () => {
  it('widens fast on a squeezed report, then decays to measured need — not to a parked ratchet', async () => {
    const hub = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
      },
      log: () => {},
    })
    const ops = tapMargins(hub)
    const m = await Mirror.connect(hub, registry())
    expect(m.welcomed).toBe(true)

    // Settle: join ops land, the clock starts.
    let tick = 0
    const advanceSec = (pingSlack: number | null): void => {
      // ~1.1 s of hub time per call, one slack report inside it — the ping
      // cadence a real session keeps, so freshness (5 s) always holds.
      if (pingSlack !== null) m.send({ t: 'ping', sent: tick, opSlack: pingSlack })
      for (let i = 0; i < 66; i++) {
        tick++
        m.step(1)
        hub.pump(msForTick(tick))
      }
    }
    advanceSec(null)

    /** Stamp one spawn op and read the margin it paid. */
    const marginNow = (): number => {
      ops.length = 0
      m.send({ t: 'reqSpawn', def: 'crate', pos: [4, 1, 4], rot: [0, 0, 0, 1] })
      hub.pump(msForTick(tick)) // deliver + broadcast within the same pump window
      const op = ops.find((o) => o.t === 'spawn')
      expect(op, 'the spawn op was broadcast').toBeDefined()
      return op!.margin
    }

    expect(marginNow(), 'a fresh hub stamps at the floor').toBeLessThanOrEqual(OP_STAMP_MARGIN_TICKS + 1)

    // FAST ATTACK: one report 5 ticks late (slack −5) must widen at once —
    // by (LO − slack) = 8, to ~14.
    advanceSec(-5)
    const widened = marginNow()
    expect(widened, 'a late-op report widens immediately').toBeGreaterThanOrEqual(12)

    // DECAY TO NEED: the client now reports a comfortable 10 ticks of slack
    // every second. Need = margin − 10 + 4 shrinks with the margin itself,
    // so the controller walks down ~2 t/s to the floor — NOT parked at 14.
    // (The old ratchet fed this same sequence decayed 0.5 t/s and was still
    // ≥ 11 six seconds later; a report of 8 or less would have parked it
    // forever.)
    for (let s = 0; s < 6; s++) advanceSec(10)
    const settled = marginNow()
    expect(settled, 'the margin returned to need within seconds').toBeLessThanOrEqual(9)
    expect(settled, 'and never dipped under the floor').toBeGreaterThanOrEqual(OP_STAMP_MARGIN_TICKS)
    hub.stop()
  })
})
