import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Registry, deriveBodyDims, normalizeMorph, qIdent, type V3 } from '@schizo/engine'
import { buildStage, SCENARIOS } from '@schizo/stage'
import { entities } from '../../engine/test/fixtures'
import { views as fixtureViews } from '../../engine/test/fixtures/views'
import { STOCK_MOVES } from '@schizo/client/moves'
import { ANKLE_H, GROUNDED_DIST, GROUND_RAY, PLANT_RAY } from '../../client/src/render/rig/tuning'
import { sampleBones } from '../../client/test/golden-util'
import { DEFAULT_PAWN_TUNING, pawnEntity, pawnView, type PlayerState } from '../src'

/**
 * A sized body stands on its own FEET — the regression net for "the giant
 * floats".
 *
 * The bug this exists for was entirely render-side and invisible to every sim
 * test: the physics capsule sat on the floor at every size (measured, sole at
 * −0.0012 m from 0.65× to 1.8×) while the DRAWN body hung in the air. Two
 * causes, both of them a length that did not scale:
 *
 *   1. The rig's own ground probe is cast from the body CENTRE and reached
 *      1.35 m. A 1.8× character's centre is 1.575 m up, so the ray never found
 *      the floor, the rig concluded AIRBORNE, switched off foot IK and played
 *      the air pose. The character was standing still in a falling pose.
 *   2. `PoseCtx.groundAt` already took a `reach` multiplier for exactly this —
 *      and the foot-plant call sites never passed it, so the plant probe also
 *      stopped short of the floor and the plant fell back.
 *
 * So the asserts come in two kinds: the ARITHMETIC one, which would have
 * caught cause 1 instantly and reads as an obvious invariant once stated, and
 * the END-TO-END one that actually looks at where the drawn foot ended up.
 */

const liveRegistry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities))
    r.register(name, name === 'player' ? pawnEntity(DEFAULT_PAWN_TUNING, { wield: true }) : def)
  return r
}
const livePawn = pawnView()
const liveViews = { ...fixtureViews, player: { ...livePawn, rig: { ...livePawn.rig!, moves: STOCK_MOVES } } }

const SIZES: [string, Record<string, number> | undefined][] = [
  ['default', undefined],
  ['giant', { height: 1.8, girth: 1.6 }],
  ['child', { height: 0.65, girth: 0.7 }],
  ['tall', { height: 1.25, girth: 1.1 }],
]

describe('the render probes reach the ground at every supported size', () => {
  it('the grounded probe outreaches the body it is cast from', () => {
    // Cast from the body CENTRE, so it must clear the capsule half — at every
    // size, not just the one it was authored at. This is the whole of cause 1,
    // and it is a page of arithmetic rather than a stage.
    for (const [label, m] of SIZES) {
      const d = deriveBodyDims(normalizeMorph(m))
      const ray = GROUND_RAY * d.heightFactor
      const grounded = GROUNDED_DIST * d.heightFactor
      expect(ray, `${label}: ground ray must reach past the soles`).toBeGreaterThan(d.capsuleHalf)
      expect(grounded, `${label}: grounded band must include a standing body`).toBeGreaterThanOrEqual(d.capsuleHalf)
      // …and the plant probe, which starts at the HIP and must still reach.
      expect(PLANT_RAY * d.legFactor, `${label}: plant ray`).toBeGreaterThan(d.hipHeight)
    }
  })

  it('the leg can still reach its own foot target', () => {
    // The authored anatomy has under a centimetre of slack here, so anything
    // that scales the hip and the leg by different factors breaks it. Stated
    // as a ratio so it holds for every size rather than pinning one number.
    for (const [label, m] of SIZES) {
      const d = deriveBodyDims(normalizeMorph(m))
      const rig = livePawn.rig!
      const legChain = -rig.bones.shinL.pivot[1] - rig.bones.footL.pivot[1] // thigh + shin
      const hipAboveSole = d.capsuleHalf + (rig.bones.pelvis.pivot[1] + rig.bones.thighL.pivot[1]) * d.heightFactor
      const need = hipAboveSole - ANKLE_H * d.legFactor
      expect(legChain * d.legFactor, `${label}: leg reaches its ankle target`).toBeGreaterThan(need * 0.98)
    }
  })
})

describe('a sized body is DRAWN standing on the floor', () => {
  it('puts every size\'s drawn ankle just above its own sole', async () => {
    for (const [label, m] of SIZES) {
      const scenario = SCENARIOS.find((x) => x.name === 'idle')!
      const stage = await buildStage(scenario, new THREE.Scene(), { registry: liveRegistry(), views: liveViews })
      const id = 4242
      stage.world.step([
        {
          seq: 9000,
          op: {
            t: 'spawn', id, def: 'player', pos: [3, 2, 0], rot: qIdent(), owner: 1,
            params: m ? { morph: m } : undefined,
          },
        },
      ])
      for (let t = 0; t < 200; t++) stage.stepOne(t)
      const ent = stage.world.entities.get(id)!
      const st = ent.state as unknown as PlayerState
      const bones = sampleBones(stage.rig, id)
      const soleY = stage.world.bodies.get(ent.partIds.get('body')!)!.currPos[1] - st.dims.capsuleHalf
      // The ankle rides ANKLE_H above the sole, plus a little for the stance
      // rocker — and the band is expressed in the body's OWN units so it is
      // equally tight at every size. A floating giant measured 0.24 here
      // against a 0.18 ceiling; a standing one measures 0.13.
      const ceiling = (ANKLE_H + 0.03) * st.dims.legFactor
      for (const foot of ['footL', 'footR'] as const) {
        const above = (bones[foot] as V3)[1] - soleY
        expect(above, `${label} ${foot} above its sole`).toBeGreaterThan(0)
        expect(above, `${label} ${foot} FLOATS`).toBeLessThan(ceiling)
      }
      stage.dispose()
    }
  }, 120_000)
})
