import { describe, expect, it } from 'vitest'
import {
  BASE_MASS, BODY, DEFAULT_MORPH, MORPH_RANGE, deriveBodyDims, isIdentityMorph, normalizeMorph,
} from '../src/body'

/**
 * The body model is the foundation every layer reads — the sim capsule, the
 * movement tuning, the rig's bone table, and world interactions (seat mount,
 * cliff-hang reach). These numbers are load-bearing in two directions at once:
 * change one here and the pawn's physics move; change the rig's bone table
 * without changing these and the character's feet stop meeting its capsule.
 *
 * So they are pinned here. The matching check that the pawn TUNING still
 * agrees with them lives in packages/body/test/body-tuning.test.ts, where the
 * tuning does — a drift between the two is the failure that catches.
 */
describe('the canonical body', () => {
  it('is the 1.75 m, 80 kg, r 0.32 adult the rig and tuning were authored for', () => {
    expect(BODY.capsuleHeight).toBeCloseTo(1.75, 5)
    expect(BODY.capsuleHalf).toBeCloseTo(0.875, 5)
    expect(BODY.capsuleRadius).toBeCloseTo(0.32, 5)
    expect(BODY.crouchHeight).toBeCloseTo(1.2, 5)
    expect(BODY.capsuleHalfCrouched).toBeCloseTo(0.6, 5)
    expect(BODY.mass).toBeCloseTo(BASE_MASS, 5)
  })

  it('sits on the Drillis-Contini landmarks the rig cites', () => {
    const H = BODY.capsuleHeight
    expect(BODY.hipHeight / H).toBeCloseTo(0.53, 4) // hip 0.530H, exact
    // The segment stack's comments cite shoulder 0.818H and eye 0.936H, but
    // the authored lengths give 0.816H and 0.934H — the torso segment is
    // 0.5005 where 0.818H-0.53H wants 0.504. A 3.5 mm difference, inherited,
    // and NOT worth correcting: the rig's bone pivots and the tuning's
    // EYE_HEIGHT were both authored against these numbers, so "fixing" the
    // canon would move the character to match a comment. Pinned as-built.
    expect(BODY.shoulderHeight / H).toBeCloseTo(0.816, 3)
    expect((BODY.eyeFromCentre + BODY.capsuleHalf) / H).toBeCloseTo(0.934, 3)
    // Arm reach is the rig's own pivot stack: 0.33 + 0.255 + 0.085.
    expect(BODY.armReach).toBeCloseTo(0.67, 5)
  })
})

/**
 * The morph (ADR 0007). THE gate the whole size mechanic rides on is the first
 * test: an identity morph must reproduce the canonical body EXACTLY — not
 * closely. Every scale factor is a ratio of same-form expressions, so identity
 * divides x by x and yields exactly 1, and `constant × 1` is bit-identical to
 * `constant` in IEEE. That is what lets every consumer multiply unconditionally
 * without the default pawn's physics or the golden digests moving a bit.
 */
describe('the body morph', () => {
  it('IDENTITY reproduces the pre-morph body bit-for-bit', () => {
    const d = deriveBodyDims(DEFAULT_MORPH)
    // Pinned against LITERALS, deliberately. Comparing `deriveBodyDims(DEFAULT_
    // MORPH)` to `BODY` is a tautology — BODY *is* that call — and the first
    // draft of this test did exactly that, passed, and sailed straight past a
    // real regression: the mass fractions sum to 0.9999999999999999 in IEEE, so
    // an identity pawn weighed 79.99999999999999 kg. `anatomy.test.ts` caught
    // what this file had waved through. These numbers are the values the
    // singleton produced BEFORE the morph existed.
    //
    // toBe, not toBeCloseTo: exactness is the property under test. If this ever
    // needs a tolerance, the feature's safety argument has been broken.
    expect(d.capsuleHeight).toBe(1.75)
    expect(d.capsuleHalf).toBe(0.875)
    expect(d.capsuleRadius).toBe(0.32)
    expect(d.crouchHeight).toBe(1.2)
    expect(d.capsuleHalfCrouched).toBe(0.6)
    expect(d.eyeFromCentre).toBe(0.7594999999999998) // as-built, see above
    expect(d.hipHeight).toBe(0.9275)
    expect(d.shoulderHeight).toBe(1.428)
    expect(d.armReach).toBe(0.67)
    expect(d.legLength).toBe(0.9275)
    expect(d.mass).toBe(BASE_MASS)
  })

  it('every factor is EXACTLY 1 at identity', () => {
    // Stated separately because this is the property consumers rely on when
    // they write `base * dims.legFactor` on a hot path with no branch.
    for (const k of ['heightFactor', 'radiusFactor', 'armFactor', 'legFactor', 'eyeFactor', 'crouchFactor'] as const) {
      expect(BODY[k], k).toBe(1)
    }
    expect(isIdentityMorph(DEFAULT_MORPH)).toBe(true)
  })

  it('a partial morph completes to 1s, and normalize is idempotent', () => {
    const m = normalizeMorph({ height: 1.4, arm: { len: 1.3 } })
    expect(m.height).toBe(1.4)
    expect(m.arm.len).toBe(1.3)
    expect(m.arm.wid).toBe(1) // the axis not named
    expect(m.leg).toEqual({ len: 1, wid: 1 }) // the region not named
    expect(normalizeMorph(m)).toEqual(m)
    expect(normalizeMorph(undefined)).toEqual(DEFAULT_MORPH)
    expect(isIdentityMorph(normalizeMorph(undefined))).toBe(true)
  })

  it('clamps every axis, and sends a NaN to the identity rather than the body', () => {
    // A degenerate body is not a cosmetic problem: a 0-height capsule has no
    // collider and a NaN one poisons the physics island it touches.
    const wild = normalizeMorph({ height: 99, girth: -5, leg: { len: 0, wid: 1e9 } })
    expect(wild.height).toBe(MORPH_RANGE.max)
    expect(wild.girth).toBe(MORPH_RANGE.min)
    expect(wild.leg.len).toBe(MORPH_RANGE.min)
    expect(wild.leg.wid).toBe(MORPH_RANGE.max)
    expect(normalizeMorph({ height: NaN }).height).toBe(1)
  })

  it('a taller body is taller, heavier, and further off the ground', () => {
    const tall = deriveBodyDims(normalizeMorph({ height: 1.5 }))
    expect(tall.capsuleHeight).toBeCloseTo(BODY.capsuleHeight * 1.5, 6)
    expect(tall.heightFactor).toBeCloseTo(1.5, 6)
    expect(tall.eyeFromCentre).toBeGreaterThan(BODY.eyeFromCentre)
    expect(tall.armReach).toBeCloseTo(BODY.armReach * 1.5, 6)
    // Mass rides height LINEARLY here (girth is the cross-section axis), so a
    // 1.5x pawn is 1.5x heavy, not 3.4x. Deliberate: a game that wants the
    // cube law asks for girth too. Pinned so the choice is not lost.
    expect(tall.mass).toBeCloseTo(BASE_MASS * 1.5, 4)
  })

  it('girth widens and weighs without changing height', () => {
    const wide = deriveBodyDims(normalizeMorph({ girth: 1.5 }))
    expect(wide.capsuleHeight).toBe(BODY.capsuleHeight)
    expect(wide.heightFactor).toBe(1)
    expect(wide.capsuleRadius).toBeCloseTo(BODY.capsuleRadius * 1.5, 6)
    expect(wide.mass).toBeCloseTo(BASE_MASS * 2.25, 4) // girth squared — a cross-section
  })

  it('a region scales its own landmark and leaves the others alone', () => {
    const longLegs = deriveBodyDims(normalizeMorph({ leg: { len: 1.4 } }))
    expect(longLegs.legFactor).toBeCloseTo(1.4, 6)
    expect(longLegs.hipHeight).toBeCloseTo(BODY.hipHeight * 1.4, 6)
    expect(longLegs.armFactor).toBe(1) // arms untouched
    // …and the body got taller by exactly the leg's contribution.
    expect(longLegs.capsuleHeight).toBeCloseTo(BODY.capsuleHeight + BODY.legLength * 0.4, 6)
  })
})
