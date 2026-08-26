import * as THREE from 'three'
import { qToRotVec } from '@schizo/engine'
import { dollJoints, dollParts } from '@schizo/body'
import type { Pose } from '@schizo/body'
import { PREVIEW } from '../shared/palette'

/**
 * THE COMMANDED POSE, drawn on the doll's own anatomy.
 *
 * This is the middle lane, and its name matters. It is NOT "the doll" — there
 * is no physics here, no joint solver, no tone, no contacts. It is the pose
 * the retarget COMMANDS: exactly the twelve targets `applyPose` would write to
 * the motors, drawn on the thirteen parts they act on.
 *
 * That distinction is the whole reason this lane earns its place. When a
 * retargeted body ends up looking wrong there are three candidate culprits —
 * the clip, the mapping, or the physics — and they need separating before
 * anyone can act. Raw lane wrong ⇒ the clip. Raw right but commanded wrong ⇒
 * the mapping. Both right but the acted body wrong ⇒ physics, which is where
 * the interesting answers live (joint cones, tone, a settled body's inert
 * motors) and where guessing is most expensive.
 *
 * FORWARD KINEMATICS FROM ANCHORS. A doll joint is not a parent-offset the way
 * a source bone is; it is two anchor points, one in each body's own frame.
 * `muscle.ts` states the rest relation directly — `child.pos = parent.pos +
 * anchorA − anchorB` — and the posed version is the same with the joint's
 * rotation between them:
 *
 *     childWorld = parentWorld · T(anchorA) · R(joint) · T(−anchorB)
 *
 * Built from `dollParts()` and `dollJoints()` rather than from a copy, so the
 * preview cannot drift from the anatomy it claims to show. `anatomy.test.ts`
 * already guards those against the drawn rig; this rides the same source.
 */

/** Which joint drives which part, and how its scalar becomes a rotation.
 *  Revolute joints in this anatomy are all `axis: 'x'`, asserted at build. */
const HINGE_AXIS = new THREE.Vector3(1, 0, 0)

const REGION_COLOR: Record<string, number> = {
  pelvis: PREVIEW.primary,
  torso: PREVIEW.primary,
  head: PREVIEW.primary,
}
const LIMB_COLOR = PREVIEW.secondary
const SHIN_COLOR = PREVIEW.tertiary

/**
 * Parts whose joint is commanded OUTSIDE its anatomical cone are tinted.
 *
 * Without this the lane is misleading in the one way that matters. It draws
 * the COMMANDED pose, and a command the joint cannot reach still draws
 * perfectly — so a clip that folds the body double looks like a bendy body
 * rather than like a clip the doll will refuse. `zombieScratch` is exactly
 * this case: its lunge asks the spine for far more than the ±0.5 rad cone
 * `dollJointsRaw` gives it.
 *
 * Which matters because it separates the two questions a reader is actually
 * asking — "is the retarget wrong" and "will the doll do this" — and they have
 * completely different answers.
 */
const OVER_LIMIT_COLOR = PREVIEW.fault

export interface DollPreview {
  root: THREE.Object3D
  /**
   * The pelvis — the top of the doll's own chain.
   *
   * Exposed so the clip viewer can drive the ROOT channel here, which the
   * retarget deliberately cannot: `retargetToDoll` gives pelvis `joint: null`
   * and reads `hips`, a bone the clip never animates, so root motion cannot
   * leak into a `Pose` (ADR 0004, satisfied by construction). That is right
   * for the game and wrong for a side-by-side, where the two lanes have to
   * show the same thing or the comparison means nothing.
   */
  pelvis: THREE.Object3D
  /** Apply a commanded pose. Parts that no joint drives follow their parent. */
  apply(pose: Pose): void
  /** Joints commanded outside their cone by the last `apply`. */
  overLimit(): string[]
}

export function buildDollPreview(): DollPreview {
  const parts = dollParts()
  const joints = dollJoints()
  const root = new THREE.Object3D()

  /** Part name → the node its geometry hangs on. */
  const nodes = new Map<string, THREE.Object3D>()
  /** Joint name → the node whose rotation IS that joint. */
  const pivots = new Map<string, THREE.Object3D>()

  const meshFor = (name: string): THREE.Object3D => {
    const p = parts[name]!
    const g = p.geometry
    if (g.kind !== 'box') throw new Error(`doll-preview: '${name}' is not a box`)
    const geo = new THREE.BoxGeometry(g.he[0] * 2, g.he[1] * 2, g.he[2] * 2)
    const mat = new THREE.MeshStandardMaterial({
      color: REGION_COLOR[name] ?? (name.startsWith('shin') || name.startsWith('foot') ? SHIN_COLOR : LIMB_COLOR),
      roughness: 0.7,
      metalness: 0,
      transparent: true,
      opacity: 0.9,
    })
    const holder = new THREE.Object3D()
    const mesh = new THREE.Mesh(geo, mat)
    // The studio lights one character and gives it a floor to land on; a lane
    // that cast no shadow read as floating beside one that did.
    mesh.castShadow = true
    mesh.receiveShadow = true
    holder.add(mesh)
    return holder
  }

  // The pelvis is the root: `dollParts` positions every part in the ENTITY
  // frame, and the pelvis is the one nothing hangs off.
  const pelvis = meshFor('pelvis')
  pelvis.position.set(...(parts.pelvis!.pos as [number, number, number]))
  nodes.set('pelvis', pelvis)
  root.add(pelvis)

  // …and the ENTITY frame's origin is the capsule CENTRE, not the soles
  // (`muscle.ts`: "entity origin = the pawn's capsule center, 0.875m above its
  // feet"). Left alone the doll stands buried to the shins while the source
  // skeleton — whose own root puts its toes at y=0 — stands on the floor
  // beside it, and a reader comparing the two silently discounts a height
  // difference that is an artefact of this preview rather than the retarget.
  //
  // Derived from the anatomy rather than written as 0.875, so a morph or a
  // re-proportioned doll keeps standing on the floor.
  let lowest = Infinity
  for (const p of Object.values(parts)) {
    if (p.geometry.kind !== 'box' || !p.pos) continue
    lowest = Math.min(lowest, p.pos[1] - p.geometry.he[1])
  }
  root.position.y = Number.isFinite(lowest) ? -lowest : 0

  // Joints, parent-before-child. `dollJoints()` is authored in that order —
  // asserted rather than assumed, because a child built before its parent
  // would silently hang off the root instead.
  for (const [jointName, j] of Object.entries(joints)) {
    const parent = nodes.get(j.a)
    if (!parent) throw new Error(`doll-preview: joint '${jointName}' needs '${j.a}' built first`)
    if (j.kind === 'revolute' && j.axis !== 'x') {
      throw new Error(`doll-preview: '${jointName}' hinges about ${String(j.axis)}, not x`)
    }

    // The pivot sits at anchorA in the PARENT's frame and carries the joint's
    // rotation; the child's geometry then steps back by anchorB into place.
    const pivot = new THREE.Object3D()
    pivot.position.set(j.anchorA[0], j.anchorA[1], j.anchorA[2])
    parent.add(pivot)
    pivots.set(jointName, pivot)

    const child = meshFor(j.b)
    child.position.set(-j.anchorB[0], -j.anchorB[1], -j.anchorB[2])
    pivot.add(child)
    nodes.set(j.b, child)
  }

  const q = new THREE.Quaternion()
  const over = new Set<string>()
  /** Child part of each joint, for tinting. */
  const childOf = new Map<string, string>()
  const baseColor = new Map<string, number>()
  for (const [name, j] of Object.entries(joints)) {
    childOf.set(name, j.b)
    const m = (nodes.get(j.b)?.children[0] as THREE.Mesh | undefined)?.material as THREE.MeshStandardMaterial | undefined
    if (m) baseColor.set(j.b, m.color.getHex())
  }

  const tint = (joint: string, exceeded: boolean): void => {
    if (exceeded) over.add(joint)
    const part = childOf.get(joint)
    if (part === undefined) return
    const m = (nodes.get(part)?.children[0] as THREE.Mesh | undefined)?.material as THREE.MeshStandardMaterial | undefined
    m?.color.setHex(exceeded ? OVER_LIMIT_COLOR : (baseColor.get(part) ?? PREVIEW.primary))
  }

  const setBall = (joint: string, v: readonly number[]): void => {
    pivots.get(joint)?.quaternion.set(v[0]!, v[1]!, v[2]!, v[3]!)
    // The cone is stated per axis on the rotation vector, the same
    // approximation the solver's own limits use (`spherical`'s `limits`).
    const j = joints[joint]
    const lim = j?.kind === 'spherical' ? j.limits : undefined
    if (!lim) return tint(joint, false)
    const rv = qToRotVec([v[0]!, v[1]!, v[2]!, v[3]!])
    const out = (['x', 'y', 'z'] as const).some((ax, i) => {
      const r = lim[ax]
      return r !== undefined && (rv[i]! < r[0] || rv[i]! > r[1])
    })
    tint(joint, out)
  }
  const setHinge = (joint: string, angle: number): void => {
    pivots.get(joint)?.quaternion.copy(q.setFromAxisAngle(HINGE_AXIS, angle))
    // The retarget already clamps hinges, so "at the limit" is the signal —
    // it means the clip wanted more than the joint has.
    const j = joints[joint]
    const lim = j?.kind === 'revolute' ? j.limits : undefined
    tint(joint, lim !== undefined && (angle <= lim[0] + 1e-4 || angle >= lim[1] - 1e-4))
  }

  return {
    root,
    pelvis,
    overLimit: () => [...over],
    apply(pose) {
      over.clear()
      setBall('spine', pose.spine)
      setBall('neck', pose.neck)
      setBall('shoulderL', pose.shoulderL)
      setBall('shoulderR', pose.shoulderR)
      setBall('hipL', pose.hipL)
      setBall('hipR', pose.hipR)
      setHinge('elbowL', pose.elbowL)
      setHinge('elbowR', pose.elbowR)
      setHinge('kneeL', pose.kneeL)
      setHinge('kneeR', pose.kneeR)
      setHinge('ankleL', pose.ankleL)
      setHinge('ankleR', pose.ankleR)
    },
  }
}
