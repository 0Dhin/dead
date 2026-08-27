import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Buttons, Registry, neutralInput, type InputFrame } from '@schizo/engine'
import { buildStage, type Scenario, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * How the PISTOL is held — the sibling of `gun-mount.test.ts`, and deliberately
 * not the same assertions, because a pistol is not a small rifle.
 *
 * It seats against nothing: it is pushed out into empty air, so there is no
 * pocket to check and no stock to keep out of the ribs. What it has instead is
 * two arms doing the same job at once, and that is where it was wrong. Measured
 * on the shipped numbers, aimed and standing:
 *
 *   - the firing arm at 0.73 of its length and folded, the support arm at 0.99
 *     and LOCKED STRAIGHT — two arms visibly doing different jobs, which is the
 *     read that says nobody chose this;
 *   - the eye 12 cm off the barrel axis and the head pointing 17.6° away from
 *     its own gun;
 *   - because the aim pivoted about the firing ARM SOCKET, which is right for
 *     the one-handed reach it was written for and puts the gun out at the right
 *     shoulder the moment the off hand joins.
 *
 * Ceilings with headroom, not pins. Each carries what it measured when written.
 */

const f = (mut?: (fr: InputFrame) => void): InputFrame => {
  const fr = neutralInput()
  mut?.(fr)
  return fr
}

const STANCES: [name: string, from: number, to: number][] = [
  ['aim, standing', 300, 340],
  ['aim, walking', 380, 420],
  ['aim, crouched', 460, 500],
  ['aim, crouch-walking', 540, 580],
  ['aim, looking down', 610, 640],
  ['aim, looking up', 670, 700],
  ['aim, turning', 740, 790],
]

const scenario: Scenario = {
  name: 'pistol hold sweep',
  group: 'Gear',
  ticks: 820,
  props: [{ def: 'deagle', pos: [0, 0.3, -2.5] }],
  input: (t) => {
    if (t < 60) return f()
    if (t < 90) return f((fr) => (fr.move = [0, 0, -0.5]))
    if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
    if (t < 200) return f()
    if (t < 240) return f((fr) => (fr.move = [0, 0, -0.6])) // one-hand carry walk
    if (t < 340) return f((fr) => (fr.buttons = Buttons.AIM))
    if (t < 430) return f((fr) => { fr.buttons = Buttons.AIM; fr.move = [0, 0, -0.7] })
    if (t === 430) return f((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH))
    if (t < 510) return f((fr) => (fr.buttons = Buttons.AIM))
    if (t < 590) return f((fr) => { fr.buttons = Buttons.AIM; fr.move = [0, 0, -0.7] })
    if (t === 590) return f((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH))
    if (t < 650) return f((fr) => { fr.buttons = Buttons.AIM; fr.pitch = -0.7 })
    if (t < 710) return f((fr) => { fr.buttons = Buttons.AIM; fr.pitch = 0.5 })
    if (t < 730) return f((fr) => (fr.buttons = Buttons.AIM))
    if (t < 800) return f((fr) => { fr.buttons = Buttons.AIM; fr.yaw = ((t - 730) / 60) * 1.4 })
    return f((fr) => { fr.buttons = Buttons.AIM; fr.yaw = (70 / 60) * 1.4 })
  },
}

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

const ARM = 0.33 + 0.25

interface Sample {
  reachLead: number
  reachSupport: number
  /** How differently the two arms are working — a pistol is held with both. */
  reachSpread: number
  elbowLead: number
  elbowSupport: number
  eyeOffBarrel: number
  /** The DRAWN weapon's distance from its own sim pin. */
  driftFromPin: number
  lagFromPin: number
}

describe('pistol hold', () => {
  it('two arms doing one job, gun under the eye — every aimed stance', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    registry.register('player', defs.pawn)
    const stage = await buildStage(scenario, new THREE.Scene(), {
      registry,
      views: { ...views, player: views.pawn },
    })
    const samples = new Map<string, Sample[]>()
    for (let t = 0; t <= 810; t++) {
      stage.stepOne(t)
      const stance = STANCES.find(([, a, b]) => t >= a && t < b)?.[0]
      if (!stance) continue
      const gun = [...stage.world.entities.values()].find((e) => e.def.wieldable)
      if (!gun) continue
      const root = drawnGunRoot(stage, gun.id)
      const bones = stage.rig.boneWorldOf(stage.pawnId)
      const gunBones = stage.rig.boneWorldOf(gun.id)
      if (!root || !bones || !gunBones) continue
      const at = (n: string): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(bones.get(n)!)
      const on = (n: string): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(gunBones.get(n)!)

      const shoulderR = at('armR')
      const shoulderL = at('armL')
      const reachLead = shoulderR.distanceTo(at('handR')) / ARM
      const reachSupport = shoulderL.distanceTo(at('handL')) / ARM
      // The barrel line, from the deagle's own prims — it has no sights, so
      // "aiming" is the gun being in front of the eye, not a sight picture.
      const rear = on('slide')
      const axis = on('barrel').sub(rear).normalize()
      const toEye = at('eyeR').sub(rear)
      const rec = stage.world.bodies.get(gun.partIds.values().next().value!)!
      const qPin = new THREE.Quaternion(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3])
      const qDrawn = new THREE.Quaternion().setFromRotationMatrix(root)

      const list = samples.get(stance) ?? []
      list.push({
        reachLead,
        reachSupport,
        reachSpread: Math.abs(reachLead - reachSupport),
        elbowLead: at('foreArmR').y - shoulderR.y,
        elbowSupport: at('foreArmL').y - shoulderL.y,
        eyeOffBarrel: toEye.clone().addScaledVector(axis, -toEye.dot(axis)).length(),
        driftFromPin: new THREE.Vector3()
          .setFromMatrixPosition(root)
          .distanceTo(new THREE.Vector3(rec.currPos[0], rec.currPos[1], rec.currPos[2])),
        lagFromPin: (qDrawn.angleTo(qPin) * 180) / Math.PI,
      })
      samples.set(stance, list)
    }

    expect(samples.size, 'every stance was reached').toBe(STANCES.length)

    for (const [stance, rows] of samples) {
      const col = (k: keyof Sample): number[] => rows.map((r) => r[k])
      const hi = (k: keyof Sample): number => Math.max(...col(k))
      const lo = (k: keyof Sample): number => Math.min(...col(k))

      // THE ONE THIS IS ABOUT. Both arms work, neither is folded into the
      // chest and neither is locked straight, and they work at similar
      // extensions — the spread was 0.26 before, which is what "one arm
      // reaching, one arm along for the ride" measures as.
      expect(lo('reachLead'), `${stance}: firing arm folded into the chest`).toBeGreaterThan(0.55)
      expect(hi('reachLead'), `${stance}: firing arm locked straight`).toBeLessThan(0.95)
      expect(lo('reachSupport'), `${stance}: support arm folded into the chest`).toBeGreaterThan(0.55)
      expect(hi('reachSupport'), `${stance}: support arm locked straight`).toBeLessThan(0.95)
      expect(hi('reachSpread'), `${stance}: the two arms are doing different jobs`).toBeLessThan(0.18)

      // Elbows hang. A pistol's isoceles puts them under their own shoulders —
      // except pointing UP, where an arm raised 29° above level cannot keep
      // its elbow below its own shoulder and should not try. The invariant is
      // "no chicken wing", not "no arm ever rises".
      const ceiling = stance === 'aim, looking up' ? 0.06 : 0
      expect(hi('elbowLead'), `${stance}: firing elbow above the shoulder`).toBeLessThan(ceiling)
      expect(hi('elbowSupport'), `${stance}: support elbow above the shoulder`).toBeLessThan(ceiling)

      // The gun is in front of the shooting eye. Not ON its axis, and it
      // should not be: a two-handed pistol sits between the hands, which is
      // slightly right of the midline, while the head stays central — a real
      // shooter closes the rest by tilting or by shooting with both eyes, and
      // neither is worth contorting a blocky character for. 8.4 cm at half a
      // metre is under 10°, and it was 12 cm.
      //
      // MOVING it opens up, and unlike the rifle that is not a defect to fix.
      // A rifle is bolted to a shoulder, so its seat rides the chest and the
      // gun bobs with the body; a pistol is held out in front of a body that
      // bobs underneath it, which is what stabilising a weapon looks like. The
      // head moving behind a steady gun is the READ, so the ceiling admits it
      // rather than dragging the pistol back onto the gait.
      const still = stance === 'aim, standing' || stance === 'aim, crouched' ||
        stance === 'aim, looking down' || stance === 'aim, looking up'
      expect(hi('eyeOffBarrel'), `${stance}: gun is nowhere near the eye`)
        .toBeLessThan(still ? 0.1 : stance === 'aim, turning' ? 0.16 : 0.14)

      // …and the arm chain actually REACHES the pin it is solving for. This is
      // the one that caught the elbow swivel being fake: rotating about
      // bone-space Y left the hand short and the drawn weapon — riding that
      // hand — 21 cm from where the sim had put it.
      expect(hi('driftFromPin'), `${stance}: the drawn gun is not where the sim put it`)
        .toBeLessThan(0.09)
    }

    // THE SIGHT LINE HOLDS ACROSS STANCES, which is what `WieldMount.follow`
    // buys and what nothing here measured before it.
    //
    // A pistol has no seat, so it stayed pinned where the sim put it — on the
    // RIGID CAPSULE, which cannot bob, fold or lean — while the eye it is meant
    // to sit under rides the drawn head, which does all three. Every stance
    // therefore had its own answer: measured on the shipped numbers the aimed
    // barrel sat 4.8 cm above the eye standing and 23.6 crouch-walking, an
    // 18.8 cm swing between two poses the player switches between constantly.
    //
    // The per-stance ceilings above cannot see that: each is satisfied by a
    // gun in a different place. This is the one that says they agree.
    const stanceOff = [...samples.values()].map(
      (rows) => rows.reduce((s2, r) => s2 + r.eyeOffBarrel, 0) / rows.length,
    )
    expect(Math.max(...stanceOff) - Math.min(...stanceOff), 'the gun sits in the same place in every stance')
      .toBeLessThan(0.05)

    // Inertia, same contract as the rifle's: welded standing, trailing turning.
    const lagOf = (stance: string): number => Math.max(...samples.get(stance)!.map((r) => r.lagFromPin))
    expect(lagOf('aim, standing'), 'a still pistol sits on its pin').toBeLessThan(1)
    expect(lagOf('aim, turning'), 'the pistol has mass too').toBeGreaterThan(3)
    expect(lagOf('aim, turning'), '…but is never left behind').toBeLessThan(12)
    stage.dispose()
  }, 180_000)
})
