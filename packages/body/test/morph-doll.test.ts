import { describe, expect, it } from 'vitest'
import { DEFAULT_MORPH, normalizeMorph, type V3 } from '@schizo/engine'
import { dollJoints, dollParts } from '../src/muscle'

/**
 * Sizing the doll (ADR 0007). The doll postdates the morph by a milestone, so
 * unlike the capsule and the rig there was no prior implementation to restore
 * — this is the new surface, and it is the one where being wrong is invisible
 * until a limb floats.
 *
 * The load-bearing property is that the skeleton stays CONNECTED: every part
 * centre must equal `parent + anchorA − anchorB`. Scale the boxes without
 * re-laying the chain and the joints spend the first tick violently hauling
 * thirteen bodies into place; scale the anchors by the wrong region and a long
 * arm hangs off a joint that never moved.
 */

const partsOf = (m?: Parameters<typeof normalizeMorph>[0]) =>
  dollParts(m ? { morph: normalizeMorph(m) } : undefined)
const jointsOf = (m?: Parameters<typeof normalizeMorph>[0]) =>
  m ? dollJoints(normalizeMorph(m)) : dollJoints()

/** Every joint's two bodies must meet exactly where the joint says they do. */
const assertChainConnected = (m?: Parameters<typeof normalizeMorph>[0]): void => {
  const parts = partsOf(m)
  const joints = jointsOf(m)
  for (const [name, j] of Object.entries(joints)) {
    const a = parts[j.a].pos as V3
    const b = parts[j.b].pos as V3
    for (let i = 0; i < 3; i++) {
      expect(b[i], `${name} axis${i}: ${j.b} hangs off ${j.a}`).toBeCloseTo(
        a[i] + j.anchorA[i] - j.anchorB[i], 9,
      )
    }
  }
}

describe('the doll at size', () => {
  it('IDENTITY returns the authored layout untouched', () => {
    // Load-bearing, not an optimisation: re-deriving the chain at identity
    // lands foreArm and thigh 7e-18 and 3e-17 off their authored centres —
    // measured — which is enough to change contact bit-patterns and move the
    // goldens. So the identity morph must short-circuit to the literals.
    const p = partsOf()
    expect(p.torso.pos).toEqual([0, 0.395, 0])
    expect(p.head.pos).toEqual([0, 0.795, 0])
    expect(p.foreArmL.pos).toEqual([-0.26, 0.057, 0]) // the one that drifts
    expect(p.thighL.pos).toEqual([-0.095, -0.162, 0]) // …and the other
    expect(p.footL.pos).toEqual([-0.095, -0.84, -0.045])
    expect(partsOf(DEFAULT_MORPH).torso.pos).toEqual([0, 0.395, 0])
  })

  it('the authored skeleton is connected — the premise the sizing rests on', () => {
    // If this fails the re-derivation is not reproducing the hand-authored
    // layout, and every scaled body is built on a wrong assumption.
    assertChainConnected()
  })

  it('stays connected at a uniform size', () => {
    assertChainConnected({ height: 1.8 })
    assertChainConnected({ height: 0.55 })
  })

  it('stays connected under a PER-REGION morph — the hard case', () => {
    // Long arms, short legs, big head, wide torso: nothing shares a factor, so
    // an anchor scaled by the wrong region cannot hide behind a uniform one.
    assertChainConnected({
      arm: { len: 1.6 }, leg: { len: 0.7 }, head: { len: 1.3, wid: 1.3 },
      torso: { wid: 1.4 }, foot: { len: 1.5 },
    })
  })

  it('scales segment boxes along the right axis — and the foot points forward', () => {
    const base = partsOf()
    const tall = partsOf({ height: 2 })
    const he = (p: typeof base[string]): V3 => (p.geometry as { he: V3 }).he
    // A limb's LENGTH is its Y…
    expect(he(tall.thighL)[1]).toBeCloseTo(he(base.thighL)[1] * 2, 9)
    // …but the foot's length is its Z, because a foot points forward. Get this
    // backwards and a tall body gets flippers instead of long feet.
    const bigFeet = partsOf({ foot: { len: 2 } })
    expect(he(bigFeet.footL)[2]).toBeCloseTo(he(base.footL)[2] * 2, 9)
    expect(he(bigFeet.footL)[1]).toBeCloseTo(he(base.footL)[1], 9) // not taller
  })

  it('girth widens across the segment without lengthening it', () => {
    const base = partsOf()
    const wide = partsOf({ girth: 1.5 })
    const he = (p: typeof base[string]): V3 => (p.geometry as { he: V3 }).he
    expect(he(wide.torso)[0]).toBeCloseTo(he(base.torso)[0] * 1.5, 9)
    expect(he(wide.torso)[2]).toBeCloseTo(he(base.torso)[2] * 1.5, 9)
    expect(he(wide.torso)[1]).toBeCloseTo(he(base.torso)[1], 9)
  })

  it('leaves DENSITY alone, so mass follows volume and is not cubed twice', () => {
    // mass = density × volume, and the boxes already carry the volume — a 2×
    // body is 8× heavy for free. Scaling density too would make it 64×.
    const base = partsOf()
    const tall = partsOf({ height: 2, girth: 2 })
    for (const k of Object.keys(base)) {
      expect(tall[k].density, `${k} density`).toBe(base[k].density)
    }
  })

  it('does NOT scale the joint cones — an angle is an angle at every size', () => {
    // The cones are the safety net that keeps a slack body's flail anatomical.
    // A "scaled" cone would let a big body's shoulder bend somewhere a
    // shoulder does not go.
    const base = jointsOf()
    const big = jointsOf({ height: 2, arm: { len: 1.7 } })
    // `limits` lives on the revolute/spherical arms of the JointDef union and
    // means a cone on one and a hinge range on the other; the assertion is the
    // same for both, so read it structurally.
    const cone = (j: unknown): unknown => (j as { limits?: unknown }).limits
    for (const [name, j] of Object.entries(base)) {
      expect(cone(big[name]), `${name} limits`).toEqual(cone(j))
      expect(cone(j), `${name} has limits at all`).toBeDefined()
    }
  })

  it('keeps the joint NAMES stable, so remoteHoldJoints still covers them all', () => {
    // pawn.ts derives remoteHoldJoints from dollJoints() by construction; a
    // sized body that renamed or dropped one would free-swing on replicas.
    expect(Object.keys(jointsOf({ height: 1.9 }))).toEqual(Object.keys(jointsOf()))
  })

  it('HEIGHT lengthens without widening — the two axes are independent', () => {
    // Worth stating plainly, because it is the first thing that surprises:
    // `height` scales LENGTHS only and `girth` scales WIDTHS only, so
    // `{height: 2}` is a stretched body, not a giant. A uniform giant asks for
    // both. Inherited from the ancestor's model and kept deliberately — it is
    // what makes "lanky" and "stocky" expressible at all.
    const base = partsOf()
    const tall = partsOf({ height: 1.8 })
    const he = (p: typeof base[string]): V3 => (p.geometry as { he: V3 }).he
    expect(he(tall.thighL)[1]).toBeCloseTo(he(base.thighL)[1] * 1.8, 9) // longer
    expect(he(tall.thighL)[0]).toBeCloseTo(he(base.thighL)[0], 9) // …not thicker
    const drop = (p: typeof base): number => (p.pelvis.pos as V3)[1] - (p.footL.pos as V3)[1]
    // Hip-to-sole grows by height across every LENGTH in the chain. It falls a
    // hair short of a clean 1.8× because one link in it — the ankle's rise off
    // the foot's centre — is a foot THICKNESS, and thickness is girth's.
    expect(drop(tall)).toBeGreaterThan(drop(base) * 1.75)
    expect(drop(tall)).toBeLessThan(drop(base) * 1.8)
  })

  it('a uniform giant (height AND girth) scales every dimension together', () => {
    const base = partsOf()
    const giant = partsOf({ height: 2, girth: 2 })
    const he = (p: typeof base[string]): V3 => (p.geometry as { he: V3 }).he
    for (const k of ['torso', 'thighL', 'armL', 'head', 'footL']) {
      for (let i = 0; i < 3; i++) {
        expect(he(giant[k])[i], `${k} axis${i}`).toBeCloseTo(he(base[k])[i] * 2, 9)
      }
    }
    const drop = (p: typeof base): number => (p.pelvis.pos as V3)[1] - (p.footL.pos as V3)[1]
    expect(drop(giant)).toBeCloseTo(drop(base) * 2, 6) // now exactly double
  })

  it('long legs raise the hips without touching the arms', () => {
    const base = partsOf()
    const legs = partsOf({ leg: { len: 1.5 } })
    // Hip-to-sole grew…
    const hipToSole = (p: typeof base): number => (p.pelvis.pos as V3)[1] - (p.footL.pos as V3)[1]
    expect(hipToSole(legs)).toBeGreaterThan(hipToSole(base) * 1.4)
    // …while the arm segment is untouched, because it is another region.
    expect((legs.armL.geometry as { he: V3 }).he).toEqual((base.armL.geometry as { he: V3 }).he)
  })
})
