import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AnimFlags, AnimState, Registry } from '@schizo/engine'
import { pawnPoseClip } from '../../content/pawn/pose-clips.view'
import type { PoseClipCtx } from '@schizo/client/def'
import { buildStage, SCENARIOS, type Stage } from '../../packages/stage/src/index'
import { defs } from '../manifest.sim'
import { views } from '../manifest.client'

/**
 * THE PAWN'S BEATS (ADR 0108, 0109) — the skid, the pivot, and what happens
 * at a wall's edges. Two halves: the RIG fires the clocks (the stage tests),
 * CONTENT states the pose (the ctx tests). Neither half is a look; the
 * scenarios these drive are the frames to look at:
 * `/studio/anim/?scenario=sprint%20stop&t=158`, `sprint%20pivot&t=158`.
 */

type Angles = Record<string, Partial<{ x: number; y: number; z: number }>>
const angles = (): Angles => ({})
const ctx = (o: Partial<PoseClipCtx> = {}): PoseClipCtx => ({
  phase: 1.0, idleT: 0, runFrac: 0, speed: 0, fwdFrac: 1, latFrac: 0, crouch: 0, stagger: 0, wield: 0, aim: 0, mount: 0, point: 0, groundDist: 1,
  reload: 0, reloadT: 99, swing: 0, swingT: 99, melee: 0, stance: 0,
  mode: 'ground', vy: 0, accel: 0, accelY: 0, landT: 99, landSev: 0, id: 3, posture: null, turn: 0, lead: 0,
  state: 0, prevState: 0, stateT: 99, flags: 0, prevFlags: 0, skidT: 99, skidSev: 0, skidDir: 0, pivotT: 99, pivotSev: 0, pivotDir: 0, ...o,
})
const pose = (o: Partial<PoseClipCtx>): Angles => {
  const t = angles()
  pawnPoseClip.apply(t, ctx(o))
  return t
}

describe('the skid (ADR 0108), as content states it', () => {
  const still = pose({ speed: 0.5 })
  it('leans the torso BACK over a planted foot, arms forward, eyes level', () => {
    const skid = pose({ speed: 0.5, skidT: 0.15, skidSev: 1, skidDir: 1 })
    // Upright bones take back POSITIVE.
    expect(skid.chest!.x!, 'the chest rocks back').toBeGreaterThan(still.chest!.x! + 0.15)
    expect(skid.head!.x!, 'the head counters to keep the eyes level').toBeLessThan(still.head!.x!)
    expect(skid.armL!.x!, 'the arms come forward').toBeGreaterThan((still.armL?.x ?? 0) + 0.3)
    expect(skid.foreArmL!.x!, 'and bend').toBeGreaterThan((still.foreArmL?.x ?? 0) + 0.2)
  })
  it('is graded by how hard the stop was, and gone in under a second', () => {
    const hard = pose({ speed: 0.5, skidT: 0.15, skidSev: 1, skidDir: 1 })
    const soft = pose({ speed: 0.5, skidT: 0.15, skidSev: 0.2, skidDir: 1 })
    expect(hard.chest!.x! - still.chest!.x!).toBeGreaterThan((soft.chest!.x! - still.chest!.x!) * 1.5)
    const over = pose({ speed: 0.5, skidT: 1.2, skidSev: 1, skidDir: 1 })
    expect(over.chest!.x!).toBeCloseTo(still.chest!.x!, 6)
    expect(over.armL?.x ?? 0).toBeCloseTo(still.armL?.x ?? 0, 6)
  })
  it('leads with the planted side', () => {
    const left = pose({ speed: 0.5, skidT: 0.15, skidSev: 1, skidDir: 1 })
    const right = pose({ speed: 0.5, skidT: 0.15, skidSev: 1, skidDir: -1 })
    expect(left.armL!.x!).toBeGreaterThan(left.armR!.x!)
    expect(right.armR!.x!).toBeGreaterThan(right.armL!.x!)
    expect(Math.sign(left.chest!.y!)).toBe(-Math.sign(right.chest!.y!))
  })
  it('keeps its hands off a wielder\'s arms and its lean on its torso', () => {
    const armed = pose({ speed: 0.5, skidT: 0.15, skidSev: 1, skidDir: 1, wield: 1 })
    expect(armed.armL, 'the arms are the wield\'s').toBeUndefined()
    expect(armed.chest!.x!, 'the stop still rocks the body').toBeGreaterThan(still.chest!.x! + 0.15)
  })
})

describe('the pivot (ADR 0108), as content states it', () => {
  it('rolls into the new direction, snaps the head to it, swings the inside arm across', () => {
    const base = pose({ speed: 8 })
    const left = pose({ speed: 8, pivotT: 0.15, pivotSev: 1, pivotDir: 1 })
    const right = pose({ speed: 8, pivotT: 0.15, pivotSev: 1, pivotDir: -1 })
    // +z rolls an upright bone LEFT; +y turns it left.
    expect(left.chest!.z!, 'rolls left into a left turn').toBeGreaterThan((base.chest!.z ?? 0) + 0.15)
    expect(right.chest!.z!, 'and right into a right one').toBeLessThan((base.chest!.z ?? 0) - 0.15)
    expect(left.head!.y!).toBeGreaterThan((base.head!.y ?? 0) + 0.2)
    expect(right.head!.y!).toBeLessThan((base.head!.y ?? 0) - 0.2)
    // The inside arm (left, for a left turn) swings forward; the outside back.
    expect(left.armL!.x!).toBeGreaterThan(base.armL!.x! + 0.2)
    expect(left.armR!.x!).toBeLessThan(base.armR!.x! - 0.1)
  })
  it('is over in half a second', () => {
    const base = pose({ speed: 8 })
    const late = pose({ speed: 8, pivotT: 0.8, pivotSev: 1, pivotDir: 1 })
    expect(late.chest!.z!).toBeCloseTo(base.chest!.z ?? 0, 6)
  })
})

describe('the head leads a turn taken by travel (ADR 0108)', () => {
  it('turns toward the lead while moving, and not for an aiming body', () => {
    const straight = pose({ speed: 6 })
    const curving = pose({ speed: 6, lead: 1 })
    expect(curving.head!.y!, 'the head looks into the curve').toBeGreaterThan((straight.head!.y ?? 0) + 0.2)
    const aiming = pose({ speed: 6, lead: 1, wield: 1 })
    const aimingStraight = pose({ speed: 6, wield: 1 })
    expect(aiming.head?.y ?? 0, 'an aiming body looks down its sights').toBeCloseTo(aimingStraight.head?.y ?? 0, 6)
    const standing = pose({ speed: 0.3, lead: 1 })
    expect(standing.head?.y ?? 0, 'a standing body has no curve').toBeCloseTo(pose({ speed: 0.3 }).head?.y ?? 0, 6)
  })
})

describe('the wall beats (ADR 0109), as content states them', () => {
  const W = AnimState.WALLRUN
  const C = AnimState.WALLCLIMB
  it('the catch throws the OUTER arm up and wide on a sideways run', () => {
    const settled = pose({ speed: 9, state: W, stateT: 2, flags: AnimFlags.WALLRUN_L })
    const caught = pose({ speed: 9, state: W, stateT: 0.11, flags: AnimFlags.WALLRUN_L })
    // Wall on the LEFT: the right arm is the outer one.
    expect(caught.armR!.x!, 'the outer arm goes up').toBeLessThan(settled.armR!.x! - 0.2)
    expect(caught.armR!.z!, 'and wide').toBeGreaterThan(settled.armR!.z! + 0.2)
    expect(Math.abs(caught.armL!.x! - settled.armL!.x!), 'the wall-side arm is left alone').toBeLessThan(0.05)
  })
  it('the kick off a sideways run drives the far knee and twists away from the wall', () => {
    const leap = pose({ mode: 'air', vy: 4, speed: 8, groundDist: 60, prevState: 0, stateT: 0.15 })
    const kick = pose({ mode: 'air', vy: 4, speed: 8, groundDist: 60, prevState: W, prevFlags: AnimFlags.WALLRUN_L, stateT: 0.15 })
    expect(kick.thighR!.x!, 'the far knee drives up').toBeGreaterThan(leap.thighR!.x! + 0.2)
    expect(kick.thighL!.x!, 'the wall-side leg pushes back').toBeLessThan(leap.thighL!.x! - 0.1)
    expect(kick.chest!.y!, 'the chest turns RIGHT, away from a left wall').toBeLessThan((leap.chest!.y ?? 0) - 0.1)
  })
  it('the kick off a climb is a backwards tuck', () => {
    const leap = pose({ mode: 'air', vy: 4, speed: 1, groundDist: 60, prevState: 0, stateT: 0.15 })
    const kick = pose({ mode: 'air', vy: 4, speed: 1, groundDist: 60, prevState: C, stateT: 0.15 })
    expect(kick.thighL!.x!).toBeGreaterThan(leap.thighL!.x! + 0.3)
    expect(kick.shinL!.x!).toBeLessThan(leap.shinL!.x! - 0.3)
    expect(kick.chest!.x!, 'the back arches').toBeGreaterThan(leap.chest!.x! + 0.1)
  })
  it('the peel throws the arms up and arches the back, then is gone', () => {
    const fall = pose({ mode: 'fall', vy: -1, speed: 1, groundDist: 60, prevState: 0, stateT: 0.17 })
    const peel = pose({ mode: 'fall', vy: -1, speed: 1, groundDist: 60, prevState: C, stateT: 0.17 })
    expect(peel.armL!.x!).toBeLessThan((fall.armL?.x ?? 0) - 0.3)
    expect(peel.chest!.x!).toBeGreaterThan(fall.chest!.x! + 0.1)
    const later = pose({ mode: 'fall', vy: -1, speed: 1, groundDist: 60, prevState: C, stateT: 0.6 })
    expect(later.armL?.x ?? 0).toBeCloseTo(fall.armL?.x ?? 0, 6)
  })
})

describe('the rig fires the clocks (ADR 0108)', () => {
  const run = async (name: string, until: number): Promise<{ beats: NonNullable<ReturnType<Stage['rig']['beatsOf']>>[]; stage: Stage }> => {
    const scenario = SCENARIOS.find((s) => s.name === name)!
    const registry = new Registry()
    for (const [n, def] of Object.entries(defs)) registry.register(n, def)
    registry.register('player', defs.pawn)
    const stage = await buildStage(scenario, new THREE.Scene(), { registry, views: { ...views, player: views.pawn } })
    const beats: NonNullable<ReturnType<Stage['rig']['beatsOf']>>[] = []
    for (let t = 0; t <= until; t++) {
      stage.stepOne(t)
      beats.push({ ...stage.rig.beatsOf(stage.pawnId)! })
    }
    return { beats, stage }
  }

  it('a sprint stop fires ONE skid, graded near full', async () => {
    const { beats, stage } = await run('sprint stop', 230)
    const fired = beats.map((b, t) => ({ b, t })).filter(({ b }) => b.skidT < 0.02)
    expect(fired.length, 'exactly one skid').toBe(1)
    expect(fired[0]!.t, 'on the stop, not before').toBeGreaterThan(150)
    expect(fired[0]!.t).toBeLessThan(160)
    expect(fired[0]!.b.skidSev, 'a sprint\'s stop is a hard one').toBeGreaterThan(0.75)
    // …and nothing fired during the sprint itself, or the walk-up to it.
    expect(beats.slice(0, 150).every((b) => b.skidT > 1 && b.pivotT > 1)).toBe(true)
    stage.dispose()
  })

  it('a sprint turned straight round fires ONE pivot, and it outranks the skid', async () => {
    const { beats, stage } = await run('sprint pivot', 260)
    const pivots = beats.map((b, t) => ({ b, t })).filter(({ b }) => b.pivotT < 0.02)
    expect(pivots.length, 'exactly one pivot — the path commits to the reversal').toBe(1)
    expect(pivots[0]!.b.pivotSev, 'a reversal is a full pivot').toBeGreaterThan(0.9)
    // The reversal dips through zero speed and would read as a stop; the
    // pivot fired in the same beat cancels it.
    const after = beats[pivots[0]!.t + 3]!
    expect(after.skidT, 'the skid is stood down').toBeGreaterThan(1)
    // …and the lead is back to nil once the path has swung round.
    expect(Math.abs(beats[pivots[0]!.t + 30]!.lead)).toBeLessThan(0.2)
    stage.dispose()
  })
})
