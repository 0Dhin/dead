import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope, type V3 } from '@schizo/engine'

/**
 * THE LEASH — a doll stays one body.
 *
 * Thirteen parts held by twelve joints come apart under a hard enough
 * impulse: the solver cannot resolve that much energy inside its iteration
 * budget, a joint separates, and nothing in the doll ever pulls it back.
 * Measured before the leash, a horde being run down by the truck: a forearm
 * **151 m from its own pelvis**, and because the drawn bone blends toward the
 * doll (ADR 0006) that is a forearm hanging in mid-air a street away from the
 * body it belongs to. Players reported it as "floating zombie limbs".
 *
 * The bar here is deliberately generous — this pins the CATASTROPHE, not the
 * feel. A sprawling ragdoll is allowed to stretch; a limb is not allowed to
 * leave.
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

const PARTS = [
  'armL', 'armR', 'foreArmL', 'foreArmR', 'head', 'torso',
  'thighL', 'thighR', 'shinL', 'shinR', 'footL', 'footR',
]

/** Furthest any part strays from its own pelvis over the run. */
const worstReach = (world: SimWorld, ticks: number): { dist: number; part: string } => {
  const ent = world.entities.get(PAWN)!
  let dist = 0
  let part = ''
  for (let t = 0; t < ticks; t++) {
    world.step()
    const pv = world.bodies.get(ent.partIds.get('pelvis')!)!.rb.translation()
    for (const n of PARTS) {
      const id = ent.partIds.get(n)
      if (id === undefined) continue
      const p = world.bodies.get(id)!.rb.translation()
      const d = Math.hypot(p.x - pv.x, p.y - pv.y, p.z - pv.z)
      if (d > dist) {
        dist = d
        part = n
      }
    }
  }
  return { dist, part }
}

/** The canonical body's parts all sit inside ~1 m of the pelvis at rest, and
 *  the leash is twice the furthest of them — so nothing may ever pass this,
 *  in any regime, under any impulse. */
const LEASH_BOUND = 2.2

describe('the doll stays one body', () => {
  it('holds together under a truck-grade impact', async () => {
    const world = await mk()
    // Far past anything the truck can deliver: this is the regime where the
    // joints demonstrably gave up (151 m) before the leash existed.
    world.step([
      {
        seq: 900,
        op: {
          t: 'hit', target: PAWN, part: 'torso', point: [0, 1.0, 0.3],
          dir: [0, 0.2, 1] as V3, amount: 40, impulse: 4000, kind: 'bullet', source: 0,
        },
      },
    ] as OpEnvelope[])
    const { dist, part } = worstReach(world, 600)
    expect(dist, `${part} stayed on the body`).toBeLessThan(LEASH_BOUND)
  }, 120_000)

  it('holds together through repeated hammering', async () => {
    // One impulse can be absorbed; the failure in the field was a horde being
    // driven through, hit after hit, each landing on a body still recovering
    // from the last.
    const world = await mk()
    const ent = world.entities.get(PAWN)!
    let dist = 0
    let part = ''
    for (let round = 0; round < 8; round++) {
      const rb = world.bodies.get(ent.partIds.get('body')!)!.rb
      rb.setLinvel({ x: 18, y: 4, z: 12 }, true)
      const w = worstReach(world, 90)
      if (w.dist > dist) {
        dist = w.dist
        part = w.part
      }
    }
    expect(dist, `${part} stayed on the body`).toBeLessThan(LEASH_BOUND)
  }, 120_000)

  it('leaves ordinary motion completely alone', async () => {
    // The evidence that the bound is not doing feel work: an undisturbed body
    // never approaches it, so nothing the player normally sees is being
    // clamped. (The goldens say the same thing byte-for-byte.)
    const world = await mk()
    const { dist } = worstReach(world, 400)
    expect(dist, 'nowhere near the leash').toBeLessThan(LEASH_BOUND * 0.75)
  }, 120_000)
})
