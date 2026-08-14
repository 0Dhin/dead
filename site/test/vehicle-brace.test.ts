import { beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { AnimFlags, DT, LocalSequencer, Registry, SimWorld, box, defineEntity, qIdent } from '@schizo/engine'
import { PrimPools, RigRenderer } from '@schizo/client'
import { pawnView } from '@schizo/body'
import { registerAll } from './fixtures'

/**
 * Hands on the bonnet (combat-feel 3/5): while STAGGERING, a massive dynamic
 * body counts as a wall for the brace — shoved into a vehicle, the palms go
 * onto it. The GTA IV read. Fully derived (replicated flag + probe + IK).
 *
 * The gate is MASS, not def identity — so the discriminating pair is the same
 * slab at two densities: vehicle-class (~1400 kg) gets palms, crate-class
 * (~56 kg) keeps the ordinary stumble arms. That tests the gate itself rather
 * than the scenery.
 */

beforeAll(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})

const setup = async (heavy: boolean) => {
  const registry = new Registry()
  registerAll(registry)
  registry.register('slab', defineEntity({
    parts: {
      body: { geometry: box(2.4, 2, 0.5), density: heavy ? 580 : 23, friction: 0.7, color: 0x777777 },
    },
  }))
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const scene = new THREE.Scene()
  const pools = new PrimPools(scene)
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const rig = new RigRenderer(pools, { pawn: pawnView() })
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 1.2, 0], qIdent(), 1)
  // The slab's near face ~0.45 m ahead of the pawn (nose −z): inside
  // BRACE_ENGAGE 0.62 once the shove pins the pawn against it.
  const slab = seq.spawn('slab', [0, 1.0, -0.95], qIdent(), 0)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())
  for (let t = 0; t < 60; t++) { world.step(); rig.frame(world, 1, DT) }
  return { world, rig, pawn, slab }
}

/** How far the leading hand is held AHEAD of the body (m, along −z). A brace
 *  PLANTS the palms out in front; ordinary stagger arms lift but travel with
 *  the body — so body-relative reach is what separates them (world-frame
 *  reach cannot: a light slab slides away and the whole stumbling body
 *  follows it, measured further than the brace). */
const handAhead = (world: SimWorld, rig: RigRenderer, pawn: number): number => {
  const bones = rig.boneWorldOf(pawn)!
  const ent = world.entities.get(pawn)!
  const body = world.bodies.get(ent.partIds.get('body')!)!
  const l = new THREE.Vector3().setFromMatrixPosition(bones.get('handL')!)
  const r = new THREE.Vector3().setFromMatrixPosition(bones.get('handR')!)
  return body.currPos[2] - Math.min(l.z, r.z)
}

async function shoveInto(heavy: boolean): Promise<{ sawStagger: boolean; reach: number; brace: number }> {
  const { world, rig, pawn } = await setup(heavy)
  const ent = world.entities.get(pawn)!
  const calm = handAhead(world, rig, pawn)
  // Shoved INTO the vehicle — the case where a car pushes a pawn along: the
  // stagger latches while the mass stays dead ahead of the facing probe.
  // 6 m/s: clear of STAGGER_DV 4.5, well under the crash band.
  ent.ctx.part('body').setVelocity([0, 0, -6])
  let reach = -Infinity
  let brace = 0
  let sawStagger = false
  for (let t = 0; t < 90; t++) {
    world.step()
    rig.frame(world, 1, DT)
    if ((ent.animFlags & AnimFlags.STAGGER) !== 0) sawStagger = true
    reach = Math.max(reach, handAhead(world, rig, pawn))
    brace = Math.max(brace, rig.braceBlendOf(pawn))
  }
  return { sawStagger, reach: reach - calm, brace }
}

describe('hands on the bonnet', () => {
  it('a staggering pawn plants palms on a vehicle-mass body; a crate-mass one never draws them', async () => {
    const heavy = await shoveInto(true)
    expect(heavy.sawStagger, 'the shove staggered the pawn').toBe(true)
    expect(heavy.brace, 'the palms PLANT on the vehicle').toBeGreaterThan(0.5)
    expect(heavy.reach, `palms drove ${heavy.reach.toFixed(2)} m forward`).toBeGreaterThan(0.2)

    const light = await shoveInto(false)
    // Same shove, same slab, crate mass: the mass gate holds — the doll's own
    // catch-arms still fly (that is the stagger), but no brace ever engages.
    expect(light.brace, 'no brace on a crate-mass body').toBeLessThan(0.1)
  }, 120_000)
})
