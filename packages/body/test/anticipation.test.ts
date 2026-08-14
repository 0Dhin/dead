import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, box, defineEntity, neutralInput, qIdent, type OpEnvelope } from '@schizo/engine'
import type { DollState } from '../src'

/**
 * Anticipation (ADR 0008 + ragdoll.md §11): a heavy dynamic body closing fast
 * raises the brace BEFORE contact — measured, arms rise with the threat still
 * metres out — while traffic-speed and crate-mass bodies never do. The tone
 * reveal is asserted too: it is what makes the physical brace DRAWN.
 */

const PAWN = 2
const SLAB = 4

const mk = async (heavy: boolean): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  registry.register('slab', defineEntity({
    parts: { body: { geometry: box(1.8, 1.4, 0.8), density: heavy ? 400 : 10, friction: 0.5, color: 0x777777 } },
  }))
  const world = await SimWorld.create({ registry, seed: 17, localClient: 1 })
  world.setInput(1, neutralInput())
  world.step([
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
    { seq: 4, op: { t: 'spawn', id: SLAB, def: 'slab', pos: [0, 0.75, -6], rot: qIdent(), owner: 0 } },
  ] as OpEnvelope[])
  for (let t = 0; t < 60; t++) world.step()
  return world
}

/** Drive the slab at the pawn; report the gap at which the brace crossed 0.3
 *  (−1 = never) and the arm tone floor (the render reveal). */
async function approach(heavy: boolean, speed: number): Promise<{ gapAtBrace: number; toneFloor: number }> {
  const world = await mk(heavy)
  const ent = world.entities.get(PAWN)!
  const slab = world.entities.get(SLAB)!
  const d = () => (ent.state as unknown as { doll: DollState & { braceT: number } }).doll
  let gapAtBrace = -1
  let toneFloor = 1
  for (let t = 0; t < 90; t++) {
    world.step()
    slab.ctx.part('body').setVelocity([0, 0, speed]) // a driven car, not a coasting box
    const sp = world.bodies.get(slab.partIds.get('body')!)!.currPos
    const pp = world.bodies.get(ent.partIds.get('body')!)!.currPos
    const gap = Math.hypot(sp[0] - pp[0], sp[2] - pp[2])
    if (gap < 0.8) break // the anticipation window is over at contact
    toneFloor = Math.min(toneFloor, d().tone.armL)
    if (gapAtBrace < 0 && d().braceT > 0.3) gapAtBrace = gap
  }
  return { gapAtBrace, toneFloor }
}

describe('the anticipation brace', () => {
  it('a vehicle-class body closing fast raises the arms metres BEFORE contact', async () => {
    const r = await approach(true, 8)
    // Measured 4.69 m at 8 m/s (≈ THREAT_TTC × speed + the contact allowance).
    expect(r.gapAtBrace, `braced at ${r.gapAtBrace.toFixed(2)} m out`).toBeGreaterThan(2.5)
    // …and the reveal makes it drawn: the arm tone caps toward 0.45.
    expect(r.toneFloor).toBeLessThan(0.6)
  }, 60_000)

  it('traffic-speed never braces; crate-mass never braces', async () => {
    const slow = await approach(true, 2) // below THREAT_CLOSING
    expect(slow.gapAtBrace).toBe(-1)
    expect(slow.toneFloor).toBe(1)
    const light = await approach(false, 8) // below THREAT_MASS
    expect(light.gapAtBrace).toBe(-1)
    expect(light.toneFloor).toBe(1)
  }, 120_000)
})
