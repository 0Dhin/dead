import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimFlags, AnimState, bodyIdOf, flinchAction } from '@schizo/engine'
import { buildStage, SCENARIOS, type Stage } from '@schizo/stage'
import { fixturePack } from './fixture-pack'
import { digestBones, sampleBones } from './golden-util'

/**
 * Golden poses for the states golden-pose.test.ts can't reach: hang/mantle,
 * vault, wallrun, hover all need staged geometry, so this drives the REAL
 * studio scenarios headless (same buildStage the editor runs — Math.random is
 * already pinned to the stage's seeded PRNG by importing it).
 *
 * Each scenario pairs its snapshots with an OUTCOME assert: scenario triggers
 * are best-effort scripts (scenarios.ts header), so without it a sim change
 * could quietly turn "vault" into a plain sprint and the snapshot would pin
 * the wrong move forever. Beat ticks come from each scenario's `beats`.
 *
 * Re-baseline (`vitest -u`) is a deliberate act: a feel change you're saving,
 * or a Node/V8 upgrade — never part of "making a refactor pass".
 */

interface Golden {
  samples: Record<string, Record<string, number[]>>
  digests: Record<string, string>
}

const run = async (
  name: string,
  sampleTicks: number[],
  watch?: (t: number, stage: Stage) => void,
): Promise<{ golden: Golden; stage: Stage }> => {
  const scenario = SCENARIOS.find((s) => s.name === name)
  expect(scenario, `scenario "${name}" exists`).toBeDefined()
  const stage = await buildStage(scenario!, new THREE.Scene(), fixturePack())
  const golden: Golden = { samples: {}, digests: {} }
  const last = Math.max(...sampleTicks)
  for (let t = 0; t <= last; t++) {
    stage.stepOne(t)
    watch?.(t, stage)
    if (sampleTicks.includes(t)) {
      golden.samples[`t${t}`] = sampleBones(stage.rig, stage.pawnId)
      golden.digests[`t${t}`] = digestBones(stage.rig, stage.pawnId)
    }
  }
  return { golden, stage }
}

const stateAt = (stage: Stage): number | undefined => stage.world.entities.get(stage.pawnId)?.animState

describe('golden scenario poses', () => {
  it('vault — approach, plant, tuck, land', async () => {
    // Beat at t=120; sample the wind-up, mid-vault, exit, and settled run.
    let vaultTicks = 0
    const { golden, stage } = await run('vault', [118, 126, 134, 200], (t, s) => {
      if (t >= 105 && t <= 150 && stateAt(s) === AnimState.VAULT) vaultTicks++
    })
    expect(vaultTicks).toBeGreaterThan(0) // the snapshot really pins a vault, not a sprint
    expect(golden).toMatchSnapshot()
    stage.dispose()
  })

  it('wallrun R — leap, ride the face, carry off it', async () => {
    // Engages t≈144, rides to ≈188 (the row's end), then falls and lands.
    let runTicks = 0
    const { golden, stage } = await run('wallrun R', [150, 170, 185, 220], (t, s) => {
      if (t >= 135 && t <= 230 && stateAt(s) === AnimState.WALLRUN) runTicks++
    })
    expect(runTicks).toBeGreaterThanOrEqual(30) // a real run along the face, not a graze
    expect(golden).toMatchSnapshot()
    stage.dispose()
  })

  it('hang + mantle — catch, dangle, pull, over, stand', async () => {
    // Leap t=150, catch ~165, dangle to 380, mantle 380–440, stand after.
    const { golden, stage } = await run('hang + mantle', [170, 300, 400, 430, 470])
    expect(stateAt(stage)).not.toBe(AnimState.HANG) // topped out, not still dangling
    const y = stage.world.bodies.get(bodyIdOf(stage.pawnId, 0))!.rb.translation().y
    expect(y).toBeGreaterThan(3.2) // standing ON the 2.6m crate (stage-lifecycle's pin)
    expect(golden).toMatchSnapshot()
    stage.dispose()
  })

  it('hover — thrust up on a worn pack, the declared FLY stance', async () => {
    // Re-baselined 2026-09-04: the scenario had not flown since ADR 0076 made
    // this pawn's flight a grant from a worn pack — the toggle key did
    // nothing bare, and the golden pinned a body standing on the floor. It
    // wears the pack now (`Scenario.wearing`) and the sample is taken in
    // flight, mid-climb, where the FLY stance and the fly move's root pitch
    // (ADR 0106, nil at no horizontal speed) are what is drawn.
    // (The frozen pawn predates the declared FLY state and flies on the
    // toggle, so the rig INFERS its hover; the shipped pawn's declared flight
    // and its pitch are pinned by `site/test/pawn-fly.test.ts`.)
    const { golden, stage } = await run('hover', [120])
    const y = stage.world.bodies.get(bodyIdOf(stage.pawnId, 0))!.rb.translation().y
    expect(y).toBeGreaterThan(2) // actually airborne, not grounded
    expect(golden).toMatchSnapshot()
    stage.dispose()
  })

  // Per-posture seated poses: the truck seat shows the upright chair
  // (SEATED_POSE), the bed the ledge sit. Assert the pawn is actually seated
  // (a failed sit would snapshot the wrong pose) before pinning it.
  it('truck seat — driver in the upright chair posture', async () => {
    const { golden, stage } = await run('truck seat', [220])
    const seated = [...stage.world.entities.values()].some((e) => Object.values(e.occupants).includes(1))
    expect(seated).toBe(true)
    expect(golden).toMatchSnapshot()
    stage.dispose()
  })

  it('truck bed seat — rider in the ledge-sit posture', async () => {
    const { golden, stage } = await run('truck bed seat', [200])
    // The outcome assert names the SEAT — a driver fallback would pin chair.
    const inBed = [...stage.world.entities.values()].some((e) => e.occupants['bedL'] === 1)
    expect(inBed).toBe(true)
    expect(golden).toMatchSnapshot()
    stage.dispose()
  })

  // Samples: mid draw sweep, the gun walk, the two-handed aim raise, the
  // recoil right after a shot, and settled after the stow.
  it('wield + fire — pickup, draw, aimed shots, stow', async () => {
    let armedAimTicks = 0
    const { golden, stage } = await run('wield + fire', [100, 200, 290, 312, 470], (t, s) => {
      const flags = s.world.entities.get(s.pawnId)?.animFlags ?? 0
      if (t >= 260 && t <= 420 && (flags & AnimFlags.WIELD) !== 0 && (flags & AnimFlags.AIM) !== 0)
        armedAimTicks++
    })
    // Really wielding + aiming through the fire window — a failed E-pickup
    // would snapshot a plain stroll forever.
    expect(armedAimTicks).toBeGreaterThan(60)
    // All three semi-auto shots fired, announced on the FIRE one-shot lane.
    const gun = [...stage.world.entities.values()].find((e) => e.def.wieldable)!
    expect(gun.animActionSeq).toBe(3)
    // Q stowed it: the wield flag is down by the final sample.
    expect(stage.world.entities.get(stage.pawnId)!.animFlags & AnimFlags.WIELD).toBe(0)
    expect(golden).toMatchSnapshot()
    stage.dispose()
  })

  // Samples: the jerk peak right after the hit, mid-recover, and settled.
  // A hit can't come from an input script, so the trigger is injected on the
  // action lane directly (chest zone, octant 2 = from the RIGHT) — exactly
  // the edge every replica sees. The hit-op→octant/zone math is pinned by
  // the playground's hit tests; THIS pins the rig's read of the lane.
  it('flinch — shot from the right, chest (combat HIT-2)', async () => {
    const { golden, stage } = await run('idle', [148, 158, 185, 240], (t, s) => {
      if (t === 145) s.world.entities.get(s.pawnId)!.ctx.triggerAnim(flinchAction(1, 2))
    })
    // The lane really carried it (a broken trigger would snapshot plain idle).
    const pawn = stage.world.entities.get(stage.pawnId)!
    expect(pawn.animAction).toBe(flinchAction(1, 2))
    expect(pawn.animActionSeq).toBe(1)
    // The reaction is transient: the peak sample differs from the settled one
    // (head glances toward the hit, torso rolls away), and by t=240 the
    // flinch clock (FLINCH_TIME 0.38 s) has fully recovered.
    expect(golden.digests.t148).not.toBe(golden.digests.t240)
    expect(golden).toMatchSnapshot()
    stage.dispose()
  })
})
