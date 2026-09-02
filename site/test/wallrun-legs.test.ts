import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimState, Registry } from '@schizo/engine'
import { buildStage, SCENARIOS, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * THE WALL RUN'S LEGS RUN — on the LIVE pawn, which is the one that broke.
 *
 * The move composes over the gait on purpose (`overGait`: the run keeps
 * pumping inside the root tilt), and the frozen golden pack still showed it
 * doing so, because that pack has no pose clips. The shipping pawn has:
 * a body on a wall is AIRBORNE, so `PoseClipCtx.mode` read `'air'` and the
 * jump's leg arc was laid over the gait at 0.9 authority — a body gliding
 * along the face with its legs frozen on the fall hold. A move that keeps
 * the bob keeps the ground gait (ADR 0091); this pins the stride it gets.
 */
const pitchOf = (bones: ReadonlyMap<string, THREE.Matrix4>, thigh: string, pelvisInv: THREE.Matrix4): number => {
  const d = new THREE.Vector3(0, -1, 0).transformDirection(bones.get(thigh)!).transformDirection(pelvisInv)
  return Math.atan2(-d.z, -d.y) // forward swing of the thigh, in the pelvis frame
}

describe('wallrun legs', () => {
  it('keep striding along the face', async () => {
    const scenario = SCENARIOS.find((s) => s.name === 'wallrun R')!
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    registry.register('player', defs.pawn)
    const stage: Stage = await buildStage(scenario, new THREE.Scene(), {
      registry,
      views: { ...views, player: views.pawn },
    })
    const scissor: number[] = []
    const trace: string[] = []
    let runTicks = 0
    for (let t = 0; t <= 200; t++) {
      stage.stepOne(t)
      const ent = stage.world.entities.get(stage.pawnId)!
      if (ent.animState !== AnimState.WALLRUN) continue
      runTicks++
      const bones = stage.rig.boneWorldOf(stage.pawnId)!
      const pelvisInv = new THREE.Matrix4().copy(bones.get('pelvis')!).invert()
      const pl = pitchOf(bones, 'thighL', pelvisInv)
      const pr = pitchOf(bones, 'thighR', pelvisInv)
      scissor.push(pl - pr)
      const rec = stage.world.bodies.get(ent.partIds.values().next().value!)!
      trace.push(`t=${t} L=${pl.toFixed(2)} R=${pr.toFixed(2)} vy=${rec.rb.linvel().y.toFixed(2)} y=${rec.currPos[1]!.toFixed(2)} flags=${ent.animFlags}`)
    }
    stage.dispose()
    if (process.env.WALLRUN_TRACE) (await import('node:fs')).writeFileSync(process.env.WALLRUN_TRACE, trace.join('\n'))
    expect(runTicks, 'the scenario should wall-run').toBeGreaterThanOrEqual(30)
    // A stride ALTERNATES: at a run's cadence the thigh scissor reverses
    // every ~12 ticks by ~2 rad (measured after the fix: −0.69 → +1.05 →
    // −1.00 → +1.05 across the run). The frozen legs measured before it made
    // ONE slow move, from the leap's tuck into the fall hold — a range of
    // 0.5 rad and a single reversal — so a range alone is not the test.
    // Reversals with a real swing behind them are.
    let reversals = 0
    let dir = 0
    let lastExtreme = scissor[0]!
    for (let i = 1; i < scissor.length; i++) {
      const d = Math.sign(scissor[i]! - scissor[i - 1]!)
      if (d === 0) continue
      if (dir !== 0 && d !== dir && Math.abs(scissor[i - 1]! - lastExtreme) > 0.5) {
        reversals++
        lastExtreme = scissor[i - 1]!
      }
      dir = d
    }
    expect(
      reversals,
      `the legs do not stride on the wall (${reversals} reversals of more than 0.5 rad over ${scissor.length} ticks)`,
    ).toBeGreaterThanOrEqual(3)
  })
})
