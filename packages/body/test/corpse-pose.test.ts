import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, qRotate, type OpEnvelope, type V3 } from '@schizo/engine'
import type { PlayerState } from '../src'

/**
 * The corpse and the long lie-down read as a BODY, not a glitch: the arms
 * settle along the ground in the SPRAWL, never pointing at the sky. The
 * user-visible failure this pins against was arms sticking STRAIGHT UP
 * (sky ≈ +1) out of a settled or dead body — the DEAD drain used to relax
 * toward the standing REST pose, and the settle beat parked whatever the
 * tumble left. Measured after the sprawl work: every arm ≤ |0.21|.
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
  for (let t = 0; t < 60; t++) world.step()
  return world
}

/** How skyward an arm points: the world-Y of its local −Y (down-the-limb)
 *  axis. +1 = sticking straight up, the exact complaint. */
const armSky = (world: SimWorld, side: string): number => {
  const ent = world.entities.get(PAWN)!
  const rec = world.bodies.get(ent.partIds.get(`arm${side}`)!)!
  return qRotate([rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3]], [0, -1, 0])[1]
}

describe('the sprawl (corpse + settled arm pose)', () => {
  it('a corpse\'s arms lie along the ground, supine and prone', async () => {
    for (const [dir, pt] of [
      [[0, 0, 1], [0, 0.35, 0.3]], // knocked backward → supine
      [[0, 0, -1], [0, 0.35, -0.3]], // knocked forward → prone
    ] as [V3, V3][]) {
      const world = await mk()
      const ent = world.entities.get(PAWN)!
      const st = ent.state as unknown as PlayerState
      const c = world.bodies.get(ent.partIds.get('body')!)!.currPos
      ent.ctx.part('body').setVelocity([dir[0] * 10, 1, dir[2] * 10])
      world.step([{ seq: 900, op: {
        t: 'hit', target: PAWN, part: 'body',
        point: [c[0] + pt[0], c[1] + pt[1], c[2] + pt[2]], dir, amount: 500, impulse: 20, kind: 'bullet', source: 99,
      } }])
      for (let t = 0; t < 200; t++) world.step()
      expect(st.health).toBe(0)
      expect(Math.abs(armSky(world, 'L')), 'armL flat').toBeLessThan(0.4)
      expect(Math.abs(armSky(world, 'R')), 'armR flat').toBeLessThan(0.4)
    }
  }, 120_000)

  it('an ALIVE body lying settled (no rise intent) keeps its arms down too', async () => {
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    ent.ctx.part('body').setVelocity([0, 0.5, 14])
    for (let t = 0; t < 150; t++) world.step() // settle; nobody asks to rise
    expect(Math.abs(armSky(world, 'L')), 'armL flat').toBeLessThan(0.4)
    expect(Math.abs(armSky(world, 'R')), 'armR flat').toBeLessThan(0.4)
  }, 120_000)
})
