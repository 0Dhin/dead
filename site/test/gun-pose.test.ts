import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Buttons, Registry, neutralInput, type InputFrame } from '@schizo/engine'
import { buildStage, type Scenario, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * Gun-pose invariants, measured through the LIVE rifle (the worst case: long
 * gun, full-auto, climbing recoil) driven through every fire mode headless.
 * Pins the fixes behind "sometimes the gun points straight up when we shoot":
 *
 *  - The DRAWN muzzle never wanders far from the SIM pin (the pre-fix rig
 *    transferred up to 57° of wrist-clamp bleed + post-conform elbow bend
 *    into the weapon — GRIP_WRIST_MAX + the absorb-then-conform order).
 *  - Point-shoot (hip-fire) aligns the muzzle to the LOOK, pitch included.
 *  - The two-hand carry is genuinely two-handed (WieldSpec.supportRest):
 *    the off hand rides the forend through walk and hip fire (the support
 *    refinement pass in wieldArm; it measured 15 cm off the wood before).
 *
 * Numbers are ceilings with headroom over the measured values (1.2/0.3 cm
 * hand gaps, ~6° max divergence), not exact pins — gait and recoil are in
 * the loop, so exact values drift with any deliberate feel change.
 */

const f = (mut?: (fr: InputFrame) => void): InputFrame => {
  const fr = neutralInput()
  mut?.(fr)
  return fr
}

const scenario: Scenario = {
  name: 'rifle pose sweep',
  group: 'Gear',
  ticks: 560,
  props: [{ def: 'rifle', pos: [0, 0.3, -2.5] }],
  input: (t) => {
    if (t < 60) return f()
    if (t < 90) return f((fr) => (fr.move = [0, 0, -0.5]))
    if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
    if (t < 160) return f()
    if (t < 200) return f((fr) => { fr.move = [0, 0, -0.7]; fr.buttons = Buttons.GRAB }) // walk + hip full-auto, level
    if (t < 230) return f((fr) => { fr.move = [0, 0, -0.7]; fr.pitch = -0.35; fr.buttons = Buttons.GRAB }) // hip-fire looking DOWN
    if (t < 260) return f((fr) => { fr.move = [0, 0, -0.7]; fr.pitch = 0.25; fr.buttons = Buttons.GRAB }) // hip-fire looking UP
    if (t < 300) return f((fr) => { fr.move = [0, 0, -1]; fr.buttons = Buttons.BOOST }) // sprint (point-shoot lingers, then carry)
    if (t < 400) return f((fr) => { fr.move = [0, 0, -0.7]; fr.buttons = Buttons.AIM | Buttons.GRAB }) // aimed auto, moving
    if (t < 460) return f((fr) => { fr.buttons = Buttons.AIM | Buttons.GRAB }) // standing aimed (dry → reload)
    if (t < 470) return f()
    if (t < 530) return f((fr) => (fr.move = [0, 0, -0.7])) // quiet two-hand carry walk
    return f()
  },
}

/** The drawn gun's root frame, recovered from any parentless static bone. */
const drawnGunRoot = (stage: Stage, gunId: number): THREE.Matrix4 | null => {
  const rd = stage.rig.rigDefOf(gunId)
  const bones = stage.rig.boneWorldOf(gunId)
  if (!rd || !bones) return null
  const name = Object.keys(rd.bones).find((n) => rd.bones[n].parent === undefined)!
  const b = rd.bones[name]
  const local = new THREE.Matrix4().compose(
    new THREE.Vector3(b.pivot[0], b.pivot[1], b.pivot[2]),
    b.rot ? new THREE.Quaternion(b.rot[0], b.rot[1], b.rot[2], b.rot[3]) : new THREE.Quaternion(),
    new THREE.Vector3(1, 1, 1),
  )
  return bones.get(name)!.clone().multiply(local.invert())
}

const pitchDeg = (q: THREE.Quaternion): number => {
  const d = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
  return (Math.asin(Math.max(-1, Math.min(1, d.y))) * 180) / Math.PI
}

describe('gun poses (rifle, live content)', () => {
  it('muzzle stays honest through hip-fire, sprint, aimed fire, and carry', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    registry.register('player', defs.pawn)
    const stage = await buildStage(scenario, new THREE.Scene(), {
      registry,
      views: { ...views, player: views.pawn },
    })
    let maxDivergence = 0
    const hipDown: number[] = []
    const hipUp: number[] = []
    const hipGap: number[] = []
    const carryGap: number[] = []
    const reloadGap: number[] = []
    let shots = 0
    for (let t = 0; t <= 530; t++) {
      stage.stepOne(t)
      if (t < 165) continue
      const gun = [...stage.world.entities.values()].find((e) => e.def.wieldable)!
      const root = drawnGunRoot(stage, gun.id)
      const bodyId = gun.partIds.values().next().value ?? -1
      const rec = stage.world.bodies.get(bodyId)
      if (!root || !rec) continue
      shots = gun.animActionSeq
      const qDrawn = new THREE.Quaternion().setFromRotationMatrix(root)
      const qSim = new THREE.Quaternion(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3])
      // The drawn gun follows the HAND (ADR 0014); this bounds how far the
      // arm chain may carry it from the sim pin's authored orientation.
      maxDivergence = Math.max(maxDivergence, (qDrawn.angleTo(qSim) * 180) / Math.PI)
      if (t >= 215 && t < 230) hipDown.push(pitchDeg(qDrawn))
      if (t >= 245 && t < 260) hipUp.push(pitchDeg(qDrawn))
      // Off-hand-on-forend gap, against the wrist target the IK aims at.
      //
      // The carry window starts at 500, not 490: this sweep runs the rifle DRY
      // around t 374 and the empty reload lands at 493, so the ten ticks before
      // it are the off hand travelling back from a magazine, not a quiet carry.
      // That window used to read as quiet because the off hand never left the
      // weapon at all — the reload was a sound with both hands still welded on.
      if ((t >= 270 && t < 300) || (t >= 500 && t < 530) || (t >= 400 && t < 470)) {
        const sp = gun.def.wieldable!.support!
        const sr = gun.def.wieldable!.supportRot!
        const qPalm = qDrawn.clone().multiply(new THREE.Quaternion(sr[0], sr[1], sr[2], sr[3]))
        const wrist = new THREE.Vector3(sp[0], sp[1], sp[2])
          .applyMatrix4(root)
          .add(new THREE.Vector3(0, 0.0425, 0.025).applyQuaternion(qPalm))
        const hl = new THREE.Vector3().setFromMatrixPosition(stage.rig.boneWorldOf(stage.pawnId)!.get('handL')!)
        ;(t < 300 ? hipGap : t < 470 ? reloadGap : carryGap).push(wrist.distanceTo(hl))
      }
    }
    const avg = (a: number[]): number => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length)
    expect(shots, 'the sweep really fired (hip + aimed bursts)').toBeGreaterThan(20)
    // Measured 6.4° after the fix; 57.5° before it.
    expect(maxDivergence, 'drawn muzzle vs sim pin').toBeLessThan(15)
    // Point-shoot follows the look pitch (recoil rise rides on top).
    expect(avg(hipDown), 'hip-fire looking down (look −20.1°)').toBeLessThan(-10)
    expect(avg(hipUp), 'hip-fire looking up (look +14.3°)').toBeGreaterThan(6)
    // Both hands on the rifle: measured 1.2 cm (hip) / 0.3 cm (carry);
    // 15 cm before supportRest + the refinement pass.
    expect(avg(hipGap), 'off hand at the hip point').toBeLessThan(0.04)
    expect(avg(carryGap), 'off hand on the carry forend').toBeLessThan(0.02)
    // …and it LEAVES, which is the other half of the same invariant. A rifle
    // declares `supportRest: 1` — both hands on through walk and sprint — and
    // that used to hold through a magazine change too, so the off hand stayed
    // clamped to the magwell it was emptying. Measured now: 0.54 m off the
    // forend at the deepest point of the fetch, averaging ~0.24 across the
    // swap. The floor is well under both, because what must not regress is
    // that the hand goes AWAY, not how far.
    expect(avg(reloadGap), 'off hand fetches a magazine mid-reload').toBeGreaterThan(0.12)
    expect(Math.max(...reloadGap), 'off hand reaches the belt').toBeGreaterThan(0.35)
    stage.dispose()
  }, 120_000)
})
