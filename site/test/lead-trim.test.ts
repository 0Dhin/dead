import { afterEach, describe, expect, it } from 'vitest'
import { applyLeadTrim, applyPoseTrim, POSE_TRIM } from '../../content/pawn/melee-clips.view'
import type { PoseClipCtx } from '@schizo/client/def'

/**
 * Lead-arm trim is AFTER IK. A pre-IK write on `armR` is overwritten the
 * moment a weapon is in the hand, which is why `applyPoseTrim` skips those
 * bones and `applyLeadTrim` is the one the rig calls (ADR 0075).
 */

const ctx = (swing = 0, stance = 0): PoseClipCtx =>
  ({
    phase: 0, idleT: 0, runFrac: 0, speed: 0, crouch: 0, wield: 1,
    stagger: 0, reload: 0, reloadT: 0, swing, swingT: 0, melee: 1, stance,
    groundDist: 0, mode: 'ground', vy: 0, accel: 0, accelY: 0, landT: 0, landSev: 0, id: 1,
  }) as PoseClipCtx

describe('lead-arm trim after IK', () => {
  afterEach(() => {
    delete POSE_TRIM.carry.armR
    delete POSE_TRIM.carry.chest
  })
  it('skips the lead arm in the pre-IK pass and applies it after', () => {
    POSE_TRIM.carry.armR = { x: 0.1 }
    POSE_TRIM.carry.chest = { y: 0.2 }
    const t: Record<string, { x?: number; y?: number; z?: number }> = {
      armR: { x: 1, y: 0, z: 0 },
      chest: { x: 0, y: 0, z: 0 },
    }
    applyPoseTrim(t, ctx())
    expect(t.armR!.x).toBe(1)
    expect(t.chest!.y).toBe(0.2)
    applyLeadTrim(t, ctx())
    expect(t.armR!.x).toBeCloseTo(1.1)
    delete POSE_TRIM.carry.armR
    delete POSE_TRIM.carry.chest
  })

  it('does not dress a gun pawn — leftover carry trim is a no-op when melee is 0', () => {
    POSE_TRIM.carry.armR = { x: 0.4 }
    POSE_TRIM.carry.chest = { y: 0.4 }
    const t: Record<string, { x?: number; y?: number; z?: number }> = {
      armR: { x: 1, y: 0, z: 0 },
      chest: { x: 0, y: 0, z: 0 },
    }
    const gun = ctx(0, 0)
    gun.melee = 0
    applyPoseTrim(t, gun)
    applyLeadTrim(t, gun)
    expect(t.armR!.x).toBe(1)
    expect(t.chest!.y).toBe(0)
  })
})
