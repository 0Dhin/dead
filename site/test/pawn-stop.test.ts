import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Registry, neutralInput, type InputFrame } from '@schizo/engine'
import { buildStage, SCENARIOS, type Scenario, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * A STOP IS A TRANSITION, NOT A CUT (ADR 0112).
 *
 * The report: "when we are walking forwards, sideways, whatever and then we
 * stop really fast, our character doesn't transition into the idle pose
 * nicely, it sort of teleports". Measured on the studio's `sprint stop`, three
 * things happened on the frame the rig's speed crossed its idle line:
 *
 *   · the foot the stride had left in the air was planted under the hip —
 *     559 mm back and 170 mm down in a sixtieth of a second;
 *   · the standing idle entered at its full weight shift — 55 mm of pelvis;
 *   · and two frames earlier the stop-settle had landed at full depth on the
 *     frame it fired — 30–43 mm of the whole body.
 *
 * These pin the SHAPE of the fix on every direction a body can stop from: no
 * bone crosses more of the body in one frame than a stride does, the pelvis
 * never steps, and the feet come to rest planted within half a second.
 */

const f = (mut?: (fr: InputFrame) => void): InputFrame => {
  const fr = neutralInput()
  mut?.(fr)
  return fr
}
const mv = (x: number, z: number) => f((fr) => { fr.move = [x, 0, z] })

/** The stop scenarios: the studio's sprint stop, and a run, a strafe, a
 *  backpedal and a diagonal that all let go of the stick at t 150. */
const STOPS: Scenario[] = [
  SCENARIOS.find((s) => s.name === 'sprint stop')!,
  { name: 'run stop', group: 'Ground', ticks: 220, input: (t) => (t < 40 ? f() : t < 150 ? mv(0, -1) : f()) },
  { name: 'strafe stop', group: 'Ground', ticks: 220, input: (t) => (t < 40 ? f() : t < 150 ? mv(1, 0) : f()) },
  { name: 'back stop', group: 'Ground', ticks: 220, input: (t) => (t < 40 ? f() : t < 150 ? mv(0, 1) : f()) },
  { name: 'diagonal stop', group: 'Ground', ticks: 220, input: (t) => (t < 40 ? f() : t < 150 ? mv(0.7, -0.7) : f()) },
]

const BONES = ['pelvis', 'chest', 'head', 'handL', 'handR', 'footL', 'footR'] as const

interface Row {
  t: number
  speed: number
  /** Bone positions relative to the capsule, in its yaw frame. */
  rel: Record<string, THREE.Vector3>
  settle: number
  planted: [boolean, boolean]
  stepping: [boolean, boolean]
}

const stageOf = async (sc: Scenario): Promise<Stage> => {
  const registry = new Registry()
  for (const [n, def] of Object.entries(defs)) registry.register(n, def)
  registry.register('player', defs.pawn)
  return buildStage(sc, new THREE.Scene(), { registry, views: { ...views, player: views.pawn } })
}

const run = async (sc: Scenario): Promise<Row[]> => {
  const stage = await stageOf(sc)
  const rows: Row[] = []
  const q = new THREE.Quaternion()
  for (let t = 0; t <= sc.ticks; t++) {
    stage.stepOne(t)
    const ent = stage.world.entities.get(stage.pawnId)!
    const rec = stage.world.bodies.get(ent.partIds.values().next().value!)!
    const bones = stage.rig.boneWorldOf(stage.pawnId)!
    const inst = (stage.rig as unknown as { instances: Map<number, {
      settle: number
      footL: { planted: boolean; stepT: number }
      footR: { planted: boolean; stepT: number }
    }> }).instances.get(stage.pawnId)!
    const lv = rec.rb.linvel()
    q.set(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3]).invert()
    const rel: Record<string, THREE.Vector3> = {}
    for (const b of BONES) {
      rel[b] = new THREE.Vector3().setFromMatrixPosition(bones.get(b)!)
      rel[b].x -= rec.currPos[0]
      rel[b].y -= rec.currPos[1]
      rel[b].z -= rec.currPos[2]
      rel[b].applyQuaternion(q)
    }
    rows.push({
      t, speed: Math.hypot(lv.x, lv.z), rel, settle: inst.settle,
      planted: [inst.footL.planted, inst.footR.planted],
      stepping: [inst.footL.stepT >= 0, inst.footR.stepT >= 0],
    })
  }
  stage.dispose()
  return rows
}

/** The largest one-frame move of `bone` relative to the body over [from, to]. */
const worstStep = (rows: Row[], bone: string, from: number, to: number): { mm: number; t: number } => {
  let mm = 0
  let at = from
  for (let t = from + 1; t <= to; t++) {
    const d = rows[t]!.rel[bone]!.distanceTo(rows[t - 1]!.rel[bone]!) * 1000
    if (d > mm) {
      mm = d
      at = t
    }
  }
  return { mm, t: at }
}

describe('a stop is a transition (ADR 0112)', () => {
  for (const sc of STOPS) {
    it(`${sc.name}: nothing teleports, and the feet come to rest`, async () => {
      const rows = await run(sc)
      // The stride's own worst frame, while moving flat out — the bar a stop
      // is measured against. A sprinting foot crosses ~180 mm of body a frame.
      const stride = Math.max(worstStep(rows, 'footL', 100, 148).mm, worstStep(rows, 'footR', 100, 148).mm)
      expect(stride, 'the reference stride did not move').toBeGreaterThan(30)
      // Through the stop, no foot moves faster than it did in the stride. It
      // used to cross 559 mm in one frame, three times the stride's worst.
      for (const foot of ['footL', 'footR'] as const) {
        const w = worstStep(rows, foot, 148, 200)
        expect(w.mm, `${foot} jumped ${w.mm.toFixed(0)} mm at t${w.t} (stride worst ${stride.toFixed(0)})`).toBeLessThan(stride * 1.15)
      }
      // The pelvis never steps: the settle ramps, the weight shift eases in,
      // the sink lets go over a few frames. 30 mm is the sprint's own worst
      // per-frame bob, and nothing a stop does should exceed a stride.
      const p = worstStep(rows, 'pelvis', 148, 200)
      expect(p.mm, `the pelvis jumped ${p.mm.toFixed(0)} mm at t${p.t}`).toBeLessThan(30)
      // …and the settle RAMPS: on the frame it fires it is under half depth.
      const fire = rows.findIndex((r, i) => i > 148 && r.settle > 0.01 && rows[i - 1]!.settle <= 0.01)
      if (fire > 0) expect(rows[fire]!.settle, 'the settle landed at full depth on its first frame').toBeLessThan(0.5)
      // Half a second after the body stops, both feet are planted and still.
      const still = rows.findIndex((r, i) => i > 148 && r.speed < 0.05)
      expect(still, 'the body never stopped').toBeGreaterThan(0)
      const rest = rows[still + 30]!
      expect(rest.planted, `at t${rest.t} the feet are ${rest.planted}`).toEqual([true, true])
      expect(rest.stepping, `at t${rest.t} a foot is still stepping`).toEqual([false, false])
    }, 60_000)
  }
})
