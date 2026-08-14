import { describe, expect, it } from 'vitest'
import { BODY } from '@schizo/engine'
import { ELBOW_Y, TORSO_HALF_W, dollJoints, dollParts } from '../src/muscle'
import { pawnView } from '../src/view'

/**
 * The humanoid's anatomy is written down in FOUR independent places and
 * nothing in the type system relates them:
 *
 *   1. `BODY`                  — the canonical anthropometry (engine)
 *   2. `dollParts`/`dollJoints`— the physical skeleton (segment boxes, anchors)
 *   3. `pawnView().rig.bones`  — the drawn skeleton (bone pivots)
 *   4. `pawnView().rig.doll`   — the offset BETWEEN 2 and 3, per tracked bone
 *
 * They agreed by hand and by luck. This suite re-derives (4) from (2) and (3)
 * and cross-checks both against (1), so a millimetre of drift fails here
 * instead of shipping as a limb that floats beside the body the instant
 * physics shows through — a failure mode with no other gate in front of it
 * (the goldens run on a fixture that has no doll at all).
 *
 * If you change a segment length, expect this to fail. That is the point:
 * it tells you the other three places you have to change.
 */

const parts = dollParts()
const joints = dollJoints()
const rig = pawnView().rig!
const bones = rig.bones
const tracks = rig.doll!

/** A bone's pivot in the ENTITY frame — the pivot chain summed to the root. */
const pivotOf = (name: string): [number, number, number] => {
  let x = 0, y = 0, z = 0
  for (let n: string | undefined = name; n !== undefined; n = bones[n].parent) {
    const p = bones[n].pivot
    x += p[0]; y += p[1]; z += p[2]
  }
  return [x, y, z]
}

const centreOf = (part: string): [number, number, number] => {
  const p = parts[part].pos ?? [0, 0, 0]
  return [p[0], p[1], p[2]]
}

const MM = 1e-3

describe('anatomy: the four encodings agree', () => {
  it('every doll track offset equals (bone pivot − part centre)', () => {
    for (const [bone, track] of Object.entries(tracks)) {
      expect(bones[bone], `track names a bone that does not exist: ${bone}`).toBeDefined()
      expect(parts[track.part], `track names a part that does not exist: ${track.part}`).toBeDefined()
      const pivot = pivotOf(bone)
      const centre = centreOf(track.part)
      for (let i = 0; i < 3; i++) {
        expect(
          Math.abs(track.offset[i] - (pivot[i] - centre[i])),
          `${bone}.offset[${i}] should be ${(pivot[i] - centre[i]).toFixed(4)}`,
        ).toBeLessThan(MM)
      }
    }
  })

  it('a joint anchor is the SAME point on both of its parts', () => {
    // anchorA is in part A's frame, anchorB in part B's — they must resolve to
    // one world point, or the joint yanks the segments together on tick one.
    for (const [name, j] of Object.entries(joints)) {
      const a = centreOf(j.a)
      const b = centreOf(j.b)
      for (let i = 0; i < 3; i++) {
        const pa = a[i] + j.anchorA[i]
        const pb = b[i] + j.anchorB[i]
        expect(Math.abs(pa - pb), `${name} anchor axis ${i}: ${pa.toFixed(4)} vs ${pb.toFixed(4)}`)
          .toBeLessThan(2 * MM)
      }
    }
  })

  it('every doll part is hidden, and every hidden part exists', () => {
    // A doll part left out of hideParts draws as a bare box inside the
    // character — the most embarrassing possible way to add a limb.
    const hidden = new Set(rig.hideParts ?? [])
    for (const name of Object.keys(parts)) {
      expect(hidden.has(name), `doll part '${name}' is not in hideParts`).toBe(true)
    }
    for (const name of hidden) {
      if (name === 'body') continue // the capsule, not a doll part
      expect(parts[name], `hideParts names '${name}', which is not a doll part`).toBeDefined()
    }
  })

  it('the mass budget still adds up to a person', () => {
    const vol = (g: { kind: string; he?: [number, number, number] }): number =>
      g.kind === 'box' && g.he ? 8 * g.he[0] * g.he[1] * g.he[2] : 0
    let total = 0
    for (const p of Object.values(parts)) total += vol(p.geometry as never) * (p.density ?? 0)
    // schizo ADR 0016's honest mass: the doll stands in for an 80 kg pawn. Reactions
    // only read right if the segment masses are real, so this is a contract,
    // not a sanity check.
    expect(total).toBeGreaterThan(74)
    expect(total).toBeLessThan(81)
    expect(BODY.mass).toBe(80)
  })

  it('the sole sits exactly on the capsule sole', () => {
    // This is the load-bearing one: the doll must stand in the same box the
    // capsule does, or a ragdoll hand-back drops the pawn through the floor
    // or pops it into the air. Before the 13-part anatomy the SHIN's bottom
    // played this role, because there was no foot.
    const footC = centreOf('footL')
    const he = (parts.footL.geometry as { he: [number, number, number] }).he
    expect(Math.abs((footC[1] - he[1]) + BODY.capsuleHalf)).toBeLessThan(2 * MM)
    expect(centreOf('footR')[1]).toBeCloseTo(footC[1], 6) // and symmetric
  })

  it('the head sits where the DRAWN head sits', () => {
    // Not against BODY.capsuleHalf: the drawn head tops out ~3.7 cm above the
    // capsule (an authored fact of the rig — a 1.75 m capsule wearing a
    // slightly taller silhouette), and the doll agrees with the RIG, which is
    // what the blend needs. Pinned so the two cannot drift apart.
    const headC = centreOf('head')
    const hhe = (parts.head.geometry as { he: [number, number, number] }).he
    const drawn = pivotOf('head')
    const bone = bones.head
    const drawnTop = drawn[1] + bone.offset[1] + (bone.geom as { he: [number, number, number] }).he[1]
    expect(headC[1] + hhe[1]).toBeCloseTo(drawnTop, 3)
  })

  it('hips and shoulders sit at the canonical landmarks', () => {
    // Cross-check against BODY, the encoding the other three are supposed to
    // be expressing. Heights are from the FEET there, entity-centre here.
    const hip = centreOf('pelvis')[1] + joints.hipL.anchorA[1]
    expect(hip + BODY.capsuleHalf).toBeCloseTo(BODY.hipHeight, 2)
    const shoulder = centreOf('torso')[1] + joints.shoulderL.anchorA[1]
    expect(shoulder + BODY.capsuleHalf).toBeCloseTo(BODY.shoulderHeight, 2)
  })

  it('the damage router\'s landmarks match the parts they describe', () => {
    // TORSO_HALF_W and ELBOW_Y turn a hit POINT into a limb (the capsule is
    // one collider, so the ray never says which). They are plain constants
    // for readability, which means only this test stops them drifting from
    // the anatomy — and a wrong TORSO_HALF_W silently sends arm shots to the
    // torso again, which is the exact bug they exist to fix.
    const torsoHe = (parts.torso.geometry as { he: [number, number, number] }).he
    expect(TORSO_HALF_W).toBeCloseTo(torsoHe[0], 4)
    expect(ELBOW_Y).toBeCloseTo(centreOf('armL')[1] + joints.elbowL.anchorA[1], 4)
    // …and the arms must actually hang OUTSIDE that half-width, or the test
    // above is satisfiable by a router that can never fire.
    expect(Math.abs(centreOf('armL')[0])).toBeGreaterThan(TORSO_HALF_W)
    expect(Math.abs(centreOf('foreArmR')[0])).toBeGreaterThan(TORSO_HALF_W)
  })

  it('the arm reaches as far as the canon says it does', () => {
    // shoulder → elbow → fingertip, from the physical segments alone.
    const shoulder = centreOf('torso')[1] + joints.shoulderL.anchorA[1]
    const elbow = centreOf('armL')[1] + joints.elbowL.anchorA[1]
    const foreHe = (parts.foreArmL.geometry as { he: [number, number, number] }).he
    const tip = centreOf('foreArmL')[1] - foreHe[1]
    expect(shoulder - tip).toBeCloseTo(BODY.armReach, 2)
    expect(shoulder - elbow).toBeGreaterThan(0.2) // the elbow is between them
    expect(elbow - tip).toBeGreaterThan(0.2)
  })
})
