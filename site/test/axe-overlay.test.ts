import { afterEach, describe, expect, it } from 'vitest'
import { vLen, vSub } from '@schizo/engine'
import {
  STRIKE_QUICK,
  STRIKE_QUICK_ORIGIN,
  restoreStrikeTune,
  strikePose,
} from '../../content/weapons/axe/entity'
import {
  AXE_TUNE,
  overlayAt,
  restoreAxeTune,
  upsertOverlay,
} from '../../content/weapons/axe/tune'

/**
 * The overlay is an additive dress on `strikePose`. Empty must be a no-op
 * (the goldens sample this path); a mid-stroke key must leave both joins
 * on the clip (identity at 0 and at ticks).
 */

afterEach(() => {
  restoreAxeTune()
  restoreStrikeTune(STRIKE_QUICK, STRIKE_QUICK_ORIGIN)
})

describe('axe swing overlay', () => {
  it('is a no-op when empty', () => {
    expect(AXE_TUNE.overlayQuick).toEqual([])
    const a = strikePose(STRIKE_QUICK, 13)
    const b = strikePose(STRIKE_QUICK, 13)
    expect(b.pos).toEqual(a.pos)
    expect(b.rot).toEqual(a.rot)
  })

  it('a key at t=0 poses the opening — the one-tap beat is t=0 of the swing', () => {
    const open = strikePose(STRIKE_QUICK, 0)
    const end = strikePose(STRIKE_QUICK, STRIKE_QUICK.ticks)
    upsertOverlay(AXE_TUNE.overlayQuick, 0, { dp: [0.1, 0, 0] })
    const open2 = strikePose(STRIKE_QUICK, 0)
    const end2 = strikePose(STRIKE_QUICK, STRIKE_QUICK.ticks)
    expect(vLen(vSub(open2.pos, open.pos))).toBeGreaterThan(0.05)
    expect(end2.pos).toEqual(end.pos)
  })

  it('moves the mid-stroke pin and leaves both joins', () => {
    const open = strikePose(STRIKE_QUICK, 0)
    const mid = strikePose(STRIKE_QUICK, 13)
    const end = strikePose(STRIKE_QUICK, STRIKE_QUICK.ticks)
    upsertOverlay(AXE_TUNE.overlayQuick, 13, { dp: [0.1, 0, 0] })
    const open2 = strikePose(STRIKE_QUICK, 0)
    const mid2 = strikePose(STRIKE_QUICK, 13)
    const end2 = strikePose(STRIKE_QUICK, STRIKE_QUICK.ticks)
    expect(open2.pos).toEqual(open.pos)
    expect(end2.pos).toEqual(end.pos)
    expect(vLen(vSub(mid2.pos, mid.pos))).toBeGreaterThan(0.05)
    expect(Math.abs(mid2.pos[0] - mid.pos[0] - 0.1)).toBeLessThan(1e-6)
  })

  it('lerps between two keys', () => {
    upsertOverlay(AXE_TUNE.overlayQuick, 8, { dp: [0.1, 0, 0] })
    upsertOverlay(AXE_TUNE.overlayQuick, 16, { dp: [0, 0.1, 0] })
    const o = overlayAt(AXE_TUNE.overlayQuick, 12, STRIKE_QUICK.ticks)
    expect(o.dp[0]!).toBeCloseTo(0.05, 5)
    expect(o.dp[1]!).toBeCloseTo(0.05, 5)
  })

  it('swingYaw lives on the bag, so a studio sweep is the sim pose', () => {
    const before = strikePose(STRIKE_QUICK, STRIKE_QUICK.hitTo)
    AXE_TUNE.swingYaw += 0.2
    const after = strikePose(STRIKE_QUICK, STRIKE_QUICK.hitTo)
    expect(vLen(vSub(after.pos, before.pos))).toBeGreaterThan(0.01)
  })
})
