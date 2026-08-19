import { afterEach, describe, expect, it } from 'vitest'
import { PUPPET_LEAD_TICKS, Registry, type V3 } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * THE PUPPET LEAD (ADR 0039). A remote stream puppet plays prev→curr as
 * interpolation and holds at the newest sample, so it is ALWAYS behind the
 * truth — transit + jitter playout + up to a send interval (measured 150 ms
 * at 120 ms RTT). With `SimConfig.puppetLead` the replica biases the whole
 * body forward along its own measured slope, eased and root-rigid, clawing
 * part of that age back at zero wire cost.
 *
 * Pinned here at the mechanism level (loopback, so the age is just the
 * interpolation lag): a led watcher tracks a walking pawn measurably closer
 * to hub truth than an exact one, and — the part that was tried, shipped,
 * and reverted once already as raw extrapolation — WITHOUT introducing
 * per-tick yanks: the eased offset must keep the replica's motion at most a
 * whisker above the walker's own per-tick travel.
 *
 * What this deliberately does NOT claim: that it reads well. That is a
 * live-eyes question (RULES C2) — the dial is session.ts's to turn off.
 */

const MS = 1000 / 60

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

const hubs: Hub[] = []
afterEach(() => {
  for (const h of hubs.splice(0)) h.stop()
})

/** A walks in a straight line for `frames`; returns per-tick signed
 *  along-track error of B's replica vs hub truth (negative = behind), plus
 *  B-replica per-tick step sizes over the steady window. */
const run = async (lead: number): Promise<{ signed: number[]; steps: number[]; speed: number }> => {
  const hub = await createHub({
    defs,
    pawnDef: 'pawn',
    bootstrap: (s) => {
      s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
    },
    spawnPoint: (id: number): V3 => (id % 2 === 0 ? [0, 1, 0] : [6, 1, 0]),
    log: () => {},
  })
  hubs.push(hub)
  const a = await Mirror.connect(hub, registry())
  const b = await Mirror.connect(hub, registry())
  b.world.reconfigure({ puppetLead: lead })
  hub.pump(0)
  let tick = 0
  const step = (): void => {
    tick++
    a.step(1)
    b.step(1)
    hub.pump(tick * MS)
  }
  for (let i = 0; i < 150; i++) step()

  const pos = (w: { entities: Map<number, { partIds: Map<string, number> }>; bodies: Map<number, { rb: { translation(): { x: number; y: number; z: number } } }> }, id: number): V3 => {
    const t = w.bodies.get(w.entities.get(id)!.partIds.get('body')!)!.rb.translation()
    return [t.x, t.y, t.z]
  }

  a.setInput({ move: [0, 0, 1] })
  for (let i = 0; i < 120; i++) step() // reach steady walking + eased lead
  const signed: number[] = []
  const steps: number[] = []
  let prevB: V3 | null = null
  let prevHub: V3 | null = null
  let speedSum = 0
  for (let i = 0; i < 120; i++) {
    step()
    const hp = pos(hub.world as never, a.pawnId)
    const bp = pos(b.world as never, a.pawnId)
    if (prevHub) {
      const vx = hp[0] - prevHub[0]
      const vz = hp[2] - prevHub[2]
      const v = Math.hypot(vx, vz)
      speedSum += v
      if (v > 1e-4) {
        // Along-track: project the replica's offset onto the walk direction.
        signed.push(((bp[0] - hp[0]) * vx + (bp[2] - hp[2]) * vz) / v)
      }
    }
    if (prevB) steps.push(Math.hypot(bp[0] - prevB[0], bp[2] - prevB[2]))
    prevB = bp
    prevHub = hp
  }
  return { signed, steps, speed: speedSum / 120 }
}

const mean = (a: number[]): number => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length)

describe('the puppet lead (ADR 0039)', () => {
  it('a led replica tracks a walking remote pawn closer to truth, without yanks', async () => {
    const exact = await run(0)
    const led = await run(PUPPET_LEAD_TICKS)

    // Vacuity: the walker walked, and the exact replica is measurably BEHIND
    // — the age the lead exists to shave.
    expect(exact.speed, 'A actually walked').toBeGreaterThan(0.02)
    expect(mean(exact.signed), 'exact playback trails the truth').toBeLessThan(-0.05)

    // The lead closes most of that gap (loopback lag is ~2–3 ticks; the
    // 4-tick eased lead lands the replica near truth, possibly a hair past).
    expect(mean(led.signed), 'the led replica runs closer to truth').toBeGreaterThan(mean(exact.signed) + 0.03)
    expect(Math.abs(mean(led.signed)), 'and no further from it than exact was').toBeLessThanOrEqual(Math.abs(mean(exact.signed)) + 0.02)

    // No yanks: the reverted raw-extrapolation attempt snapped the overshoot
    // back on every late packet. The eased offset must keep per-tick motion
    // within a whisker of the walker's own stride.
    const worstStep = Math.max(...led.steps)
    expect(worstStep, 'motion stays continuous under the lead').toBeLessThan(exact.speed * 2.5 + 0.02)
  }, 120_000)
})
