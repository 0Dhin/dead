import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { STOCK_MOVES } from '@schizo/client/moves'
import { Registry, qRotate, type V3 } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { views as fixtureViews } from '../../engine/test/fixtures/views'
import { buildStage, SCENARIOS } from '@schizo/stage'
import { DEFAULT_PAWN_TUNING, pawnEntity, pawnView } from '../src'
import { dollCrash } from '../src/doll'
import { dollJoints } from '../src/muscle'
import { withRiseIntent } from './fixtures'
import { deagle } from './fixtures/weapons/deagle'
import { rifle } from './fixtures/weapons/rifle'
import type { DollState } from '../src'

/**
 * The doll must stay a BODY — through the tumble, through the get-up, and
 * through the regime change back to standing.
 *
 * Reported from play as "getting up from ragdoll our character will flail
 * around briefly but then go back into its spot". It is not a flail: on the
 * tick the standing regime resumes, the pin drags a SOLVER-IMMOVABLE pelvis
 * (`deriveUpright` locks it) onto the capsule, and if the two had drifted
 * apart the joint chain has to reconcile a rigid displacement against an
 * infinite-mass root inside one step. The far end of the longest chain absorbs
 * it. Measured on the crash below: the left elbow, a 0.332 m constraint,
 * separated to 4.223 m for one tick — 12.7× — before snapping back.
 *
 * Asserted as ANATOMY rather than as a number: two jointed segments' centres
 * can be at most `|anchorA| + |anchorB|` apart, because each anchor is that
 * body's centre-to-joint offset. Past that the joint has come apart, whatever
 * put it there — which is what makes this worth having as a standing guard and
 * not just a fix's receipt. (It has already earned that: it caught a CCD
 * experiment that stopped the tunnelling it was aimed at and tore the HIP
 * 0.430 m open during ordinary tumbles.)
 */

const liveRegistry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities))
    r.register(name, name === 'player' ? pawnEntity(DEFAULT_PAWN_TUNING, { wield: true }) : def)
  r.register('deagle', deagle)
  r.register('rifle', rifle)
  return r
}
const livePawn = pawnView()
const liveViews = { ...fixtureViews, player: { ...livePawn, rig: { ...livePawn.rig!, moves: STOCK_MOVES } } }

/** Each joint and the furthest its two segment CENTRES may be apart — read off
 *  the sim's own table, so no magic numbers and it follows the morph. NOT the
 *  rest distance: a spherical joint legitimately changes the centre gap as the
 *  limb swings (a thigh about a hip does it by a quarter of a metre), so the
 *  reach of the anchors is the only bound anatomy actually imposes. */
const LIMITS = Object.entries(dollJoints()).map(([name, j]) => {
  const jd = j as unknown as { a: string; b: string; anchorA: V3; anchorB: V3 }
  const len = (v: V3): number => Math.hypot(v[0], v[1], v[2])
  return { name, a: jd.a, b: jd.b, max: len(jd.anchorA) + len(jd.anchorB) }
})

/** Joints are compliant, not rigid, and a violent tumble legitimately stretches
 *  one. A hand's width past the anchors' reach is generous for that and still
 *  an order of magnitude under the 3.9 m the reported bug opened up. */
const SLACK = 0.25

describe('the doll stays a body', () => {
  it('no joint separates through a crash, a get-up, and the hand-back', async () => {
    // Several crash poses, because the ejection is pose-dependent — [-8, 2, 5]
    // is the one it was first measured on and is in here on purpose.
    for (const v of [[-8, 2, 5], [6, 3, -4], [10, 0, 0], [2, 0, -12]] as V3[]) {
      const sc = SCENARIOS.find((x) => x.name === 'idle')!
      let stRef: { doll: DollState } | null = null
      const stage = await buildStage(withRiseIntent(sc, () => stRef as never), new THREE.Scene(), { registry: liveRegistry(), views: liveViews })
      for (let t = 0; t < 119; t++) stage.stepOne(t)

      const ent = stage.world.entities.get(stage.pawnId)!
      const st = ent.state as unknown as { doll: DollState }
      stRef = st
      ent.ctx.part('body').setVelocity(v)
      dollCrash(ent.ctx, st as never)

      const at = (n: string): V3 | null => {
        const rec = stage.world.bodies.get(ent.partIds.get(n) ?? -1)
        return rec ? [rec.currPos[0], rec.currPos[1], rec.currPos[2]] : null
      }
      let worst = { name: '-', over: -Infinity, t: -1 }
      let handed = -1
      let t = 119
      // Runs PAST the hand-back on purpose: the ejection lands on the tick the
      // standing regime resumes, which is one after mode leaves 1.
      for (; t < 1000; t++) {
        stage.stepOne(t)
        if (handed < 0 && st.doll.mode !== 1) handed = t
        if (handed >= 0 && t > handed + 30) break
        for (const j of LIMITS) {
          const pa = at(j.a)
          const pb = at(j.b)
          if (!pa || !pb) continue
          const over = Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]) - j.max
          if (over > worst.over) worst = { name: j.name, over, t: t - 119 }
        }
      }
      stage.dispose()
      expect(handed, `crash ${v}: the body handed back`).toBeGreaterThan(0)
      expect(
        worst.over,
        `crash ${v}: ${worst.name} pulled ${worst.over.toFixed(3)} m past its anchors' reach at tick ${worst.t}`,
      ).toBeLessThan(SLACK)
    }
  }, 180_000)

  it('a tumbling body curls and guards its head — PROTECT is visible', async () => {
    // The Euphoria self-preservation read, measured rather than assumed: the
    // TUMBLE phase's PROTECT pose commands elbows 2.3 / knees 1.7, and the
    // physical body reaches them (elbow measured AT 2.30, knees past target).
    // Pinned because §11 found the SETTLED state ignores its muscles — this
    // is the proof the TUMBLING one does not, and the boundary between them
    // is the open investigation's edge.
    const sc = SCENARIOS.find((x) => x.name === 'idle')!
    let stRef: { doll: DollState } | null = null
    const stage = await buildStage(withRiseIntent(sc, () => stRef as never), new THREE.Scene(), { registry: liveRegistry(), views: liveViews })
    for (let t = 0; t < 119; t++) stage.stepOne(t)
    const ent = stage.world.entities.get(stage.pawnId)!
    const st = ent.state as unknown as { doll: DollState }
    stRef = st
    ent.ctx.part('body').setVelocity([14, 2, 0])
    const fold = (a: string, b: string): number => {
      const A = stage.world.bodies.get(ent.partIds.get(a)!)!
      const B = stage.world.bodies.get(ent.partIds.get(b)!)!
      const ay = qRotate([A.currRot[0], A.currRot[1], A.currRot[2], A.currRot[3]], [0, 1, 0] as V3)
      const by = qRotate([B.currRot[0], B.currRot[1], B.currRot[2], B.currRot[3]], [0, 1, 0] as V3)
      return Math.acos(Math.max(-1, Math.min(1, ay[0] * by[0] + ay[1] * by[1] + ay[2] * by[2])))
    }
    let elbowMax = 0
    let kneeMax = 0
    let tumbleTicks = 0
    for (let t = 119; t < 320; t++) {
      stage.stepOne(t)
      if (st.doll.mode === 1 && st.doll.bh.phase === 1) {
        tumbleTicks++
        elbowMax = Math.max(elbowMax, fold('armL', 'foreArmL'), fold('armR', 'foreArmR'))
        kneeMax = Math.max(kneeMax, fold('thighL', 'shinL'), fold('thighR', 'shinR'))
      }
    }
    stage.dispose()
    expect(tumbleTicks, 'the crash tumbled').toBeGreaterThan(20)
    expect(elbowMax, 'arms curl to guard the head').toBeGreaterThan(1.6)
    expect(kneeMax, 'knees draw up').toBeGreaterThan(1.2)
  }, 120_000)
})
