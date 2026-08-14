import { describe, expect, it } from 'vitest'
import { BASE_MASS, DEFAULT_MORPH, deriveBodyDims, normalizeMorph } from '@schizo/engine'
import { DEFAULT_PAWN_TUNING, resolvePawnTuning } from '../src/tuning'

/**
 * Size-scaled tuning (ADR 0007). Two kinds of property here, and the first
 * matters more than the second:
 *
 *   1. At the identity morph this is the IDENTITY FUNCTION — the same object
 *      back, not an equal one. That is what lets the pawn def call it
 *      unconditionally without the default character's physics moving.
 *   2. The scaling law is by DIMENSION, not by taste: lengths take the factor
 *      of the body part they measure, speeds take √height, strength takes
 *      height², impulse takes mass × speed. The failures this catches are the
 *      plausible-looking ones — a ledge grab scaled by height instead of arm
 *      reach leaves a long-armed body's hands short of a lip it can touch.
 */

const T = DEFAULT_PAWN_TUNING
const dims = (m: Parameters<typeof normalizeMorph>[0]) => deriveBodyDims(normalizeMorph(m))

describe('resolvePawnTuning', () => {
  it('is the identity FUNCTION at the identity morph — the same object back', () => {
    // Not `toEqual`. Returning `base` itself means there is no arithmetic to
    // get subtly wrong for the 99% of characters that are the canonical body,
    // and no per-spawn allocation.
    expect(resolvePawnTuning(T, deriveBodyDims(DEFAULT_MORPH))).toBe(T)
  })

  it('leaves the world and the dimensionless alone at every size', () => {
    const t = resolvePawnTuning(T, dims({ height: 1.8, girth: 1.5 }))
    expect(t.GRAVITY).toBe(T.GRAVITY) // the world's, not the body's
    for (const k of [
      'BACKPEDAL_SCALE', 'FALL_GRAVITY_MULT', 'WALLRUN_ALIGN', 'WALLRUN_TURN_COS',
      'WALLRUN_SAME_COS', 'HEADSHOT_MULT', 'DOLL_WOBBLE', 'MAX_HEALTH',
    ] as const) {
      expect(t[k], k).toBe(T[k])
    }
  })

  it('leaves DURATIONS alone — the documented departure from Froude', () => {
    // Strict scaling wants time ∝ √height. We do not, for two stated reasons:
    // VAULT_TICKS is pinned to the rig's VAULT_DUR by pawn-coupling.test.ts,
    // and animations running at a different rate read as lag, not as size.
    // Pinned so the compromise is a decision rather than an oversight.
    const t = resolvePawnTuning(T, dims({ height: 2 }))
    for (const k of [
      'VAULT_TICKS', 'MANTLE_TICKS', 'WALLRUN_TICKS', 'HANG_HOLD_TICKS',
      'COYOTE_TICKS', 'DOLL_RECOVER_TICKS', 'STAGGER_BODY_TICKS',
    ] as const) {
      expect(t[k], k).toBe(T[k])
    }
  })

  it('scales each length by the body part it actually measures', () => {
    // A long-armed, short-legged body: the factors differ, so a constant
    // scaled by the WRONG one is visible here and only here.
    const d = dims({ arm: { len: 1.5 }, leg: { len: 0.8 } })
    const t = resolvePawnTuning(T, d)
    // Reaches ride the arm…
    expect(t.GRAB_RANGE).toBeCloseTo(T.GRAB_RANGE * d.armFactor, 9)
    expect(t.INTERACT_RANGE).toBeCloseTo(T.INTERACT_RANGE * d.armFactor, 9)
    expect(t.HANG_DROP).toBeCloseTo(T.HANG_DROP * d.armFactor, 9)
    expect(t.VAULT_PLANT).toBeCloseTo(T.VAULT_PLANT * d.armFactor, 9)
    // …steps and foot clearance ride the leg…
    expect(t.STEP_HEIGHT).toBeCloseTo(T.STEP_HEIGHT * d.legFactor, 9)
    expect(t.WALLRUN_MIN_CLEAR).toBeCloseTo(T.WALLRUN_MIN_CLEAR * d.legFactor, 9)
    // …and they are genuinely different numbers, or this test proves nothing.
    expect(d.armFactor).not.toBeCloseTo(d.legFactor, 3)
  })

  it('measures shell probes off the RADIUS, not the height', () => {
    // A fat body's wall probe has further to go; a tall thin one's does not.
    // Height alone would have a lanky pawn engaging walls it cannot touch.
    const d = dims({ girth: 1.6 })
    const t = resolvePawnTuning(T, d)
    expect(d.heightFactor).toBe(1) // girth changes no height…
    expect(d.radiusFactor).toBeCloseTo(1.6, 9)
    expect(t.WALL_SLIDE_PROBE).toBeCloseTo(T.WALL_SLIDE_PROBE * 1.6, 9)
    expect(t.WALLRUN_GAP).toBeCloseTo(T.WALLRUN_GAP * 1.6, 9)
    expect(t.WALLRUN_ATTACH).toBeCloseTo(T.WALLRUN_ATTACH * 1.6, 9)
  })

  it('scales speeds by √height, and naturalness dials it to arcade', () => {
    const d = dims({ height: 2 }) // 2× tall → √2 speed
    const nat = resolvePawnTuning(T, d)
    expect(nat.RUN_SPEED).toBeCloseTo(T.RUN_SPEED * Math.SQRT2, 6)
    // naturalness 0 = arcade: a giant runs at exactly the same speed.
    const arcade = resolvePawnTuning(T, d, { naturalness: 0 })
    expect(arcade.RUN_SPEED).toBe(T.RUN_SPEED)
    expect(arcade.JUMP_VELOCITY).toBe(T.JUMP_VELOCITY)
    // …but lengths still scale, because a body's size is not a feel dial.
    expect(arcade.CAPSULE_HEIGHT).toBeCloseTo(T.CAPSULE_HEIGHT * 2, 6)
  })

  it('scales the knockdown shelves as what they physically are', () => {
    // Δv is a velocity; an IMPULSE is mass × velocity. A shove that staggers
    // an adult must not stagger a body of twice the mass, or "bigger" is
    // cosmetic exactly where it should matter most.
    const d = dims({ height: 1.5, girth: 1.2 })
    const t = resolvePawnTuning(T, d)
    const spd = Math.sqrt(d.heightFactor)
    expect(t.STAGGER_DV).toBeCloseTo(T.STAGGER_DV * spd, 6)
    expect(t.RAGDOLL_DV).toBeCloseTo(T.RAGDOLL_DV * spd, 6)
    expect(t.STAGGER_IMPULSE).toBeCloseTo(T.STAGGER_IMPULSE * (d.mass / BASE_MASS) * spd, 6)
    // The heavier body is genuinely harder to shove over.
    expect(t.STAGGER_IMPULSE).toBeGreaterThan(T.STAGGER_IMPULSE * 1.5)
  })

  it('scales strength by cross-section, so a big body carries more', () => {
    const d = dims({ height: 1.5 })
    const t = resolvePawnTuning(T, d)
    expect(t.CARRY_MAX_MASS).toBeCloseTo(T.CARRY_MAX_MASS * 1.5 * 1.5, 6)
    expect(t.SHOVE_MASS_CAP).toBeCloseTo(T.SHOVE_MASS_CAP * 1.5 * 1.5, 6)
  })

  it('keeps the crouch fold proportional, so a short body still fits under things', () => {
    const d = dims({ height: 0.6 })
    const t = resolvePawnTuning(T, d)
    expect(t.CROUCH_HEIGHT / t.CAPSULE_HEIGHT).toBeCloseTo(T.CROUCH_HEIGHT / T.CAPSULE_HEIGHT, 6)
    expect(t.CAPSULE_HALF_CROUCHED).toBeCloseTo(t.CROUCH_HEIGHT / 2, 9)
    // And the eye stays inside the head rather than floating above it.
    expect(t.EYE_HEIGHT).toBeLessThan(t.CAPSULE_HALF)
  })
})
