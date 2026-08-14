import { describe, expect, it } from 'vitest'
import { riseIntent, registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope, type V3 } from '@schizo/engine'

/**
 * The vehicle band's crash entry (combat-feel 3/5): a Δv-class jolt must
 * ROTATE the body over — legs leave first, torso lags, over the bonnet —
 * instead of bulldozing every part sideways in formation. The leg sweep
 * redistributes momentum (never adds it) and the scoop breaks the soles'
 * friction so the pivot can happen at all.
 */

const PAWN = 2

const mk = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 17, localClient: 1 })
  world.setInput(1, neutralInput())
  world.step([
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 1.2, 0], rot: qIdent(), owner: 1 } },
    { seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } },
  ] as OpEnvelope[])
  for (let t = 0; t < 90; t++) world.step()
  return world
}

describe('the crash leg sweep', () => {
  it('a crash-class jolt pivots the body over instead of bulldozing it', async () => {
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    const at = (n: string): V3 => {
      const rec = world.bodies.get(ent.partIds.get(n)!)!
      return [rec.currPos[0], rec.currPos[1], rec.currPos[2]]
    }
    const head0 = at('head')
    const foot0 = at('footL')
    // The car hit: a hard +x velocity this tick — next tick's Δv detector
    // reads a crash-class jolt and enters RAGDOLL with it.
    ent.ctx.part('body').setVelocity([14, 0.5, 0])
    let maxLead = -Infinity
    let upMin = 1
    for (let t = 0; t < 45; t++) {
      riseIntent(world, ent.state as never)
      world.step()
      const h = at('head')
      const f = at('footL')
      maxLead = Math.max(maxLead, f[0] - foot0[0] - (h[0] - head0[0]))
      const tr = world.bodies.get(ent.partIds.get('torso')!)!
      const q = tr.currRot
      upMin = Math.min(upMin, 1 - 2 * (q[0] * q[0] + q[2] * q[2]))
    }
    // Measured: feet-lead −0.09 → +0.10 and torso upY floor +0.08 → −0.31
    // with the sweep. The signs are the claim — legs leave FIRST, and the
    // torso rotates PAST horizontal rather than crumpling upright.
    expect(maxLead, 'the legs leave first').toBeGreaterThan(0.02)
    expect(upMin, 'the torso rotates past horizontal — over, not bulldozed').toBeLessThan(-0.1)
  }, 60_000)
})
