import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimFlags, AnimState, Registry } from '@schizo/engine'
import { buildStage, SCENARIOS, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * THE WALL CLIMB (ADR 0109) — a sprint jump into a tall face head-on runs
 * straight up it, and ends one of five ways. Driven through the studio's own
 * scenarios so the frame a test pins is a frame a person can seek to:
 * `/studio/anim/?scenario=wallclimb&t=140`.
 */

interface Trace {
  states: number[]
  ys: number[]
  flags: number[]
  vz: number[]
  /** The drawn pelvis's pitch toward its own facing, degrees, + = top forward. */
  pitch: number[]
  /** Per tick, in the body's own yaw frame: how far each thigh points TOWARD
   *  the face (+1 = horizontal at it), how far each foot SITS toward it
   *  (metres off the body centre), and how far up each arm points (+1 = up). */
  thighFwd: Array<[number, number]>
  footFwd: Array<[number, number]>
  armFwd: Array<[number, number]>
  armUp: Array<[number, number]>
  stage: Stage
}

const up = new THREE.Vector3()
const fwd = new THREE.Vector3()
const scratch = new THREE.Vector3()

const run = async (name: string, until: number): Promise<Trace> => {
  const scenario = SCENARIOS.find((s) => s.name === name)!
  const registry = new Registry()
  for (const [n, def] of Object.entries(defs)) registry.register(n, def)
  registry.register('player', defs.pawn)
  const stage = await buildStage(scenario, new THREE.Scene(), { registry, views: { ...views, player: views.pawn } })
  const trace: Trace = { states: [], ys: [], flags: [], vz: [], pitch: [], thighFwd: [], footFwd: [], armFwd: [], armUp: [], stage }
  for (let t = 0; t <= until; t++) {
    stage.stepOne(t)
    const ent = stage.world.entities.get(stage.pawnId)!
    const rec = stage.world.bodies.get(ent.partIds.values().next().value!)!
    trace.states.push(ent.animState)
    trace.flags.push(ent.animFlags)
    trace.ys.push(rec.currPos[1]!)
    trace.vz.push(rec.rb.linvel().z)
    const bones = stage.rig.boneWorldOf(stage.pawnId)
    const pel = bones?.get('pelvis')
    if (bones && pel) {
      up.set(0, 1, 0).transformDirection(pel)
      fwd.set(0, 0, -1).transformDirection(pel)
      fwd.y = 0
      fwd.normalize()
      trace.pitch.push((Math.atan2(up.dot(fwd), up.y) * 180) / Math.PI)
      // A bone points down its own −Y (the `wallrun-legs` convention).
      const dirF = (n: string): number => scratch.set(0, -1, 0).transformDirection(bones.get(n)!).dot(fwd)
      const dirUp = (n: string): number => -scratch.set(0, -1, 0).transformDirection(bones.get(n)!).y
      const offF = (n: string): number => {
        scratch.setFromMatrixPosition(bones.get(n)!)
        scratch.x -= rec.currPos[0]!
        scratch.y -= rec.currPos[1]!
        scratch.z -= rec.currPos[2]!
        return scratch.dot(fwd)
      }
      trace.thighFwd.push([dirF('thighL'), dirF('thighR')])
      trace.footFwd.push([offF('footL'), offF('footR')])
      trace.armFwd.push([dirF('armL'), dirF('armR')])
      trace.armUp.push([dirUp('armL'), dirUp('armR')])
    } else {
      trace.pitch.push(0)
      trace.thighFwd.push([0, 0])
      trace.footFwd.push([0, 0])
      trace.armFwd.push([0, 0])
      trace.armUp.push([0, 0])
    }
  }
  return trace
}

/** Reversals of a signal with a real swing behind them — the `wallrun-legs`
 *  measure of "this alternates" rather than "this drifted once". */
const reversals = (xs: number[], minSwing: number): number => {
  let n = 0
  let dir = 0
  let last = xs[0] ?? 0
  for (let i = 1; i < xs.length; i++) {
    const d = Math.sign(xs[i]! - xs[i - 1]!)
    if (d === 0) continue
    if (dir !== 0 && d !== dir && Math.abs(xs[i - 1]! - last) > minSwing) {
      n++
      last = xs[i - 1]!
    }
    dir = d
  }
  return n
}

const span = (states: number[], s: number): [number, number] => [states.indexOf(s), states.lastIndexOf(s)]

describe('the wall climb (ADR 0109)', () => {
  it('runs up a tall face, then peels as a FALL', async () => {
    const tr = await run('wallclimb', 240)
    const [a, b] = span(tr.states, AnimState.WALLCLIMB)
    expect(a, 'the scenario should climb').toBeGreaterThan(0)
    expect(b - a, 'for a few strides').toBeGreaterThanOrEqual(20)
    expect(tr.ys[b]! - tr.ys[a]!, 'and gain real height').toBeGreaterThan(1.8)
    // The lip is at 6 m — out of reach — so the climb runs out and the body
    // lets go: a FALL from the first tick, not the leap's own descent.
    expect(tr.states[b + 1]).toBe(AnimState.FALL)
    // THE BODY IS UPRIGHT, leaning into the face — a tic-tac, not a crawl.
    // The first cut pitched it 49° and the legs, which hang along the body's
    // own down axis, ended up behind it with nothing under them: measured,
    // the thighs held within 25° of straight down for the whole climb.
    const mid = Math.floor((a + b) / 2)
    expect(tr.pitch[mid]!, 'the body leans into the wall').toBeGreaterThan(6)
    expect(tr.pitch[mid]!, 'but stays upright').toBeLessThan(25)
    // …and lets the lean back down after — the peel is not a snap.
    expect(tr.pitch[b + 8]!, 'the lean eases out').toBeLessThan(tr.pitch[b]! - 2)
    expect(tr.pitch[b + 40]!, 'and is gone').toBeLessThan(3)
    tr.stage.dispose()
  })

  it('drives its LEGS into the face and alternates them', async () => {
    const tr = await run('wallclimb', 240)
    const [a, b] = span(tr.states, AnimState.WALLCLIMB)
    // Skip the blend-in: the pose eases on over its first few ticks.
    const from = a + 6
    const legL = tr.thighFwd.slice(from, b).map((p) => p[0])
    const legR = tr.thighFwd.slice(from, b).map((p) => p[1])
    // Every thigh points TOWARD the wall, not down: the whole difference
    // between running a wall and dangling off it.
    expect(Math.min(...legL), 'the left leg never falls behind the body').toBeGreaterThan(0.1)
    expect(Math.min(...legR), 'nor the right').toBeGreaterThan(0.1)
    expect(Math.max(...legL), 'and it drives up to near horizontal').toBeGreaterThan(0.75)
    // …and they take turns, at a running cadence.
    expect(reversals(legL, 0.3), 'the legs stride').toBeGreaterThanOrEqual(2)
    // The two are out of phase — one drives while the other pushes.
    const apart = tr.thighFwd.slice(from, b).filter(([l, r]) => Math.abs(l - r) > 0.35).length
    expect(apart, 'the legs are not moving together').toBeGreaterThan((b - from) * 0.3)
    // The feet REACH the face: the body rides 0.42 m off it (WALLRUN_GAP) and
    // a sole sits about a foot's length ahead of the ankle this measures.
    const footReach = Math.max(...tr.footFwd.slice(from, b).map((p) => Math.max(p[0], p[1])))
    expect(footReach, 'a sole gets to the wall').toBeGreaterThan(0.25)
    tr.stage.dispose()
  })

  it('reaches its ARMS up the face, and never swings one across the back', async () => {
    // THE REGRESSION. The arms were the ground gait's (±50° of swing at
    // |vy| = 8) over a −49° raise with a hand IK'd onto the face, and they
    // crossed 180° in half a second. Authored now, and the claim is that
    // every arm stays in front of the body and reaches above the shoulder.
    const tr = await run('wallclimb', 240)
    const [a, b] = span(tr.states, AnimState.WALLCLIMB)
    // Past the catch: the reach crosses the front of the body as it blends in
    // over the leap's swept-back arms, which is the reach, not a flail.
    const from = a + 10
    for (const [i, side] of [[0, 'left'], [1, 'right']] as const) {
      const f = tr.armFwd.slice(from, b).map((p) => p[i])
      const u = tr.armUp.slice(from, b).map((p) => p[i])
      expect(Math.min(...f), `the ${side} arm swung behind the body`).toBeGreaterThan(0.3)
      expect(Math.min(...u), `the ${side} arm never reached above level`).toBeLessThan(-0.05)
    }
    // …hand over hand: the two are CONTRALATERAL, so which one is higher has
    // to swap. Asserted as the lead changing rather than as a reversal per
    // arm — a climb this short is about one full cycle, and the body is
    // rising through all of it, so one arm can legitimately only go up.
    const lead = tr.armUp.slice(from, b).map(([l, r]) => l - r)
    expect(Math.max(...lead) - Math.min(...lead), 'the arms move together').toBeGreaterThan(0.3)
    expect(lead.some((d) => d > 0.05) && lead.some((d) => d < -0.05), 'the lead never swaps').toBe(true)
    tr.stage.dispose()
  })

  it('rolls into the sideways run when the stick goes along the face', async () => {
    const tr = await run('wallclimb → wallrun', 200)
    const [ca, cb] = span(tr.states, AnimState.WALLCLIMB)
    expect(ca).toBeGreaterThan(0)
    const [ra, rb] = span(tr.states, AnimState.WALLRUN)
    expect(ra, 'the run follows the climb').toBe(cb + 1)
    expect(rb - ra, 'and is a real run').toBeGreaterThanOrEqual(30)
    // Stick RIGHT with the wall ahead: the run goes to the pawn's right along
    // the face, which puts the wall on its LEFT.
    expect(tr.flags[ra]! & AnimFlags.WALLRUN_L).not.toBe(0)
    // …and it RISES into the run on the climb's remaining lift.
    expect(tr.ys[ra + 20]!, 'the run carries the climb up').toBeGreaterThan(tr.ys[ra]! + 0.3)
    tr.stage.dispose()
  })

  it('kicks BACKWARDS off the face on a fresh JUMP, as a leap', async () => {
    const tr = await run('wallclimb kick', 175)
    const [, cb] = span(tr.states, AnimState.WALLCLIMB)
    expect(cb).toBeGreaterThan(0)
    expect(tr.states[cb + 1], 'a kick is a leap — NORMAL, never FALL').toBe(AnimState.NORMAL)
    // The wall is at −Z; the kick throws the body +Z, away from it.
    expect(tr.vz[cb + 1]).toBeGreaterThan(1)
    // …and stays a leap for the whole arc: the dive never takes it.
    for (let t = cb + 1; t < cb + 20; t++) expect(tr.states[t]).toBe(AnimState.NORMAL)
    tr.stage.dispose()
  })

  it('catches a lip it reaches, and mantles — the run up a wall ends where a jump at one does', async () => {
    const tr = await run('wallclimb → ledge', 260)
    const [ca, cb] = span(tr.states, AnimState.WALLCLIMB)
    expect(ca).toBeGreaterThan(0)
    expect(tr.states[cb + 1]).toBe(AnimState.HANG)
    expect(tr.states.includes(AnimState.MANTLE), 'and the hang becomes a mantle').toBe(true)
    // Ends standing on top: higher than the 3.6 m crate's lip minus a body.
    expect(tr.ys[tr.states.lastIndexOf(AnimState.MANTLE) + 5]!).toBeGreaterThan(3.6)
    tr.stage.dispose()
  })
})

describe('the sideways wall run, since the climb (ADR 0109)', () => {
  it('kicks off as a leap and droops off as a FALL', async () => {
    const tr = await run('wallrun R', 230)
    const [a, b] = span(tr.states, AnimState.WALLRUN)
    expect(a).toBeGreaterThan(0)
    expect(b - a).toBeGreaterThanOrEqual(30)
    // The scenario never kicks; the run droops as gravity fades back in.
    // Before this a droop drew the LEAP's descent for the whole fall,
    // because the jump that started the run had left `leapt` set.
    expect(tr.states[b + 1]).toBe(AnimState.FALL)
    tr.stage.dispose()
  })
})
