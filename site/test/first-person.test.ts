import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Buttons, Registry, neutralInput, type InputFrame } from '@schizo/engine'
import { buildStage, type Scenario, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * What a weapon looks like from INSIDE the head (`WieldViewmodel`).
 *
 * A third-person hold is authored against the shoulders, and it is the wrong
 * pose the moment the camera moves into them. Measured on the shipped poses,
 * with the camera at the eye:
 *
 *   - the aimed RIFLE's nearest geometry sat at 0.038 m against a 0.05 m near
 *     plane — its own stock, because the mount seats the plate in the shoulder
 *     pocket and the shoulder pocket is where the camera now is. Clipped, and
 *     what survived spanned nearly five half-widths of screen;
 *   - the aimed PISTOL sat dead on the crosshair (screen x −0.03..0.03),
 *     covering the thing being aimed at, because the isoceles puts it under the
 *     shooting eye and it has no sights to look through;
 *   - and only the RIGHT arm drew, so every two-handed weapon in the kit was
 *     one-handed in here.
 *
 * None of that is the mount misbehaving. It is the mount working exactly as
 * designed for a camera it was not designed for, which is why first person gets
 * its own placement instead of a correction to the third-person one.
 *
 * The screen box below is in half-heights: ±1 is the edge of the frame, and
 * (0, 0) is the crosshair.
 */

const NEAR = 0.05 // the app's camera near plane (render/view.ts)
const FOV = 75
const EYE_H = 0.7 // camEyeH

const f = (mut?: (fr: InputFrame) => void): InputFrame => {
  const fr = neutralInput()
  mut?.(fr)
  return fr
}

const scenario = (def: string): Scenario => ({
  name: `first person ${def}`,
  group: 'Gear',
  studioOnly: true,
  ticks: 460,
  props: [{ def, pos: [0, 0.3, -2.5] }],
  input: (t) => {
    if (t < 60) return f()
    if (t < 90) return f((fr) => (fr.move = [0, 0, -0.5]))
    if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
    if (t < 240) return f() // the ready carry
    if (t < 340) return f((fr) => (fr.buttons = Buttons.AIM)) // aimed, level
    if (t < 400) return f((fr) => { fr.buttons = Buttons.AIM; fr.pitch = -0.6 }) // aimed down
    return f((fr) => { fr.buttons = Buttons.AIM; fr.move = [0, 0, -0.7] }) // aimed, walking
  },
})

const STANCES: [name: string, from: number, to: number][] = [
  ['ready', 200, 235],
  ['aimed', 300, 335],
  ['aimed down', 370, 395],
  ['aimed walking', 430, 455],
]

interface Shot {
  /** Screen bounds of everything drawn in first person, in half-heights. */
  x0: number; x1: number; y0: number; y1: number
  /** Nearest drawn geometry, and whether anything fell behind the lens. */
  nearest: number
  behind: number
  hands: number
}

describe('first person', () => {
  for (const def of ['deagle', 'rifle']) {
    it(`${def}: clear of the near plane, clear of the crosshair, in both hands`, async () => {
      const registry = new Registry()
      for (const [name, d] of Object.entries(defs)) registry.register(name, d)
      registry.register('player', defs.pawn)
      const stage: Stage = await buildStage(scenario(def), new THREE.Scene(), {
        registry,
        views: { ...views, player: views.pawn },
      })

      const samples = new Map<string, Shot[]>()
      for (let t = 0; t <= 458; t++) {
        // The camera the rig places the viewmodel against, from THIS pawn's
        // eye — set before the step, exactly as the app builds `fpView`.
        const pawn = stage.world.entities.get(stage.pawnId)!
        const rec = stage.world.bodies.get(pawn.partIds.get('body')!)!
        const q = new THREE.Quaternion(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3])
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pawn.aimPitch))
        stage.fp = {
          entity: stage.pawnId,
          pos: [rec.currPos[0], rec.currPos[1] + EYE_H, rec.currPos[2]],
          quat: [q.x, q.y, q.z, q.w],
        }
        stage.rig.hiddenEntities.add(stage.pawnId)
        stage.stepOne(t)

        const stance = STANCES.find(([, a, b]) => t >= a && t < b)?.[0]
        if (!stance) continue
        const gun = [...stage.world.entities.values()].find((e) => e.def.wieldable)
        const gunBones = gun ? stage.rig.boneWorldOf(gun.id) : undefined
        const pawnBones = stage.rig.boneWorldOf(stage.pawnId)
        if (!gun || !gunBones || !pawnBones) continue

        const inv = new THREE.Matrix4()
          .compose(new THREE.Vector3(...stage.fp.pos), q, new THREE.Vector3(1, 1, 1))
          .invert()
        const fovT = Math.tan((FOV * Math.PI) / 360)
        const shot: Shot = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity, nearest: Infinity, behind: 0, hands: 0 }
        // `depth` is the assertion set — the weapon and the hands, the things
        // that must stay in front of the lens. A FOREARM's bone pivot is the
        // ELBOW, which is behind the eye in first person on any real body and
        // on this one; it belongs in the screen bounds and nowhere near the
        // near-plane check.
        const add = (m: THREE.Matrix4, depth: boolean): void => {
          const p = new THREE.Vector3().setFromMatrixPosition(m).applyMatrix4(inv)
          const d = -p.z
          if (d <= 0) { if (depth) shot.behind++; return }
          if (depth) shot.nearest = Math.min(shot.nearest, d)
          const hh = fovT * d
          shot.x0 = Math.min(shot.x0, p.x / (hh * (16 / 9)))
          shot.x1 = Math.max(shot.x1, p.x / (hh * (16 / 9)))
          shot.y0 = Math.min(shot.y0, p.y / hh)
          shot.y1 = Math.max(shot.y1, p.y / hh)
        }
        for (const [, m] of gunBones) add(m, true)
        { const m = pawnBones.get('handR'); if (m) add(m, true) }
        { const m = pawnBones.get('foreArmR'); if (m) add(m, false) }
        // The support hand only DRAWS while it is on the weapon (FP_SUPPORT_BONES).
        const supportOn = (stage.rig as unknown as { instances: Map<number, { supportOn: number }> })
          .instances.get(stage.pawnId)?.supportOn ?? 0
        if (supportOn > 0.3) {
          shot.hands = 2
          { const m = pawnBones.get('handL'); if (m) add(m, true) }
          { const m = pawnBones.get('foreArmL'); if (m) add(m, false) }
        } else {
          shot.hands = 1
        }
        samples.set(stance, [...(samples.get(stance) ?? []), shot])
      }

      expect(samples.size, 'every stance was reached').toBe(STANCES.length)

      for (const [stance, rows] of samples) {
        const hi = (k: keyof Shot): number => Math.max(...rows.map((r) => r[k]))
        const lo = (k: keyof Shot): number => Math.min(...rows.map((r) => r[k]))

        // THE ONE THIS IS ABOUT, twice over. Nothing may fall behind the lens,
        // and nothing may come within a comfortable margin of the near plane —
        // the aimed rifle's stock measured 0.038 against a plane at 0.05, which
        // is geometry being sliced open in front of the player.
        expect(hi('behind'), `${def} ${stance}: geometry behind the camera`).toBe(0)
        expect(lo('nearest'), `${def} ${stance}: geometry at the near plane`)
          .toBeGreaterThan(NEAR * 2)

        // …and the crosshair stays clear. A weapon that covers the point you
        // are aiming at is the complaint this whole pass came from.
        for (const r of rows) {
          const coversCentre = r.x0 < 0.02 && r.x1 > -0.02 && r.y0 < 0.02 && r.y1 > -0.02
          expect(coversCentre, `${def} ${stance}: the viewmodel covers the crosshair`).toBe(false)
        }

        // It is also still ON screen — a viewmodel nudged entirely out of frame
        // would satisfy everything above and show the player nothing.
        expect(lo('y0'), `${def} ${stance}: nothing of the weapon is in frame`).toBeLessThan(1)
        expect(hi('y1'), `${def} ${stance}: the weapon left the frame`).toBeGreaterThan(-1)
      }

      // How many hands are DRAWN in here, which is a per-weapon decision and
      // not a bug either way (`WieldViewmodel.hideSupport`). The rifle shows
      // both: its grip and forend sockets are 16 cm apart, so two box hands
      // land as two hands. The pistol shows one, because its sockets are 4.5 cm
      // apart and box hands that close can only intersect — at viewmodel range
      // that read as a knot of overlapping wedges with the grip lost inside it.
      // Asserted per weapon rather than relaxed to "1 or 2", so flipping the
      // flag by accident fails here instead of shipping.
      const drawnHands = Math.max(...samples.get('aimed')!.map((r) => r.hands))
      expect(drawnHands, `${def}: wrong number of hands drawn in first person`)
        .toBe(def === 'deagle' ? 1 : 2)
      stage.dispose()
    }, 180_000)
  }
})
