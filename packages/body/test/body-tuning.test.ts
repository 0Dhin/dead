import { describe, expect, it } from 'vitest'
import { BODY } from '@schizo/engine'
import { DEFAULT_PAWN_TUNING } from '../src/tuning'

/**
 * The body model and the pawn tuning were authored together against the same
 * 1.75 m adult, and nothing enforces that at compile time: the tuning is a
 * flat table of numbers, and BODY is derived from a segment stack. Edit one
 * without the other and the pawn's camera sits at the wrong height, or its
 * feet stop meeting its capsule, in a way no type error catches and no golden
 * digest notices (the digests pin POSE, not the body it hangs on).
 *
 * This is that check.
 */
describe('body ↔ tuning', () => {
  it('the pawn tuning matches the canonical body', () => {
    const t = DEFAULT_PAWN_TUNING
    expect(t.CAPSULE_HEIGHT).toBeCloseTo(BODY.capsuleHeight, 5)
    expect(t.CAPSULE_HALF).toBeCloseTo(BODY.capsuleHalf, 5)
    expect(t.CROUCH_HEIGHT).toBeCloseTo(BODY.crouchHeight, 5)
    expect(t.CAPSULE_HALF_CROUCHED).toBeCloseTo(BODY.capsuleHalfCrouched, 5)
    expect(t.EYE_HEIGHT).toBeCloseTo(BODY.eyeFromCentre, 2)
  })
})
