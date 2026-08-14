import { describe, expect, it } from 'vitest'
import { CLIPS, sampleGetup } from '../src/getup'

/**
 * The get-up at size (ADR 0007). The clips are authored in METRES for the
 * canonical adult — where the palms plant, how high the hips ride, how far the
 * chest leads, how far a foot steps — so a body of another size that sampled
 * them raw would reach for a floor at the wrong distance and stand to the
 * wrong height, worse the further from 1.75 m it got.
 *
 * `sampleGetup` is the one funnel every consumer goes through, so the scaling
 * lives there and a new metric key cannot be added and forgotten. These pin
 * which fields are metres and which are not, because that distinction is the
 * whole correctness argument and it is invisible from the field names.
 */

const anyClip = Object.values(CLIPS)[0]

describe('the get-up at size', () => {
  it('leaves an identity body untouched', () => {
    for (const clip of Object.values(CLIPS)) {
      for (const p of [0, 0.35, 0.8, 1]) {
        expect(sampleGetup(clip, p, false, 1)).toEqual(sampleGetup(clip, p))
      }
    }
  })

  it('scales the METRE fields and only those', () => {
    const one = sampleGetup(anyClip, 0.5)
    const big = sampleGetup(anyClip, 0.5, false, 2)
    // Distances double…
    for (const k of ['handFwd', 'handWide', 'rootUp', 'rootFwd', 'chestUp', 'chestFwd'] as const) {
      expect(big[k], k).toBeCloseTo(one[k] * 2, 9)
    }
    // …weights, tones and the contact mask do NOT. A doubled `root` would ask
    // the pin to carry twice the body's weight; a doubled tone is not a tone.
    for (const k of ['handL', 'handR', 'root', 'upright', 'grip'] as const) {
      expect(big[k], k).toBe(one[k])
    }
    expect(big.tones).toEqual(one.tones)
    expect(big.pose).toEqual(one.pose) // angles are angles
  })

  it('scales a step\'s ground distance but not its progress', () => {
    // `u` is where the foot is through its swing (0..1); `fwd` is how far it
    // is going, in metres. Scaling the clock instead of the distance would
    // make a big body's step finish early rather than reach further.
    for (const p of [0.2, 0.5, 0.9]) {
      const one = sampleGetup(anyClip, p)
      const big = sampleGetup(anyClip, p, false, 2)
      expect(big.lead.u).toBe(one.lead.u)
      expect(big.trail.u).toBe(one.trail.u)
      expect(big.lead.fwd).toBeCloseTo(one.lead.fwd * 2, 9)
      expect(big.trail.fwd).toBeCloseTo(one.trail.fwd * 2, 9)
    }
  })

  it('a small body reaches proportionally less far', () => {
    const one = sampleGetup(anyClip, 0.6)
    const small = sampleGetup(anyClip, 0.6, false, 0.5)
    expect(small.rootUp).toBeCloseTo(one.rootUp * 0.5, 9)
    expect(small.handFwd).toBeCloseTo(one.handFwd * 0.5, 9)
  })

  it('mirroring and scaling compose in either sense', () => {
    // Mirror swaps the sides; scale multiplies the distances. They touch
    // different fields, so the result must not depend on their order — and a
    // mirrored clip must still be scaled, which an early return could miss.
    const m = sampleGetup(anyClip, 0.45, true, 1.5)
    const u = sampleGetup(anyClip, 0.45, true, 1)
    expect(m.handFwd).toBeCloseTo(u.handFwd * 1.5, 9)
    expect(m.handL).toBe(u.handL) // the mirrored weight, unscaled
    expect(m.lead.fwd).toBeCloseTo(u.lead.fwd * 1.5, 9)
  })
})
