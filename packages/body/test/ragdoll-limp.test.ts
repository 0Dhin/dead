import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { STOCK_MOVES } from '@schizo/client/moves'
import { Registry } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { views as fixtureViews } from '../../engine/test/fixtures/views'
import { buildStage } from '@schizo/stage'
import { SCENARIOS } from '@schizo/stage'
import { DEFAULT_PAWN_TUNING, pawnEntity, pawnView } from '../src'
import { withRiseIntent } from './fixtures'
import { deagle } from './fixtures/weapons/deagle'
import { rifle } from './fixtures/weapons/rifle'
import type { PlayerState } from '../src'

/**
 * Nothing on a ragdoll may freeze (review 2026-08 M1).
 *
 * The bug was total: the drawn ankle sat at EXACTLY 10.124° for all 280 ticks
 * of a tumble, and the elbow at 11.063°, while the knee between them swung
 * 0.09° → 110.9°. Feet and hands were rigid attachments on a tumbling
 * skeleton. Two independent causes, and this suite covers both:
 *
 *   1. The FK dispatch's RAGDOLL branch wrote no targets at all, and the
 *      easing loop only walks bones present in the target map — so untracked
 *      bones kept their last pre-crash angle. `RAGDOLL_LIMP` gives them
 *      somewhere to relax toward.
 *   2. The doll had no ankle and no elbow to track in the first place. The
 *      13-part anatomy added them.
 *
 * So the asserts are about MOVEMENT, never about a pose — a frozen joint is
 * the failure whatever angle it freezes at — and the second case keeps its
 * own coverage because (1) alone would still look wrong.
 */

const liveRegistry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities))
    r.register(name, name === 'player' ? pawnEntity(DEFAULT_PAWN_TUNING, { wield: true }) : def)
  r.register('deagle', deagle)
  r.register('rifle', rifle)
  return r
}
// The shipped pawn's moves are declared by content (ADR 0005); a test that
// stages `pawnView()` directly has to say so, or the traversal scenarios have
// no traversal.
const livePawn = pawnView()
const liveViews = {
  ...fixtureViews,
  player: { ...livePawn, rig: { ...livePawn.rig!, moves: STOCK_MOVES } },
}

const p = new THREE.Vector3()
const qa = new THREE.Quaternion()
const qb = new THREE.Quaternion()
const s = new THREE.Vector3()
const scratch = new THREE.Quaternion()

/** Relative angle (deg) between two bones' world rotations — the joint. */
const joint = (rig: { boneWorldOf(id: number): ReadonlyMap<string, THREE.Matrix4> | null }, id: number, a: string, b: string): number => {
  const m = rig.boneWorldOf(id)!
  m.get(a)!.decompose(p, qa, s)
  m.get(b)!.decompose(p, qb, s)
  scratch.copy(qa).invert().multiply(qb)
  return (2 * Math.acos(Math.min(1, Math.abs(scratch.w))) * 180) / Math.PI
}

describe('ragdoll limp pose — untracked bones must not freeze', () => {
  it('the ankle and elbow articulate through a tumble', async () => {
    const sc = SCENARIOS.find((x) => x.name === 'idle')!
    let stRef: PlayerState | null = null
    const stage = await buildStage(withRiseIntent(sc, () => stRef as never), new THREE.Scene(), { registry: liveRegistry(), views: liveViews })
    for (let t = 0; t < 119; t++) stage.stepOne(t)

    const ent = stage.world.entities.get(stage.pawnId)!
    const st = ent.state as unknown as PlayerState
    stRef = st
    const { dollCrash } = await import('../src/doll')
    ent.ctx.part('body').setVelocity([6, 3, -4])
    dollCrash(ent.ctx, st)

    const ankle0 = joint(stage.rig, stage.pawnId, 'shinL', 'footL')
    const elbow0 = joint(stage.rig, stage.pawnId, 'armL', 'foreArmL')
    let ankleSwing = 0
    let elbowSwing = 0
    let kneeSwing = 0
    let t = 119
    for (; t < 800 && st.doll.mode === 1; t++) {
      stage.stepOne(t)
      ankleSwing = Math.max(ankleSwing, Math.abs(joint(stage.rig, stage.pawnId, 'shinL', 'footL') - ankle0))
      elbowSwing = Math.max(elbowSwing, Math.abs(joint(stage.rig, stage.pawnId, 'armL', 'foreArmL') - elbow0))
      kneeSwing = Math.max(kneeSwing, joint(stage.rig, stage.pawnId, 'thighL', 'shinL'))
    }

    // The control: the knee has always been doll-tracked, so it must be
    // swinging hard. If this fails the tumble itself broke and the rest is moot.
    expect(kneeSwing).toBeGreaterThan(45)
    // Both of these were EXACTLY 0 for every frame of a 280-tick tumble
    // before the review's fixes — the ankle sat at 10.124° and the elbow at
    // 11.063° from the moment of the crash to the moment the pawn stood up.
    //
    // Two changes moved them, and the thresholds distinguish the two: the
    // limp pose alone got them to 12.8° / 6.1°, giving the joints somewhere
    // to relax TOWARD; real ankles and elbows in the 13-part doll took them
    // to 41° / 136°, because now there is physics on the other end. Set well
    // above the limp-only figures, so silently losing the parts and falling
    // back on the render pose fails here.
    expect(ankleSwing).toBeGreaterThan(20)
    expect(elbowSwing).toBeGreaterThan(40)
    stage.dispose()
  }, 60_000)

  it('bones the doll does NOT track still relax instead of freezing', async () => {
    // With forearms and feet now physical, the limp pose's remaining job is
    // the NECK — the one bone with no doll part behind it whose limp angle
    // isn't already written by something else. (Hands and fingers were never
    // part of the bug: `handTargets` applies HAND_RELAX unconditionally, so
    // they relaxed even while the ankle was frozen solid. Measured: the wrist
    // holds its relax angle to within 1e-5° throughout a tumble, which is
    // correct, so there is nothing to assert about it here.)
    const sc = SCENARIOS.find((x) => x.name === 'idle')!
    const stage = await buildStage(sc, new THREE.Scene(), { registry: liveRegistry(), views: liveViews })
    for (let t = 0; t < 119; t++) stage.stepOne(t)
    const ent = stage.world.entities.get(stage.pawnId)!
    const st = ent.state as unknown as PlayerState
    const { dollCrash } = await import('../src/doll')
    ent.ctx.part('body').setVelocity([5, 2, -3])
    dollCrash(ent.ctx, st)

    const neck0 = joint(stage.rig, stage.pawnId, 'chest', 'neck')
    let neckSwing = 0
    let t = 119
    for (; t < 500 && st.doll.mode === 1; t++) {
      stage.stepOne(t)
      neckSwing = Math.max(neckSwing, Math.abs(joint(stage.rig, stage.pawnId, 'chest', 'neck') - neck0))
    }
    // Eases from square to the limp −0.25 rad ≈ 14°; anything above a degree
    // proves it received a target at all, which is the whole failure mode.
    expect(neckSwing).toBeGreaterThan(5)
    stage.dispose()
  }, 60_000)

  it('an upright pawn is untouched — the limp pose is ragdoll-only', async () => {
    // The goldens' precondition, restated locally: nothing about this change
    // may move a bone while the pawn is standing. Paired runs, no crash.
    const sc = SCENARIOS.find((x) => x.name === 'idle')!
    const stage = await buildStage(sc, new THREE.Scene(), { registry: liveRegistry(), views: liveViews })
    for (let t = 0; t < 200; t++) stage.stepOne(t)
    const ankle = joint(stage.rig, stage.pawnId, 'shinL', 'footL')
    const st = stage.world.entities.get(stage.pawnId)!.state as unknown as PlayerState
    expect(st.doll.mode).toBe(0)
    // Foot IK owns the ankle while standing; the limp table must not appear.
    expect(ankle).toBeLessThan(30)
    stage.dispose()
  }, 60_000)
})
