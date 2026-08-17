import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Buttons, Registry, neutralInput, type InputFrame } from '@schizo/engine'
import { buildStage, type Scenario, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * How the rifle SITS on the body — the geometry `WieldMount` exists to hold
 * (ADR 0024), measured through the live rifle and the live pawn rig in every
 * aimed stance the player can ask for.
 *
 * These are the numbers the mount was written against, and every one of them
 * failed before it. Aimed and standing, measured on the old yaw-frame pin:
 *
 *   - the buttplate sat 11.5 cm INSIDE the chest — the pocket was authored as
 *     a constant offset from the capsule centre, which cannot see the shoulder;
 *   - the firing hand was 0.20 m from the shoulder joint on a 0.58 m arm, so
 *     the elbow folded to 154° and flung itself above the shoulder;
 *   - the off hand never reached the weapon at all: the forend sat 1.30× the
 *     arm's length away and the hand floated 18 cm off the wood, while
 *     `supportRest: 1` said the carry was two-handed;
 *   - and crouch-walking, the drawn rifle pointed 42° off the look with the
 *     stock swinging out through the character's back.
 *
 * The bullets were always fine, which is why none of it showed up in a test
 * until this one: `fireShot` converges on the crosshair from the SIM pin, so a
 * weapon drawn anywhere at all still shoots straight. What is measured here is
 * only what a player can see.
 *
 * Ceilings, not pins — gait, sway and recoil are in the loop, so exact values
 * drift with any deliberate feel change. Each carries the value measured when
 * it was written.
 */

const f = (mut?: (fr: InputFrame) => void): InputFrame => {
  const fr = neutralInput()
  mut?.(fr)
  return fr
}

/** Every stance that mounts the weapon, and the window each is settled in. */
const STANCES: [name: string, from: number, to: number][] = [
  ['aim, standing', 280, 330],
  ['aim, walking', 400, 450],
  ['aim, crouched', 520, 570],
  ['aim, crouch-walking', 640, 690],
  ['aim, looking down', 780, 820],
  ['aim, looking up', 880, 920],
  // A HELD turn. The mount lags the look on purpose now (weapon inertia), so
  // this is the stance that bounds how much: a muzzle allowed to trail is a
  // muzzle that can be left behind, and the difference between mass and a
  // detached prop is entirely in the ceiling.
  ['aim, turning', 960, 1040],
]

const scenario: Scenario = {
  name: 'rifle mount sweep',
  group: 'Gear',
  ticks: 1120,
  props: [{ def: 'rifle', pos: [0, 0.3, -2.5] }],
  input: (t) => {
    if (t < 60) return f()
    if (t < 90) return f((fr) => (fr.move = [0, 0, -0.5]))
    if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
    if (t < 160) return f()
    if (t < 230) return f((fr) => (fr.move = [0, 0, -0.7])) // two-hand carry walk
    if (t < 340) return f((fr) => (fr.buttons = Buttons.AIM))
    if (t < 460) return f((fr) => { fr.buttons = Buttons.AIM; fr.move = [0, 0, -0.7] })
    if (t === 460) return f((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH))
    if (t < 580) return f((fr) => (fr.buttons = Buttons.AIM))
    if (t < 700) return f((fr) => { fr.buttons = Buttons.AIM; fr.move = [0, 0, -0.7] })
    if (t === 700) return f((fr) => (fr.buttons = Buttons.AIM | Buttons.CROUCH)) // stand back up
    if (t < 760) return f((fr) => (fr.buttons = Buttons.AIM))
    if (t < 830) return f((fr) => { fr.buttons = Buttons.AIM; fr.pitch = -0.7 })
    if (t < 930) return f((fr) => { fr.buttons = Buttons.AIM; fr.pitch = 0.5 })
    if (t < 950) return f((fr) => (fr.buttons = Buttons.AIM))
    // A steady turn at ~1.4 rad/s — brisk, but not a flick, which is the band
    // the lag is tuned for.
    if (t < 1060) return f((fr) => { fr.buttons = Buttons.AIM; fr.yaw = ((t - 950) / 60) * 1.4 })
    return f((fr) => { fr.buttons = Buttons.AIM; fr.yaw = (110 / 60) * 1.4 }) // …and settle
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

// The pawn's own anatomy (content/pawn/view.ts), which is what the ceilings
// below are fractions OF: shoulder→wrist, and the chest box the plate seats on.
const ARM = 0.33 + 0.25
const CHEST_HALF = new THREE.Vector3(0.19, 0.125, 0.12)
const CHEST_MID_Y = 0.125
// The rifle's iron sights, from its view — the line the shooting eye wants.
const SIGHT_REAR: [number, number, number] = [0, 0.098, 0.08]
const SIGHT_FRONT: [number, number, number] = [0, 0.095, -0.43]

interface Sample {
  /** The buttplate in the CHEST frame — the frame the pocket is authored in
   *  and the one the torso box actually lives in (it blades away from the
   *  body frame, which is the whole reason a yaw-frame pocket missed). */
  seat: THREE.Vector3
  /** …and how far inside the chest box that is: > 0 buried, < 0 floating. */
  seatDepth: number
  reachLead: number
  reachSupport: number
  gapSupport: number
  elbowLead: number
  elbowSupport: number
  eyeOffSight: number
  muzzleOffLook: number
  /** How far the DRAWN weapon trails its own sim pin — the inertia, directly. */
  lagFromPin: number
}

describe('rifle mount (ADR 0024)', () => {
  it('seats in the shoulder, in both hands, on the look — every aimed stance', async () => {
    const registry = new Registry()
    for (const [name, def] of Object.entries(defs)) registry.register(name, def)
    registry.register('player', defs.pawn)
    const stage = await buildStage(scenario, new THREE.Scene(), {
      registry,
      views: { ...views, player: views.pawn },
    })
    const samples = new Map<string, Sample[]>()
    let carryGapSupport = 0
    for (let t = 0; t <= 1110; t++) {
      stage.stepOne(t)
      const stance = STANCES.find(([, a, b]) => t >= a && t < b)?.[0]
      const carry = t >= 170 && t < 220
      if (!stance && !carry) continue
      const gun = [...stage.world.entities.values()].find((e) => e.def.wieldable)
      if (!gun) continue
      const root = drawnGunRoot(stage, gun.id)
      const bones = stage.rig.boneWorldOf(stage.pawnId)
      if (!root || !bones) continue
      const at = (n: string): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(bones.get(n)!)
      const spec = gun.def.wieldable!
      const on = (p: readonly number[]): THREE.Vector3 =>
        new THREE.Vector3(p[0], p[1], p[2]).applyMatrix4(root)

      const gripW = on(spec.grip!)
      const supportW = on(spec.support!)
      if (carry) {
        // The ready carry is two-handed by declaration (`supportRest: 1`), so
        // it has to be two-handed in fact — this is the one that was 15 cm out
        // before `supportRest` and the support refinement pass existed.
        carryGapSupport = Math.max(carryGapSupport, at('handL').distanceTo(supportW))
        continue
      }

      const chestInv = bones.get('chest')!.clone().invert()
      const seat = on(spec.mount!.butt!).applyMatrix4(chestInv)
      const shoulderL = at('armL')
      const shoulderR = at('armR')
      const rear = on(SIGHT_REAR)
      const axis = on(SIGHT_FRONT).sub(rear).normalize()
      const toEye = at('eyeR').sub(rear)
      const qDrawn = new THREE.Quaternion().setFromRotationMatrix(root)
      const gunRec = stage.world.bodies.get(gun.partIds.values().next().value!)!
      const qPin = new THREE.Quaternion(gunRec.currRot[0], gunRec.currRot[1], gunRec.currRot[2], gunRec.currRot[3])
      const pawn = stage.world.entities.get(stage.pawnId)!
      const pawnRec = stage.world.bodies.get(pawn.partIds.get('body')!)!
      const look = new THREE.Vector3(0, 0, -1)
        .applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(pawn.aimPitch, 0, 0, 'YXZ')))
        .applyQuaternion(new THREE.Quaternion(pawnRec.currRot[0], pawnRec.currRot[1], pawnRec.currRot[2], pawnRec.currRot[3]))

      const list = samples.get(stance!) ?? []
      list.push({
        seat,
        seatDepth: Math.min(
          CHEST_HALF.x - Math.abs(seat.x),
          CHEST_HALF.y - Math.abs(seat.y - CHEST_MID_Y),
          CHEST_HALF.z - Math.abs(seat.z),
        ),
        reachLead: shoulderR.distanceTo(gripW) / ARM,
        reachSupport: shoulderL.distanceTo(supportW) / ARM,
        gapSupport: at('handL').distanceTo(supportW),
        // Elbow height RELATIVE to its own shoulder: negative is below it,
        // which is where a firing elbow and a support elbow both live.
        elbowLead: at('foreArmR').y - shoulderR.y,
        elbowSupport: at('foreArmL').y - shoulderL.y,
        eyeOffSight: toEye.clone().addScaledVector(axis, -toEye.dot(axis)).length(),
        muzzleOffLook:
          (Math.acos(Math.max(-1, Math.min(1, new THREE.Vector3(0, 0, -1).applyQuaternion(qDrawn).dot(look)))) * 180) /
          Math.PI,
        lagFromPin: (qDrawn.angleTo(qPin) * 180) / Math.PI,
      })
      samples.set(stance!, list)
    }

    expect(samples.size, 'every stance was reached').toBe(STANCES.length)
    expect(carryGapSupport, 'off hand on the forend through the ready carry').toBeLessThan(0.06)

    for (const [stance, rows] of samples) {
      const col = (k: keyof Sample): number[] => rows.map((r) => r[k] as number)
      const hi = (k: keyof Sample): number => Math.max(...col(k))
      const lo = (k: keyof Sample): number => Math.min(...col(k))

      // THE ONE THIS IS ABOUT. The plate belongs against the front of the
      // shoulder: pressed in a little, never buried, never floating off. Front
      // of the chest, not the middle of it — the old pin put it at z ≈ 0.
      // Measured: depth -0.004..+0.003, z -0.117..-0.124.
      expect(hi('seatDepth'), `${stance}: buttplate buried in the torso`).toBeLessThan(0.04)
      expect(lo('seatDepth'), `${stance}: buttplate floating off the shoulder`).toBeGreaterThan(-0.05)
      for (const r of rows) {
        expect(r.seat.z, `${stance}: buttplate is not in FRONT of the chest`).toBeLessThan(-0.05)
        expect(r.seat.x, `${stance}: buttplate is not on the firing side`).toBeGreaterThan(0.05)
      }

      // Both arms hold the thing, and neither is folded shut or stretched
      // straight. The lead arm measured 0.34 of its own length before (elbow at
      // 154°); the support arm measured 1.30 — past straight, i.e. nowhere near.
      expect(lo('reachLead'), `${stance}: firing arm folded into the shoulder`).toBeGreaterThan(0.45)
      expect(hi('reachLead'), `${stance}: firing arm stretched straight`).toBeLessThan(0.9)
      expect(hi('reachSupport'), `${stance}: off hand cannot reach the weapon`).toBeLessThan(0.99)
      expect(hi('gapSupport'), `${stance}: off hand is not on the weapon`).toBeLessThan(0.06)

      // Elbows hang. A two-bone solve with no pole picks its own swivel, and
      // an unreachable target is what used to throw both of them up over the
      // shoulder — so this is really a second reading on the two above.
      expect(hi('elbowLead'), `${stance}: firing elbow above the shoulder`).toBeLessThan(0)
      expect(hi('elbowSupport'), `${stance}: support elbow above the shoulder`).toBeLessThan(0)

      // The head is ON the gun: the shooting eye within a few cm of the line
      // through the sights. Measured 0.013..0.047; it was 0.11..0.16.
      //
      // Mid-turn it is allowed to open up, and for the same reason the muzzle
      // ceiling is: a weapon with inertia TRAILS, and a trailing weapon's
      // sights are not under the eye — that is what the lag looks like from
      // the head's point of view. Alignment is a claim about the settled hold.
      expect(hi('eyeOffSight'), `${stance}: eye is nowhere near the sights`)
        .toBeLessThan(stance === 'aim, turning' ? 0.12 : 0.08)

      // And the drawn weapon points where the player is looking — the one that
      // read 42° crouch-walking while the bullets went true. Mid-turn the
      // inertia is ALLOWED to trail (that is the point of it) but only within
      // the lag's own cap; everywhere else the weapon is on the look.
      expect(hi('muzzleOffLook'), `${stance}: drawn muzzle is off the look`)
        .toBeLessThan(stance === 'aim, turning' ? 14 : 10)
    }

    // …and the inertia is not decorative, measured where it actually lives:
    // how far the DRAWN weapon trails its own sim pin. Standing it should be
    // welded to the pin; turning it should trail, and by a bounded amount.
    // Without the lower bound this suite would happily pin a gun glued to the
    // camera and call the muzzle ceiling above satisfied.
    const lagOf = (stance: string): number =>
      Math.max(...samples.get(stance)!.map((r) => r.lagFromPin))
    expect(lagOf('aim, standing'), 'a still weapon sits exactly on its pin').toBeLessThan(1)
    expect(lagOf('aim, turning'), 'the weapon has mass: a turn leaves it behind').toBeGreaterThan(3)
    expect(lagOf('aim, turning'), '…but it is never left behind').toBeLessThan(12)
    stage.dispose()
  }, 180_000)
})
