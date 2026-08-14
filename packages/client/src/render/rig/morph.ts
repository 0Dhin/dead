import {
  isIdentityMorph, morphAxis, scaleByAxis,
  type BodyMorph, type MorphAxis, type MorphRegion, type PrimGeom,
} from '@schizo/engine'
import type { BoneDef, RigDef } from '../../def'

/**
 * Skeleton morph — the render side of the size mechanic (ADR 0007).
 *
 * Given a body morph, build a per-INSTANCE scaled copy of the rig so a
 * tall/short/fat/long-limbed pawn is DRAWN at its real proportions. Because
 * the arm IK reads limb lengths straight off `rig.bones[*].pivot` (a forearm's
 * pivot IS the upper arm's length), scaling the shared RigDef makes the FK
 * draw AND every IK solve use the same morphed bones — so the hands reach the
 * true world point at any size instead of solving against a 1.75 m skeleton
 * and drawing a different one.
 *
 * The rule, matching the engine's `deriveBodyDims` and the doll's `sizeParts`:
 *   • a bone's OWN geom + offset scale by ITS region (length axis ← len, the
 *     two girth axes ← wid);
 *   • its PIVOT — a position in the PARENT's frame — scales by the PARENT's
 *     region, so a child sits at the end of the (scaled) parent segment.
 * `height`/`girth` are global multipliers layered on the per-region len/wid.
 *
 * The identity morph returns the ORIGINAL rig OBJECT — not a copy — which is
 * both the byte-identity guarantee and the reason a default pawn allocates
 * nothing per instance.
 */

// Each bone's region governs its OWN geometry. Shoulders ride the chest, so
// they are torso; arms/forearms are arm (their pivots then ride the parent's
// region — the shoulder on the chest, the forearm on the upper arm).
const BONE_REGION: Record<string, MorphRegion> = {
  pelvis: 'torso', belly: 'torso', chest: 'torso', shoulderL: 'torso', shoulderR: 'torso',
  neck: 'head', head: 'head', eyeL: 'head', eyeR: 'head',
  armL: 'arm', armR: 'arm', foreArmL: 'arm', foreArmR: 'arm',
  handL: 'hand', handR: 'hand',
  indexL: 'hand', indexR: 'hand', fingersL: 'hand', fingersR: 'hand', thumbL: 'hand', thumbR: 'hand',
  thighL: 'leg', thighR: 'leg', shinL: 'leg', shinR: 'leg',
  footL: 'foot', footR: 'foot',
}

// A box is the pawn rig's only prim. Length runs down Y for every segment
// EXCEPT the foot, whose length runs along Z (it points forward) — so the foot
// takes `len` on Z and `wid` on Y/X. Other prim kinds (custom rigs) scale
// uniformly; the biped never reaches that path.
const scaleGeom = (g: PrimGeom, a: MorphAxis, foot: boolean): PrimGeom => {
  if (g.kind !== 'box') {
    if (g.kind === 'sphere') return { kind: 'sphere', r: g.r * a.wid }
    if (g.kind === 'cylinder') return { kind: 'cylinder', r: g.r * a.wid, hh: g.hh * a.len }
    if (g.kind === 'cone') return { kind: 'cone', r: g.r * a.wid, hh: g.hh * a.len }
    return g // capsule — unused by the biped rig
  }
  return { kind: 'box', he: scaleByAxis(g.he, a, foot) }
}

const regionOf = (name: string | undefined): MorphRegion =>
  (name !== undefined ? BONE_REGION[name] : undefined) ?? 'torso'

/** Per-instance scaled rig for a body morph (or the original rig at identity). */
export function morphRig(rig: RigDef, morph: BodyMorph): RigDef {
  if (isIdentityMorph(morph)) return rig
  // The standing-doll tracks register a drawn bone against a physics part, and
  // the offset between them is `bone pivot − part centre` in the part's frame.
  // BOTH sides just scaled, so the offset has to as well — by the same region
  // axes, since it is a distance inside that segment. Miss this and every limb
  // draws a fixed canonical distance off its physics part at any other size,
  // which reads as the body coming apart the instant it takes a hit. The
  // authored offsets' own comment warns they "fail on a millimetre"; at 2×
  // they would be out by centimetres.
  const doll = rig.doll === undefined ? undefined : Object.fromEntries(
    Object.entries(rig.doll).map(([bone, track]) => {
      const region = regionOf(bone)
      return [bone, { ...track, offset: scaleByAxis(track.offset, morphAxis(morph, region), region === 'foot') }]
    }),
  )
  const bones: Record<string, BoneDef> = {}
  for (const [name, bone] of Object.entries(rig.bones)) {
    const region = regionOf(name)
    const own = morphAxis(morph, region)
    const foot = region === 'foot'
    // The pivot lives in the PARENT's frame, so it scales by the PARENT's
    // region (the root has no parent: use its own, so its small offset still
    // tracks). Mixing these up is the failure that reads as a limb starting
    // in the right place and ending in the wrong one.
    const pRegion = regionOf(bone.parent ?? name)
    const pAxis = morphAxis(morph, pRegion)
    const parentIsFoot = pRegion === 'foot'
    bones[name] = {
      ...bone,
      geom: scaleGeom(bone.geom, own, foot),
      offset: scaleByAxis(bone.offset, own, foot),
      pivot: scaleByAxis(bone.pivot, pAxis, parentIsFoot),
    }
  }
  return { ...rig, bones, ...(doll === undefined ? {} : { doll }) }
}

/** Every region a bone can name — exported so a test can assert the map covers
 *  the rig's whole bone table rather than silently defaulting a misspelled
 *  name to 'torso', and that it AGREES with the doll's part→region map on the
 *  names they share. */
export const boneRegions = (): Readonly<Record<string, MorphRegion>> => BONE_REGION
