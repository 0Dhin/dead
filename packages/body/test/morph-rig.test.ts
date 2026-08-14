import { describe, expect, it } from 'vitest'
import { DEFAULT_MORPH, deriveBodyDims, normalizeMorph, type V3 } from '@schizo/engine'
import { boneRegions, morphRig } from '../../client/src/render/rig/morph'
import { pawnView } from '../src/view'
import { PART_REGION } from '../src/muscle'

/**
 * The drawn skeleton at size (ADR 0007). The physical body already scales; if
 * the drawn one does not, a sized character is a rig of canonical proportions
 * standing inside a capsule of another — feet through the floor, hands short
 * of every ledge, and a doll blend that tears the body apart on the first hit.
 *
 * The IK is why this scales the RigDef rather than the drawn output: the arm
 * solver reads limb lengths straight off `bones[*].pivot`, so a scaled rig
 * makes the FK draw and the IK solve agree by construction.
 */

const rig = pawnView().rig!
const scaled = (m: Parameters<typeof normalizeMorph>[0]) => morphRig(rig, normalizeMorph(m))

describe('morphRig', () => {
  it('returns the SAME rig object at identity — not an equal one', () => {
    // The byte-identity guarantee and the no-allocation path in one: a default
    // pawn must not get a per-instance copy of a 27-bone table every spawn.
    expect(morphRig(rig, DEFAULT_MORPH)).toBe(rig)
  })

  it('names a region for EVERY bone the pawn actually has', () => {
    // The lookup falls back to 'torso' for an unknown name, which is the right
    // default and a terrible silent failure: a new or renamed bone would scale
    // by the wrong region and only ever look slightly off. So it is asserted
    // rather than trusted.
    const regions = boneRegions()
    for (const name of Object.keys(rig.bones)) {
      expect(regions[name], `bone "${name}" has no morph region`).toBeDefined()
    }
  })

  it('scales a bone by its OWN region and its pivot by its PARENT\'s', () => {
    // The distinction that matters: a forearm's pivot is a position in the
    // UPPER arm's frame, so it measures the upper arm, not the forearm. Use
    // the wrong one and a limb starts in the right place and ends in the
    // wrong one. A leg-only morph makes it visible — the thigh is 'leg' and
    // its parent the pelvis is 'torso', so the two factors differ.
    const legs = scaled({ leg: { len: 1.5 } })
    const y = (b: { pivot: V3 }): number => b.pivot[1]
    // The SHIN's pivot lives in the thigh's frame → scales by leg.
    expect(y(legs.bones.shinL)).toBeCloseTo(y(rig.bones.shinL) * 1.5, 9)
    // The THIGH's pivot lives in the pelvis's frame → torso, untouched.
    expect(y(legs.bones.thighL)).toBeCloseTo(y(rig.bones.thighL), 9)
    // …and the thigh's own geometry still scaled, because that IS leg.
    const he = (b: { geom: unknown }): V3 => (b.geom as { he: V3 }).he
    expect(he(legs.bones.thighL)[1]).toBeCloseTo(he(rig.bones.thighL)[1] * 1.5, 9)
  })

  it('scales the doll TRACK offsets, or the body comes apart when hit', () => {
    // The offset registers a drawn bone against its physics part. Both sides
    // scale now; a fixed offset would draw every limb a canonical distance off
    // its part at any other size. The authored values' own comment warns they
    // fail on a millimetre — at 2× they would be out by centimetres.
    const big = scaled({ height: 2, girth: 2 })
    for (const [bone, track] of Object.entries(rig.doll!)) {
      const got = big.doll![bone].offset
      for (let i = 0; i < 3; i++) {
        expect(got[i], `${bone} offset axis${i}`).toBeCloseTo(track.offset[i] * 2, 9)
      }
    }
  })

  it('keeps the doll track PARTS and regions intact while scaling', () => {
    // Only the offset is geometry; the part name and tone lane are wiring.
    const big = scaled({ height: 1.6 })
    for (const [bone, track] of Object.entries(rig.doll!)) {
      expect(big.doll![bone].part).toBe(track.part)
      expect(big.doll![bone].region).toBe(track.region)
    }
  })

  it('draws a leg as long as the body model says the leg is', () => {
    // THE cohesion property: the drawn leg chain and the sim's legLength come
    // from the same morph, so a sized pawn's feet still meet its capsule.
    const m = normalizeMorph({ leg: { len: 1.4 }, height: 1.2 })
    const dims = deriveBodyDims(m)
    const s = scaled({ leg: { len: 1.4 }, height: 1.2 })
    // Hip → ankle down the drawn chain (pivots are the segment lengths).
    const chain = (r: typeof rig): number =>
      Math.abs(r.bones.shinL.pivot[1]) + Math.abs(r.bones.footL.pivot[1])
    expect(chain(s) / chain(rig)).toBeCloseTo(dims.legFactor, 6)
  })

  it('a girth-only morph widens the drawn body without lengthening it', () => {
    const wide = scaled({ girth: 1.5 })
    const he = (b: { geom: unknown }): V3 => (b.geom as { he: V3 }).he
    expect(he(wide.bones.chest)[0]).toBeCloseTo(he(rig.bones.chest)[0] * 1.5, 9)
    expect(he(wide.bones.chest)[1]).toBeCloseTo(he(rig.bones.chest)[1], 9)
  })
})

describe('the two region maps', () => {
  it('AGREE on every name the doll and the skeleton share', () => {
    // The doll names physics parts, the rig names drawn bones, and eleven
    // names appear in both. They are separate maps because the vocabularies
    // differ (the rig has a belly, a neck and fingers; the doll does not) —
    // but where they overlap they MUST agree, or a limb's physics scales one
    // way and its drawing another, and the body silently comes apart at any
    // size but 1. Two maps of one anatomy is the cost of the package
    // boundary; this is what keeps it from being a bug.
    const bones = boneRegions()
    let shared = 0
    for (const [name, region] of Object.entries(PART_REGION)) {
      if (bones[name] === undefined) continue
      shared++
      expect(bones[name], `"${name}": doll says ${region}, rig says ${bones[name]}`).toBe(region)
    }
    expect(shared, 'the maps overlap at all').toBeGreaterThan(10)
  })
})
