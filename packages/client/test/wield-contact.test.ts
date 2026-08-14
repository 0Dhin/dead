import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { box } from '@schizo/engine'
import { buildStage, SCENARIOS, type Stage } from '@schizo/stage'
import { fixturePack } from './fixture-pack'
import { PALM_PIVOT_OFFSET } from '../src/render/rig/tuning'

/**
 * ADR 0014: the drawn gun rides the drawn hand. The sim pins the gun from
 * the wielder's replicated frame; the drawn body leans, bobs, and clamps its
 * arm chain — so a gun drawn at the pin floats out of the hand that "holds"
 * it. The static pass now inverts the grip socket off the REAL posed handR,
 * which makes grip-in-palm an invariant, not an aspiration. This test drives
 * the real `wield + fire` scenario headless and measures the contact at the
 * two beats where the float used to breathe: mid-walk (gait lean + bob) and
 * fully aimed (near the arm's reach limit).
 */

/** The drawn gun's root frame, recovered from any parentless static bone
 *  (worldM = root ∘ local, and a static bone's local never animates). */
const drawnGunRoot = (stage: Stage, gunId: number): THREE.Matrix4 => {
  const rd = stage.rig.rigDefOf(gunId)!
  const name = Object.keys(rd.bones).find((n) => rd.bones[n].parent === undefined)!
  const b = rd.bones[name]
  const local = new THREE.Matrix4().compose(
    new THREE.Vector3(b.pivot[0], b.pivot[1], b.pivot[2]),
    b.rot ? new THREE.Quaternion(b.rot[0], b.rot[1], b.rot[2], b.rot[3]) : new THREE.Quaternion(),
    new THREE.Vector3(1, 1, 1),
  )
  return stage.rig.boneWorldOf(gunId)!.get(name)!.clone().multiply(local.invert())
}

/** Distance from the palm the ARM actually drew to the palm the GUN's grip
 *  socket implies — zero when the gun is truly in the hand. */
const gripGap = (stage: Stage, gunId: number): number => {
  const gun = stage.world.entities.get(gunId)!
  const spec = gun.def.wieldable!
  const root = drawnGunRoot(stage, gunId)
  const qGun = new THREE.Quaternion().setFromRotationMatrix(root)
  const gr = spec.gripRot!
  const qPalm = qGun.clone().multiply(new THREE.Quaternion(gr[0], gr[1], gr[2], gr[3]))
  // wrist = grip + palmPivot·palmRot — reachArm's own relation (arm factor
  // is 1 for the canonical body).
  const wrist = new THREE.Vector3(spec.grip![0], spec.grip![1], spec.grip![2])
    .applyMatrix4(root)
    .add(new THREE.Vector3(PALM_PIVOT_OFFSET[0], PALM_PIVOT_OFFSET[1], PALM_PIVOT_OFFSET[2]).applyQuaternion(qPalm))
  const handM = stage.rig.boneWorldOf(stage.pawnId)!.get('handR')!
  return wrist.distanceTo(new THREE.Vector3().setFromMatrixPosition(handM))
}

describe('wield contact (ADR 0014)', () => {
  it('the gun is IN the hand — walking and aiming, gap ≈ 0', async () => {
    const scenario = SCENARIOS.find((s) => s.name === 'wield + fire')!
    // The frozen pack draws the gun as a bare pooled body — no rig — which
    // bypasses the static-pass conform under test. Give it the minimal
    // static skin the live deagle ships (one bone riding the sim part).
    const pack = fixturePack()
    const stage = await buildStage(scenario, new THREE.Scene(), {
      registry: pack.registry,
      views: {
        ...pack.views,
        deagle: {
          rig: {
            pose: 'static' as const,
            hideParts: ['body'],
            bones: { shell: { geom: box(0.06, 0.17, 0.31), pivot: [0, 0, 0] as [number, number, number], offset: [0, 0, 0] as [number, number, number], color: 0x22262b } },
          },
        },
      },
    })
    const gaps: Record<number, number> = {}
    // t200 = the gun walk (gait lean + bob — where the float breathed);
    // t300 = two-handed aim through the fire window (the reach limit).
    for (let t = 0; t <= 300; t++) {
      stage.stepOne(t)
      if (t === 200 || t === 300) {
        const gun = [...stage.world.entities.values()].find((e) => e.def.wieldable)!
        gaps[t] = gripGap(stage, gun.id)
      }
    }
    // A millimetre of float tolerance: the conform is exact up to FP noise
    // and the (converged-by-now) wieldBlend ease. The bug this pins against
    // measured in CENTIMETRES.
    expect(gaps[200]).toBeLessThan(1e-3)
    expect(gaps[300]).toBeLessThan(1e-3)
    stage.dispose()
  })
})
