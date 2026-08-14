import { describe, expect, it } from 'vitest'
import { riseIntent, registerAll } from './fixtures'
import { Registry, SimWorld, box, defineEntity, neutralInput, qIdent, type OpEnvelope, type V3 } from '@schizo/engine'
import type { DollState, PlayerState } from '../src'

/**
 * Get-up MOTION quality (docs/getup.md §14), beside getup-quality.test.ts's
 * structural suite: full uprightness at hand-back, pelvis peak speed
 * (violence), height reversals (rocking), rise-phase foot skate, and — the
 * §14 fix — that a rise never trips its own interrupt and re-runs (the
 * visible stutter-loop a wall knockdown produced). Tolerances are
 * physics-sized ceilings on measured values, not byte pins.
 */

const PAWN = 2

const mk = async (wall: boolean): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  registry.register('wall', defineEntity({
    parts: { body: { geometry: box(3, 2.4, 0.3), fixed: true, friction: 0.7, color: 0x888888 } },
  }))
  const world = await SimWorld.create({ registry, seed: 17, localClient: 1 })
  world.setInput(1, neutralInput())
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ]
  if (wall) ops.push({ seq: 4, op: { t: 'spawn', id: 5, def: 'wall', pos: [0, 1.2, 0.8], rot: qIdent(), owner: 0 } })
  world.step(ops)
  for (let t = 0; t < 60; t++) world.step()
  return world
}

interface Report {
  /** Each ENTRY/RISE segment as `E:<clip>` / `R:<clip>`, in order. */
  trace: string[]
  handed: number
  up: number
  peak: number
  rocks: number
  skate: number
  /** ENTRY/RISE segments — a clean get-up has at most one of each; more means
   *  a rise tripped its own interrupt and the whole thing re-ran. */
  segments: number
}

async function knockAndRise(vel: V3, wall: boolean): Promise<Report> {
  const world = await mk(wall)
  const ent = world.entities.get(PAWN)!
  const st = ent.state as unknown as PlayerState
  const d = (): DollState => st.doll
  const at = (n: string): V3 => {
    const rec = world.bodies.get(ent.partIds.get(n)!)!
    return [rec.currPos[0], rec.currPos[1], rec.currPos[2]]
  }
  ent.ctx.part('body').setVelocity(vel)
  let handed = -1
  let peak = 0
  let rocks = 0
  let skate = 0
  let segments = 0
  const trace: string[] = []
  let prevPh = -1
  let prevP: V3 | null = null
  let lastPy = -1
  let lastDir = 0
  let prevFL: V3 | null = null
  let prevFR: V3 | null = null
  for (let t = 0; t < 900; t++) {
    riseIntent(world, st as never)
    world.step()
    const ph = d().bh.phase
    if ((ph === 3 || ph === 4) && prevPh !== ph) {
      segments++
      trace.push(`${ph === 3 ? 'E' : 'R'}:${d().bh.clip}@${t}`)
    }
    if (ph !== 3 && ph !== 4) {
      prevP = null
      lastPy = -1
      lastDir = 0
      prevFL = null
      prevFR = null
    } else if (d().mode === 1) {
      const p = at('pelvis')
      if (prevP) peak = Math.max(peak, Math.hypot(p[0] - prevP[0], p[1] - prevP[1], p[2] - prevP[2]) * 60)
      prevP = p
      if (lastPy >= 0) {
        const dir = p[1] > lastPy + 0.004 ? 1 : p[1] < lastPy - 0.004 ? -1 : lastDir
        if (dir !== 0 && lastDir !== 0 && dir !== lastDir) rocks++
        lastDir = dir
      }
      lastPy = p[1]
      if (ph === 4) {
        const fl = at('footL')
        const fr = at('footR')
        if (prevFL) skate += Math.hypot(fl[0] - prevFL[0], fl[2] - prevFL[2])
        if (prevFR) skate += Math.hypot(fr[0] - prevFR[0], fr[2] - prevFR[2])
        prevFL = fl
        prevFR = fr
      }
    }
    prevPh = ph
    if (d().mode === 0 && t > 30) { handed = t; break }
  }
  const tq = world.bodies.get(ent.partIds.get('torso')!)!.currRot
  return { handed, up: 1 - 2 * (tq[0] * tq[0] + tq[2] * tq[2]), peak, rocks, skate, segments, trace }
}

describe('get-up quality', () => {
  it('the supine route: fully upright, no rocking, feet still', async () => {
    const r = await knockAndRise([0, 1, 14], false)
    expect(r.handed, 'stood').toBeGreaterThan(0)
    expect(r.up).toBeGreaterThan(0.97)
    // 1 here, 2 on the side route: the seated rise's fold-forward weight
    // transfer legitimately dips the pelvis once before the drive, so one
    // reversal is the clip's signature, not a wobble. ≥3 is oscillation.
    expect(r.rocks).toBeLessThanOrEqual(2)
    expect(r.peak, 'a rise, not a launch').toBeLessThan(3)
    // 0.93 (≈0.46 per foot): heels squaring during the rise, nudged up by the
    // settle arm-beat re-posing the tangle the entry starts from. The §7
    // disaster this metric guards was 1.15 PER FOOT of visible dragging; the
    // ceiling holds the regression class, not the current decimal.
    expect(r.skate, 'the reference route barely skates').toBeLessThan(1.1)
    expect(r.segments).toBeLessThanOrEqual(2)
  }, 120_000)

  it('the side route: fully upright, no rocking', async () => {
    const r = await knockAndRise([0, 2, -14], false)
    expect(r.handed).toBeGreaterThan(0)
    expect(r.up).toBeGreaterThan(0.97)
    expect(r.rocks).toBeLessThanOrEqual(2) // one weight-transfer dip — see above
    expect(r.peak).toBeLessThan(3)
    // The known open item (getup.md §14): the side entry hands the shared
    // rise a slightly worse stance and the feet square up during it —
    // measured 0.92 total across both feet. Ceiling so it cannot creep.
    expect(r.skate).toBeLessThan(1.2)
    expect(r.segments).toBeLessThanOrEqual(2)
  }, 120_000)

  it('knocked into a wall: ONE clean get-up, never the stutter-loop', async () => {
    // The §14 fix. Before the posture gate, this landing slumped into a deep
    // forward crouch that classified UPRIGHT, skipped the organizing entry,
    // rose from the tangle, tripped its own interrupt at 4.5 m/s, collapsed,
    // and re-ran the whole get-up — 390 ticks and a visible stutter. Now: one
    // route, 298 ticks, peak 1.9.
    const r = await knockAndRise([0, 1, 13], true)
    expect(r.handed, 'stood').toBeGreaterThan(0)
    // 232 after the retimed exits + deviation interrupt (was 394); the failed
    // first attempt this guards ran 490+ with a visible collapse between.
    expect(r.handed, 'no failed first attempt').toBeLessThan(350)
    expect(r.up).toBeGreaterThan(0.97)
    // 1.68 now — the deviation interrupt no longer needs a raw-speed margin
    // wide enough to excuse contact pops, and the retimed drive stays on
    // path even beside the wall. The re-run failure shape is caught by the
    // segments assert below regardless.
    expect(r.peak, 'no interrupt-grade sustained spike').toBeLessThan(2.8)
    expect(r.segments, `one entry + one rise, no re-run (${r.trace.join(' ')})`).toBeLessThanOrEqual(2)
  }, 120_000)
})
