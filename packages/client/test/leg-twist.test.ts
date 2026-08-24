import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { neutralInput } from '@schizo/engine'
import { buildStage, type Scenario } from '@schizo/stage'
import type { PoseClipSource } from '../src/def'
import { fixturePack } from './fixture-pack'

/**
 * A LEG THE FOOT IK IS PLANTING IS THE IK'S WHOLE LEG.
 *
 * THE BUG THIS PINS. The solve used to write a thigh's pitch and roll and leave
 * its TWIST alone, which cost nothing for years: the procedural gait states a
 * thigh as `{x, z}` and so does every overlay, so the y was always 0 and
 * writing it would have been writing a zero. A CLIP is not so tidy —
 * `applyClipToRig` writes a hip as a full quaternion — so an authored twist the
 * solve could not reach simply stayed on the bone while the IK drew the rest of
 * the leg around it. Measured on the drawn pose: 35.8° of hip twist at a run and
 * 64.9° crouched on the pawn, and 15.5–18° on every zombie since its walk was
 * authored. A leg twisted about its own axis bends its knee sideways, which
 * reads as "the legs are wrong" rather than as a two-line contract hole.
 *
 * The test drives a clip that twists BOTH a leg bone and a torso bone, because
 * either assertion alone proves nothing: the torso keeping its twist is what
 * says the clip really reached the pose, and the leg losing it is the fix.
 */

/** A clip that does what a real one does — writes whole rotations, not the
 *  `{x, z}` the generators happen to use. */
const TWIST = 0.9
const twistingClip: PoseClipSource = {
  apply(t) {
    for (const side of ['L', 'R'] as const) {
      t[`thigh${side}`] = { x: 0.2, y: TWIST, z: 0.1 }
    }
    t.chest = { x: 0.1, y: TWIST, z: 0 }
  },
}

const scenario: Scenario = {
  name: 'walk, twisted',
  group: 'Ground',
  ticks: 200,
  input: (t) => {
    const fr = neutralInput()
    if (t > 60) fr.move = [0, 0, -1]
    return fr
  },
}

interface RigPeek {
  instances: Map<number, { angles: Record<string, { x: number; y: number; z: number }>; ikBlend: number }>
}

describe('the foot IK owns all three axes of a leg', () => {
  it('takes the twist off a clip-driven thigh, and leaves the torso alone', async () => {
    const pack = fixturePack()
    const views = {
      ...pack.views,
      player: { ...pack.views.player, rig: { ...pack.views.player.rig!, poseClip: twistingClip } },
    }
    const stage = await buildStage(scenario, new THREE.Scene(), { registry: pack.registry, views })
    let worstThigh = 0
    let bestChest = 0
    let planted = 0
    for (let t = 0; t <= 200; t++) {
      stage.stepOne(t)
      const inst = (stage.rig as unknown as RigPeek).instances.get(stage.pawnId)
      if (!inst || t < 120) continue // settled into the walk
      if (inst.ikBlend > 0.99) planted++
      for (const side of ['L', 'R'] as const) {
        worstThigh = Math.max(worstThigh, Math.abs(inst.angles[`thigh${side}`]?.y ?? 0))
      }
      bestChest = Math.max(bestChest, Math.abs(inst.angles.chest?.y ?? 0))
    }
    stage.dispose()

    expect(planted, 'the body walked with the IK planting feet').toBeGreaterThan(50)
    // The clip reached the pose at all — without this the next assert passes on
    // a rig that simply ignored the poseClip.
    expect(bestChest, 'the torso keeps the twist the clip asked for').toBeGreaterThan(TWIST * 0.5)
    // …and the leg does not. Pre-fix this measured the full 0.9 rad.
    expect(worstThigh, 'a planted leg carries no twist the solve did not put there').toBeLessThan(0.01)
  })

  it('gives the authored leg back where the IK lets go', async () => {
    // The far LOD band switches the foot IK off entirely, and that is the one
    // place a clip's whole hip quaternion was ever wanted — a body a few pixels
    // tall has no planted feet to argue with.
    const pack = fixturePack()
    const views = {
      ...pack.views,
      player: { ...pack.views.player, rig: { ...pack.views.player.rig!, poseClip: twistingClip } },
    }
    const stage = await buildStage(scenario, new THREE.Scene(), { registry: pack.registry, views })
    for (let t = 0; t <= 140; t++) stage.stepOne(t)
    // Pose it from far away: `frame`'s LOD center is what decides `far`.
    const rig = stage.rig as unknown as RigPeek & {
      frame: (w: unknown, a: number, dt: number, c?: THREE.Vector3) => void
    }
    for (let i = 0; i < 40; i++) rig.frame(stage.world, 1, 1 / 60, new THREE.Vector3(0, 0, 400))
    const inst = (stage.rig as unknown as RigPeek).instances.get(stage.pawnId)!
    const twist = Math.abs(inst.angles.thighL?.y ?? 0)
    stage.dispose()
    expect(inst.ikBlend, 'the IK has let go out here').toBeLessThan(0.05)
    expect(twist, 'the authored hip survives where nothing is planting it').toBeGreaterThan(TWIST * 0.5)
  })
})
