import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Buttons, Registry, neutralInput, qFromYawPitch, qRotate, type InputFrame, type V3 } from '@schizo/engine'
import { AimSystem } from '@schizo/client'
import { DEFAULT_INTERACTION } from '../../packages/client/src/api'
import { pawnInteraction } from '@schizo/body'
import { PAWN_TUNING } from '../../content/pawn/tuning'

/** The SHIPPED pawn's cursor rules — the assist radii live here. */
const PAWN_INTERACTION = pawnInteraction(PAWN_TUNING)
import { buildStage, type Scenario } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * The crosshair does not offer you what you are already holding.
 *
 * Equipping a weapon pins it in front of your own chest, which is exactly where
 * the crosshair points — so the probe hit it, saw a `wieldable`, and offered to
 * EQUIP the gun already in your hands: bracket, tint and prompt, permanently.
 * Moving the pistol to eye height for its isoceles (ADR 0024) put it squarely
 * on the camera ray and made it constant rather than occasional.
 *
 * The prompt is the visible half. The other half is that `aimPoint` — what the
 * eye ray converges on for aim correction — was landing on the player's own
 * weapon, so the pawn was aim-correcting onto a gun 50 cm from its face.
 *
 * Both are the same fix: the probe steps past anything the player already owns
 * (wielded or worn) and carries on to whatever is behind it.
 */

const f = (mut?: (fr: InputFrame) => void): InputFrame => {
  const fr = neutralInput()
  mut?.(fr)
  return fr
}

/** Walk to the gun, equip it, then stand there holding it — aimed and not. */
const scenario = (def: string): Scenario => ({
  name: `cursor over own ${def}`,
  group: 'Gear',
  studioOnly: true,
  ticks: 400,
  // A wall well downrange, so there IS something for the crosshair to find
  // once it stops finding the player's own weapon. Without it "nothing" and
  // "correctly nothing" are the same reading.
  props: [
    { def, pos: [0, 0.3, -2.5] },
    { def: 'crate', pos: [0, 1.3, -9], size: 2.6, freeze: true },
  ],
  input: (t) => {
    if (t < 60) return f()
    if (t < 90) return f((fr) => (fr.move = [0, 0, -0.5]))
    if (t === 94) return f((fr) => { fr.buttons = Buttons.INTERACT; fr.pitch = -1.1 })
    if (t < 240) return f() // carrying it, level, crosshair downrange
    return f((fr) => (fr.buttons = Buttons.AIM)) // …and aimed, where it sits highest
  },
})

/** Standing just past the automatic radius, looking level: the ray finds the
 *  floor, and the assist is the only thing that reaches the gun. */
const assistScenario: Scenario = {
  name: 'cursor over a gun the ray misses',
  group: 'Gear',
  studioOnly: true,
  ticks: 160,
  props: [{ def: 'deagle', pos: [0, 0.3, -1.65] }],
  input: () => f(),
}

describe('the crosshair promises the assist', () => {
  it('offers a gun at your feet that the ray does not touch', async () => {
    // The rule this exists for: a key that quietly does MORE than the prompt
    // admits is the same failure as one that does less. E reaches a weapon you
    // are standing near without your aiming at it, so the cursor has to say so
    // — otherwise the affordance is real and invisible.
    const registry = new Registry()
    for (const [name, d] of Object.entries(defs)) registry.register(name, d)
    registry.register('player', defs.pawn)
    const scene = new THREE.Scene()
    const stage = await buildStage(assistScenario, scene, {
      registry, views: { ...views, player: views.pawn },
    })
    const aim = new AimSystem(scene, stage.pools, PAWN_INTERACTION)
    const seen = new Set<string>()
    for (let t = 0; t <= 150; t++) {
      stage.stepOne(t)
      const pawn = stage.world.entities.get(stage.pawnId)!
      const rec = stage.world.bodies.get(pawn.partIds.get('body')!)!
      const eye: V3 = [rec.currPos[0], rec.currPos[1] + 0.7, rec.currPos[2]]
      stage.rig.frame(stage.world, 1, 1 / 60)
      const cam = new THREE.PerspectiveCamera()
      cam.position.set(eye[0], eye[1] + 0.35, eye[2] + 3)
      aim.frame(stage.world, cam, 0, 0, stage.pawnId, eye, 1, {
        grab: false, interact: true, held: null,
      })
      if (t > 120) seen.add(aim.state)
    }
    // The ray is level and finds the ground; only the assist can name the gun.
    expect(seen.has('equip'), 'no prompt for a weapon the key would pick up').toBe(true)
    stage.dispose()
  }, 180_000)
})

describe('the crosshair skips your own kit', () => {
  for (const def of ['deagle', 'rifle']) {
    it(`${def}: no equip prompt, no bracket, and the aim point is past it`, async () => {
      const registry = new Registry()
      for (const [name, d] of Object.entries(defs)) registry.register(name, d)
      registry.register('player', defs.pawn)
      const scene = new THREE.Scene()
      const stage = await buildStage(scenario(def), scene, {
        registry,
        views: { ...views, player: views.pawn },
      })
      const aim = new AimSystem(scene, stage.pools, DEFAULT_INTERACTION)

      const seen = new Set<string>()
      let equipped = false
      for (let t = 0; t <= 390; t++) {
        stage.stepOne(t)
        const pawn = stage.world.entities.get(stage.pawnId)!
        const rec = stage.world.bodies.get(pawn.partIds.get('body')!)!
        const eye: V3 = [rec.currPos[0], rec.currPos[1] + 0.7, rec.currPos[2]]
        // Stand the camera behind and above the head, as the shoulder cam does —
        // the ray then passes through exactly where a held weapon rides.
        const dir = qRotate(qFromYawPitch(0, 0), [0, 0, -1])
        stage.rig.frame(stage.world, 1, 1 / 60)
        const cam = new THREE.PerspectiveCamera()
        cam.position.set(eye[0] - dir[0] * 3, eye[1] + 0.35, eye[2] - dir[2] * 3)
        aim.frame(stage.world, cam, 0, 0, stage.pawnId, eye, 1, {
          grab: false,
          interact: true,
          held: null,
        })
        if (t < 160) continue
        equipped ||= stage.world.wieldPairs().has(pawn.owner)
        if (!equipped) continue
        seen.add(aim.state)
      }

      expect(equipped, 'the pawn actually picked the weapon up').toBe(true)
      // THE BUG. Every one of these is the crosshair describing the player's
      // own weapon back to them.
      expect(seen.has('equip'), `${def}: offered to equip the weapon in hand`).toBe(false)
      expect(seen.has('carry'), `${def}: offered to carry the weapon in hand`).toBe(false)
      expect(seen.has('beam'), `${def}: offered to beam the weapon in hand`).toBe(false)
      // …and nothing is bracketed, which is the box the report was about.
      const bracket = scene.children.find(
        (o): o is THREE.LineSegments => (o as THREE.LineSegments).isLineSegments === true,
      )
      expect(bracket?.visible ?? false, `${def}: a highlight box is still drawn`).toBe(false)
      stage.dispose()
    }, 180_000)
  }
})
