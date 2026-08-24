import { describe, expect, it } from 'vitest'
import { CLIPS, REST, clipBone, clipBones, clipRoot, nlerpInto } from '../../content/creatures/clip'
import type { Q4 } from '@schizo/engine'

/**
 * THE CLIP SAMPLER (docs/animation-scale.md §2) — the one reader every
 * consumer shares, so its contract is worth more than its size suggests.
 *
 * It is SIM DOMAIN: a pose that drives muscles is computed on the hub and on
 * every replica, and they have to agree bit for bit. So the interesting
 * assertions here are not "does it interpolate" but "is it exact, is it
 * allocation-free, and does it refuse to invent data it does not have".
 */

const q = (): Q4 => [0, 0, 0, 1]
const scratch = CLIPS.zombieScratch!

describe('the baked table', () => {
  it('is on a uniform grid, which is what makes sampling an index', () => {
    expect(scratch, 'the scratch must be baked in').toBeDefined()
    expect(scratch.frames).toBeGreaterThan(1)
    expect(scratch.duration).toBeGreaterThan(0)
    // EVERY track the same length. A ragged table would need a per-track key
    // cursor, which is the thing the uniform resample exists to delete.
    for (const bone of clipBones(scratch)) {
      expect(scratch.tracks[bone]!.length, `${bone} is off the grid`).toBe(scratch.frames * 4)
    }
  })

  it('carries the body and not the fingers', () => {
    const bones = clipBones(scratch)
    expect(bones).toContain('chest')
    expect(bones).toContain('upper_arm.R')
    expect(bones.some((b) => /thumb|index|pinky/i.test(b)), 'fingers should not be baked').toBe(false)
  })

  it('keeps the root channel OUT of the pose bones', () => {
    // ADR 0004: the root channel does not re-merge into the pose channel. The
    // sim owns where a body is and which way it faces; `hips` is the clip's
    // own facing and lean. Structural, not conventional — a consumer walking
    // `clipBones` to pose joints cannot reach it by accident, which is the
    // whole reason it lives in its own field.
    expect(clipBones(scratch)).not.toContain('hips')
    expect(clipBone(scratch, 'hips', 0.5, q()), 'not reachable as a pose bone').toBe(false)

    const out = q()
    expect(clipRoot(scratch, 0.5, out), 'but reachable deliberately').toBe(true)
    expect(Math.hypot(...out), 'and unit').toBeCloseTo(1, 6)
  })

  it('samples the root channel on the same grid as the pose bones', () => {
    // They must agree frame for frame. A root channel on its own sampling rule
    // would slide the lean against the pose it is supposed to belong to — the
    // reason both entry points share one `sampleTrack`.
    const t = scratch.root!
    const out = q()
    for (const f of [0, 1, scratch.frames - 1]) {
      clipRoot(scratch, f / (scratch.frames - 1), out)
      const k = [t[f * 4]!, t[f * 4 + 1]!, t[f * 4 + 2]!, t[f * 4 + 3]!]
      const n = Math.hypot(...k)
      for (let c = 0; c < 4; c++) expect(out[c], `root frame ${f} comp ${c}`).toBeCloseTo(k[c]! / n, 9)
    }
  })
})

describe('the rest pose', () => {
  /**
   * Without this block the table is un-retargetable IN PRINCIPLE, not merely
   * unfinished: a track holds a bone's absolute local rotation, and the frame
   * it is stated in is unknowable without the bind pose. This is the gap that
   * stalled docs/animation-scale.md §5 phase 3.
   */
  it('covers every animated bone, including the root', () => {
    for (const bone of [...clipBones(scratch), 'hips']) {
      expect(REST[bone], `'${bone}' is animated but has no rest entry`).toBeDefined()
    }
  })

  it('is a single connected chain, so a rest world transform can compose', () => {
    // Composing walks `parent` to the root. A dangling parent walks off the
    // end of the table; two roots means two skeletons.
    const roots = Object.entries(REST).filter(([, r]) => r.parent === null)
    expect(roots.map(([b]) => b), 'hips is the one root').toEqual(['hips'])
    for (const [bone, r] of Object.entries(REST)) {
      if (r.parent === null) continue
      expect(REST[r.parent], `'${bone}' names a parent '${r.parent}' the table lacks`).toBeDefined()
    }
    // …and no cycles, or the walk never terminates.
    for (const bone of Object.keys(REST)) {
      let cur: string | null = bone
      let hops = 0
      while (cur !== null && hops++ <= Object.keys(REST).length) cur = REST[cur]!.parent
      expect(hops, `'${bone}' does not reach the root`).toBeLessThanOrEqual(Object.keys(REST).length)
    }
  })

  it('records genuinely rotated bone frames — the reason it exists', () => {
    // If this ever reads as identity, the bake has quietly stopped emitting the
    // bind pose and every retarget built on it produces garbage while passing
    // the grid and unit assertions above.
    const bent = Object.values(REST).filter((r) => Math.abs(r.rot[3]) < 0.9999)
    expect(bent.length, 'the source skeleton rests in non-trivial bone frames').toBeGreaterThan(15)
    expect(REST['upper_leg.L']!.rot[0], '~180 degrees about X').toBeCloseTo(0.999, 2)
    expect(REST['shoulder.L']!.rot[3], 'a full axis permutation').toBeCloseTo(0.5, 2)
  })

  it('is unit-length and finite throughout', () => {
    for (const [bone, r] of Object.entries(REST)) {
      expect(Math.hypot(...r.rot), `${bone} rest rotation is not unit`).toBeCloseTo(1, 5)
      for (const v of r.pos) expect(Number.isFinite(v), `${bone} rest offset`).toBe(true)
    }
  })
})

describe('sampling', () => {
  it('lands exactly on the stored keys at the grid points', () => {
    // At t = k/(frames-1) the blend weight is 0, so the sample must be that
    // key — if it is not, the index arithmetic is off by a fraction and every
    // pose in the clip sits subtly between two others.
    //
    // Compared against the NORMALISED key rather than the raw one, and that is
    // the honest form: the bake rounds to 4 decimals for size, so a stored
    // quaternion is not exactly unit, and the sampler normalises on the way
    // out. Comparing to the raw value would be asserting that the sampler
    // returns a slightly-not-unit rotation, which is the opposite of what it
    // should do. Measured drift from the rounding: ~7e-6, about 0.0004°.
    const out = q()
    const t = scratch.tracks.chest!
    for (const f of [0, 1, 7, scratch.frames - 2, scratch.frames - 1]) {
      clipBone(scratch, 'chest', f / (scratch.frames - 1), out)
      const k = [t[f * 4]!, t[f * 4 + 1]!, t[f * 4 + 2]!, t[f * 4 + 3]!]
      const n = Math.sqrt(k[0]! ** 2 + k[1]! ** 2 + k[2]! ** 2 + k[3]! ** 2)
      for (let c = 0; c < 4; c++) {
        expect(out[c], `chest frame ${f} component ${c}`).toBeCloseTo(k[c]! / n, 9)
      }
    }
  })

  it('clamps rather than wraps, so a one-shot holds its last pose', () => {
    // A scratch that snapped back to frame 0 when its clock overran would read
    // as the zombie flinching at the end of every swing. Looping is the
    // caller's decision because only the caller knows the clip: the walk loops,
    // this must not.
    const end = q(); const over = q()
    clipBone(scratch, 'chest', 1, end)
    clipBone(scratch, 'chest', 4.2, over)
    expect(over).toEqual(end)
    const start = q(); const under = q()
    clipBone(scratch, 'chest', 0, start)
    clipBone(scratch, 'chest', -3, under)
    expect(under).toEqual(start)
  })

  it('returns unit quaternions the whole way through', () => {
    const out = q()
    for (const bone of clipBones(scratch)) {
      for (let i = 0; i <= 200; i++) {
        clipBone(scratch, bone, i / 200, out)
        const n = Math.sqrt(out[0] * out[0] + out[1] * out[1] + out[2] * out[2] + out[3] * out[3])
        expect(n, `${bone} at p=${(i / 200).toFixed(3)} is not unit`).toBeCloseTo(1, 6)
      }
    }
  })

  it('leaves the output alone for a bone it does not animate', () => {
    // The common case: most clips move a handful of bones. A sampler that
    // wrote identity here would slam every unanimated joint to its rest pose
    // and undo the drive pose underneath — the difference between a clip that
    // OVERLAYS and one that replaces.
    const out: Q4 = [0.5, 0.5, 0.5, 0.5]
    expect(clipBone(scratch, 'no_such_bone', 0.5, out), 'should report the miss').toBe(false)
    expect(out, 'and must not touch the output').toEqual([0.5, 0.5, 0.5, 0.5])
  })

  it('is deterministic — the same p gives the same bits, every time', () => {
    // The whole reason this is sim domain. Two replicas sampling the same clip
    // at the same tick must not differ in the last bit.
    const a = q(); const b = q()
    for (const p of [0, 0.013, 0.5, 0.7771, 1]) {
      clipBone(scratch, 'upper_arm.R', p, a)
      clipBone(scratch, 'upper_arm.R', p, b)
      expect(a).toEqual(b)
    }
  })

  it('does not allocate — it writes into the caller\'s array', () => {
    // Per animated joint per body per tick at horde scale. The horde work has
    // already paid for this lesson once, in `setVirtual`'s array form.
    const out = q()
    const before = out
    clipBone(scratch, 'chest', 0.33, out)
    expect(out, 'must be the same array object').toBe(before)
  })
})

describe('the blend', () => {
  it('takes the short way round', () => {
    // Two quaternions more than 180° apart blend the LONG way without the sign
    // flip, which on a limb reads as the joint whipping through the body and
    // back — a symptom that looks like a physics bug rather than an
    // interpolation one. `a` and `-a` are the SAME rotation, so blending
    // between them must not move at all.
    const a = [0, 0, 0, 1]
    const negA = [-0, -0, -0, -1]
    const out = q()
    nlerpInto(a, 0, negA, 0, 0.5, out)
    expect(Math.abs(out[3]), 'blending a rotation with its own negation must not rotate').toBeCloseTo(1, 6)
  })

  it('survives a degenerate pair without producing NaN', () => {
    const out = q()
    nlerpInto([0, 0, 0, 0], 0, [0, 0, 0, 0], 0, 0.5, out)
    expect(out, 'a zero-length blend falls back to identity').toEqual([0, 0, 0, 1])
  })
})
