import { describe, expect, it } from 'vitest'
import { UNIT_LANES, UNIT_LANES_FULL, packUnitLanes, unitLane } from '../src/math'

/**
 * Packed unit lanes (ADR 0006) — the codec the replicated muscle tone rides.
 *
 * The interesting property is NOT resolution (4 bits is deliberately coarse;
 * the reader eases anyway). It is that the ENDPOINTS are exact, because the
 * whole cohesion contract rests on "fully toned" decoding to a blend weight of
 * precisely zero. A lane that came back as 0.9999 would blend every drawn bone
 * toward the doll by a hair, forever, on every character — the goldens would
 * move and the reason would be a rounding error six layers away.
 */
describe('packed unit lanes', () => {
  it('round-trips the endpoints EXACTLY', () => {
    // Not `toBeCloseTo` on purpose: exact is the property under test.
    const full = packUnitLanes([1, 1, 1, 1, 1, 1])
    const empty = packUnitLanes([0, 0, 0, 0, 0, 0])
    for (let i = 0; i < UNIT_LANES; i++) {
      expect(unitLane(full, i), `lane ${i} of full`).toBe(1)
      expect(unitLane(empty, i), `lane ${i} of empty`).toBe(0)
    }
  })

  it('the all-full word is the declared neutral', () => {
    // EntityInst.animTone defaults to this, so an entity whose script never
    // calls setTone must read as "the rig owns my pose completely".
    expect(packUnitLanes([1, 1, 1, 1, 1, 1])).toBe(UNIT_LANES_FULL)
    expect(UNIT_LANES_FULL).toBe(0xffffff)
  })

  it('keeps lanes independent and in order', () => {
    // Lane order IS the sim↔render contract (muscle.ts ToneLane ↔ the rig's
    // DollTrack.region). A transposition here would silently blend the left
    // arm on a right-arm hit, which is the sort of bug that reads as "the
    // ragdoll feels off" rather than as a failure.
    const w = packUnitLanes([0, 1, 0, 1, 0, 1])
    expect([0, 1, 2, 3, 4, 5].map((i) => unitLane(w, i))).toEqual([0, 1, 0, 1, 0, 1])
  })

  it('quantizes to 16 levels, monotonically, and never leaves 0..1', () => {
    let prev = -1
    for (let s = 0; s <= 20; s++) {
      const x = s / 20
      const got = unitLane(packUnitLanes([x, 0, 0, 0, 0, 0]), 0)
      expect(got).toBeGreaterThanOrEqual(0)
      expect(got).toBeLessThanOrEqual(1)
      expect(got).toBeGreaterThanOrEqual(prev) // never inverts
      expect(Math.abs(got - x)).toBeLessThanOrEqual(1 / 30 + 1e-9) // half a step
      prev = got
    }
  })

  it('clamps out-of-range inputs instead of corrupting neighbours', () => {
    // A muscle tone should never leave 0..1, but a caller's arithmetic can
    // overshoot — and 4-bit lanes sit next to each other, so an unclamped
    // value would not merely be wrong, it would bleed into the next region.
    const w = packUnitLanes([2, -1, 1.5, -0.5, 1, 0])
    expect([0, 1, 2, 3, 4, 5].map((i) => unitLane(w, i))).toEqual([1, 0, 1, 0, 1, 0])
  })

  it('treats missing lanes as zero and ignores extras', () => {
    expect(unitLane(packUnitLanes([1]), 1)).toBe(0)
    // More than UNIT_LANES must not shift the word or throw.
    expect(packUnitLanes([1, 1, 1, 1, 1, 1, 1, 1])).toBe(UNIT_LANES_FULL)
  })
})
