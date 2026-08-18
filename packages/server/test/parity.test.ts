import { describe, expect, it } from 'vitest'
import { Buttons, Registry, TICK_RATE } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { createHub } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * PREDICTION EXACTNESS — the determinism spine over the new wire. In
 * zero-latency lockstep (loopback delivers ops and input synchronously,
 * both sides apply the same frame at the same tick), the client's
 * predicted world and the server's authoritative world must stay
 * BIT-IDENTICAL — snapshots never consumed, `world.hash()` equal at every
 * checkpoint. This is what makes reconciliation exact when the network is
 * quiet: the predictor's delta is zero by construction, not by tolerance.
 *
 * ## The SCOPE of what this proves (RULES D5, [ADR 0032](../../../docs/decisions/0032-the-doll-is-not-on-the-wire.md))
 *
 * Parity here is claimed for the OP AND INPUT LANES, which is why every case
 * below sets `applySnapshots = false`. It is deliberately not a claim about
 * every world a replica can hold.
 *
 * Under `HubConfig.trimPose` the hub stops streaming a pawn's doll parts while
 * nothing can read them, and the replica CARRIES those parts at their last
 * streamed pose. `world.hash()` digests every body, so a trimmed replica and
 * the hub hash differently for that pawn **by construction** — not as a bug,
 * and not as something this suite would catch. These tests run snapshots-off,
 * so the trim never engages and they are unaffected either way.
 *
 * Written down here rather than left to be discovered: the failure mode of a
 * narrowed invariant is somebody reading this file, concluding hashes match
 * everywhere, and hunting a "desync" that the design already accounts for.
 * `site/test/pose-trim.test.ts` is what pins the trim's own behaviour.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

describe('prediction exactness (lockstep parity)', () => {
  it('client and server worlds stay hash-identical without snapshots', async () => {
    const h = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
        s.spawn('crate', [2, 0.6, 2], [0, 0, 0, 1], 0)
        s.spawn('crate', [-2, 0.6, 3], [0, 0, 0, 1], 0)
      },
      log: () => {},
    })
    const m = await Mirror.connect(h, registry())
    m.applySnapshots = false // the op + input lanes alone must carry parity
    h.pump(0)

    // Interesting inputs: walk arcs that shove crates around (island takes,
    // claims, grabs would ride the same lanes).
    const phases: Array<{ until: number; move: [number, number, number]; buttons: number }> = [
      { until: 120, move: [0, 0, 1], buttons: 0 },
      { until: 240, move: [1, 0, 0.5], buttons: Buttons.JUMP },
      { until: 360, move: [-1, 0, 1], buttons: 0 },
      { until: 480, move: [0, 0, 0], buttons: 0 }, // settle back to rest
    ]
    let tick = 0
    for (const ph of phases) {
      m.setInput({ move: ph.move, buttons: ph.buttons })
      while (tick < ph.until) {
        tick++
        m.step(1) // sends the frame for `tick`, then steps the mirror
        h.pump(msForTick(tick)) // server steps the same tick with that frame
        expect(h.world.tick, 'lockstep drift').toBe(m.world.tick)
        if (tick % 60 === 0) {
          expect(m.world.hash(), `divergence at tick ${tick}`).toBe(h.world.hash())
        }
      }
    }
    expect(m.world.hash()).toBe(h.world.hash())
    h.stop()
  }, 120_000)
})

describe('input-tick exactness (the buffered input lane)', () => {
  it('parity holds with PER-TICK-CHANGING inputs and the hub pumped in bursts', async () => {
    // The live failure this pins: mouse-look changes the input frame every
    // tick, and the hub used to apply whatever frame arrived LAST to every
    // tick it stepped — one frame smeared across a whole burst, prediction
    // diverging on every turn, the mover rubber-banding at snapshot rate
    // while an idle player (identical frames every tick) stayed pristine.
    // With frames buffered by stamped tick, a client whose yaw ramps every
    // single tick must stay hash-identical through 3-tick hub bursts.
    const h = await createHub({
      defs: entities,
      pawnDef: 'player',
      bootstrap: (s) => {
        s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
        s.spawn('crate', [2, 0.6, 2], [0, 0, 0, 1], 0)
      },
      log: () => {},
    })
    const m = await Mirror.connect(h, registry())
    m.applySnapshots = false
    h.pump(0)

    let tick = 0
    for (let burst = 0; burst < 160; burst++) {
      // Three mirror ticks, each with a DIFFERENT frame (yaw sweep + walk),
      // before the hub pumps once and steps all three at once.
      for (let i = 0; i < 3; i++) {
        tick++
        m.setInput({ move: [0, 0, 1], yaw: tick * 0.02, buttons: tick % 90 === 0 ? Buttons.JUMP : 0 })
        m.step(1)
      }
      h.pump(msForTick(tick))
      expect(h.world.tick, 'burst lockstep drift').toBe(m.world.tick)
      if (tick % 60 === 0) {
        expect(m.world.hash(), `divergence at tick ${tick}`).toBe(h.world.hash())
      }
    }
    expect(m.world.hash()).toBe(h.world.hash())
  })
})
