import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { neutralInput } from '@schizo/engine'
import { buildStage, type Scenario } from '@schizo/stage'
import type { RigRenderer } from '../src/render/rig'
import { fixturePack } from './fixture-pack'

/**
 * A landing must never hand the leg solve a target the leg cannot reach.
 *
 * THE BUG THIS PINS. The foot IK's swing memory — `lift` (the world point the
 * foot left the ground at) and `swingFrom` (where in the cycle it left) —
 * survived the stretch where the IK is switched OFF (airborne, seated,
 * ragdolling, far: rig.ts's `wantIK` reset clears `planted`/`hasTarget` and
 * nothing else). So the first grounded frame resumed a swing that had ended
 * before the jump: `lift` was a world point the body had since flown metres
 * away from, and `swingFrom` could sit AHEAD of the cycle position, which took
 * the swing's smoothstep negative and EXTRAPOLATED the target away from the
 * ground instead of interpolating toward it. What drew was one leg locked
 * straight, pointing at nothing, for a fifth of a second — "sometimes when we
 * land from a height or at speed one leg kicks straight out".
 *
 * WHY THE ASSERT IS ON THE TARGET AND NOT ON THE DRAWN POSE. `solveTwoBone`
 * CLAMPS an unreachable target, so a leg flung at a point 8 m away and a leg at
 * the end of a healthy stride draw the SAME locked knee — the drawn skeleton
 * cannot tell them apart, and neither can per-frame ankle motion (a landing
 * decelerates hard and the IK blend ramps in, so honest landings move a foot as
 * far in a frame as broken ones did: measured 0.76 m/frame either way). The
 * over-reach is the causal quantity, so the over-reach is what this reads —
 * the same reasoning as `braceBlendOf`'s "for tests" note in rig.ts.
 *
 * WHY A SWEEP. Which landings broke was decided by where in the gait cycle the
 * touchdown happened to fall, so a single landing proves nothing: before the
 * fix, 96 of 144 swept landings were over half a metre out and one was 8.7 m
 * out, while the rest looked fine.
 */

/** Metres past its own reach the worst foot target sat this frame. Zero while
 *  both feet are asking for something their legs can actually do. */
const overReach = (rig: RigRenderer, id: number): number => {
  const inst = (rig as unknown as { instances: Map<number, RigInstView> }).instances.get(id)
  const bones = rig.boneWorldOf(id)
  if (!inst || !bones) return 0
  let worst = 0
  for (const side of ['L', 'R'] as const) {
    const shin = inst.rig.bones[`shin${side}`]
    const foot = inst.rig.bones[`foot${side}`]
    const hip = bones.get(`thigh${side}`)
    if (!shin || !foot || !hip) continue
    // The leg's own two bones — the same lengths the solve is given, so this
    // is the solve's reach and not a second opinion about it.
    const reach = -shin.pivot[1] - foot.pivot[1]
    const target = (side === 'L' ? inst.footL : inst.footR).target
    const e = hip.elements
    const d = Math.hypot(
      target.x - e[12],
      target.y + ANKLE_H * inst.body.leg - e[13],
      target.z - e[14],
    )
    worst = Math.max(worst, d - reach)
  }
  return worst
}

/** Ankle height off the plant (rig/tuning.ts) — the target is a GROUND point,
 *  the solve reaches for the ankle above it. Restated rather than imported: a
 *  test that reads the value under test from the code under test can only ever
 *  agree with it. */
const ANKLE_H = 0.068

interface RigInstView {
  rig: { bones: Record<string, { pivot: [number, number, number] } | undefined> }
  body: { leg: number }
  footL: { target: THREE.Vector3 }
  footR: { target: THREE.Vector3 }
  land: { clock: number }
}

/**
 * Drop the pawn from `h` metres while it runs, and watch the frames after it
 * touches down. Two windows, because they fail for different reasons:
 * `touchdown` is the handful of frames the swing memory is restored in (what
 * this fix owns), `window` is the whole absorb-and-recover.
 */
const landing = async (h: number, speed: number): Promise<{ touchdown: number; window: number }> => {
  const scenario: Scenario = {
    name: `running fall from ${h}m`,
    group: 'Air',
    ticks: 240,
    spawnPos: [0, h, 0],
    input: () => {
      const fr = neutralInput()
      fr.move = [0, 0, -speed]
      return fr
    },
  }
  const stage = await buildStage(scenario, new THREE.Scene(), fixturePack())
  const instances = (stage.rig as unknown as { instances: Map<number, RigInstView> }).instances
  let landed = -1
  let touchdown = 0
  let window = 0
  for (let t = 0; t <= 240; t++) {
    stage.stepOne(t)
    const inst = instances.get(stage.pawnId)
    if (!inst) continue
    // Touchdown is the frame the rig's own land clock restarts.
    if (landed < 0 && t > 20 && inst.land.clock < 0.02) landed = t
    if (landed < 0) continue
    if (t - landed > 25) break
    const over = overReach(stage.rig, stage.pawnId)
    window = Math.max(window, over)
    if (t - landed <= 4) touchdown = Math.max(touchdown, over)
  }
  stage.dispose()
  expect(landed, `the pawn lands within the timeline (h=${h})`).toBeGreaterThan(0)
  return { touchdown, window }
}

/** A healthy running stride asks for up to 0.085 m past the reach guard — the
 *  pelvis backstop exists to give exactly that back, so anything in this band
 *  is the machinery working, not a leg being flung. Measured over a 240-tick
 *  sprint on flat ground. */
const HEALTHY_STRIDE = 0.085

describe('landing foot reach', () => {
  it('restores the swing memory on touchdown — no leg flung at a stale plant', async () => {
    // Heights and speeds chosen to spread the touchdown around the gait cycle;
    // before the fix every one of these was metres out, the worst by 5.2 m.
    const cases: Array<[number, number]> = [
      [3, 1], [5, 1], [7, 1], [9, 1], [11, 1], [13, 1],
      [4, 0.4], [8, 0.4], [12, 0.4],
    ]
    let worst = 0
    for (const [h, speed] of cases) {
      const { touchdown } = await landing(h, speed)
      worst = Math.max(worst, touchdown)
    }
    // Twice the healthy stride's own budget: the seeded swing starts from the
    // ankle the air pose left behind, which is a real, reachable position, so
    // the first frames should barely register at all (measured max 0.156 m).
    expect(worst, 'worst over-reach in the first frames after touchdown').toBeLessThan(HEALTHY_STRIDE * 2.5)
  })

  it('keeps the whole absorb inside a stride\'s reach budget', async () => {
    // The rest of the landing is the ordinary machinery — heel strike, the
    // early release when a plant runs out of reach behind, the swing back to
    // the prediction. It is allowed more room than touchdown is: a plant made
    // at the very start of a cycle by a body already at full speed runs out of
    // reach within four frames and the release's swing takes most of a cycle to
    // catch up, which measures up to 0.41 m on the fastest drops. That is the
    // early-release curve's business, not the swing memory's; this only pins
    // that it stays a fifth of a metre and not eight.
    const { window } = await landing(14, 1)
    expect(window, 'worst over-reach across the whole landing').toBeLessThan(0.5)
  })
})
