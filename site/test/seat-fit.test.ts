import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { DT, LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { PrimPools, RigRenderer } from '@schizo/client'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * A driver has to FIT IN THE CAB — measured against the body the player
 * actually sees, which is not the one the truck was drawn around.
 *
 * The cab was dimensioned on the PRIM skeleton, whose head is a small box.
 * This world's pawn wears a VRM (content/pawn/body.vrm) and a stylized VRM is
 * mostly head: measured off its bind pose, auto-fitted to the 1.75 m body
 * (avatar.ts scales a VRM by total height), its crown sits AVATAR_CROWN above
 * its hips, where the prim's sits ~0.79. The retarget pins the avatar's hips
 * to the prim pelvis, so that difference is exactly how far the drawn head
 * overshoots the prim one — and it put the driver's head ~18 cm THROUGH the
 * roof until CAB_LIFT raised the glasshouse (truck/entity.ts).
 *
 * The VRM cannot load headless (avatar.test.ts fakes one), so the allowance
 * is a measured CONSTANT rather than a live read. Re-measure it if body.vrm
 * is replaced: parse the GLB's bind pose, take (crown − hips) / height × 1.75.
 */

/** Fitted-avatar crown height above its hips (m) — body.vrm, bind pose,
 *  auto-fit to a 1.75 m body: mesh top 1.891 and hips 0.768 at 1.897 tall,
 *  scaled by 1.75/1.897 → (1.891 − 0.768) × 0.9225. */
const AVATAR_CROWN = 1.036
/** Headroom we insist on above the drawn crown: enough that a bump, a lean,
 *  or a slightly taller replacement avatar doesn't poke through. */
const MIN_HEADROOM = 0.05

describe('cab fit', () => {
  it('a seated driver clears the truck roof — prim skeleton AND fitted avatar', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
    const pools = new PrimPools(new THREE.Scene())
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const rig = new RigRenderer(pools, views)
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const veh = seq.spawn('truck', [0, 0.8, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [3, 1.2, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) {
      world.step()
      rig.frame(world, 1, DT)
    }
    // Take the wheel (the server's op triple), then let the seat pin settle.
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: veh, client: 1, seat: 'driver' })
    world.step(seq.drain())
    for (let t = 0; t < 180; t++) {
      world.step()
      rig.frame(world, 1, DT)
    }

    const vEnt = world.entities.get(veh)!
    const roofRec = world.bodies.get(vEnt.partIds.get('cabRoof')!)!
    // Underside = roof centre − half its 0.1 thickness (the geom is the truth).
    const halfThick = roofRec.geom.kind === 'box' ? roofRec.geom.he[1] : 0.05
    const underside = roofRec.rb.translation().y - halfThick
    const bones = rig.boneWorldOf(pawn)!
    const yOf = (bone: string): number =>
      new THREE.Vector3().setFromMatrixPosition(bones.get(bone)!).y

    // The PRIM rider: no bone origin may reach the roof.
    let primTop = -Infinity
    for (const m of bones.values()) {
      primTop = Math.max(primTop, new THREE.Vector3().setFromMatrixPosition(m).y)
    }
    expect(primTop, `prim crown ${primTop.toFixed(3)} vs roof ${underside.toFixed(3)}`)
      .toBeLessThan(underside - MIN_HEADROOM)

    // …and the AVATAR, which is what the player sees: hips on the prim
    // pelvis, crown AVATAR_CROWN above that. This is the assertion that was
    // failing on screen while every headless number looked fine.
    const avatarCrown = yOf('pelvis') + AVATAR_CROWN
    expect(avatarCrown, `avatar crown ${avatarCrown.toFixed(3)} vs roof ${underside.toFixed(3)}`)
      .toBeLessThan(underside - MIN_HEADROOM)

    // Seated, not standing: hips near the cushion, not up at the roofline.
    // (A seat that "fits" by parking the rider on the floor is not a fix.)
    expect(yOf('pelvis')).toBeGreaterThan(0.85)
    expect(yOf('pelvis')).toBeLessThan(1.1)
  }, 120_000)
})
