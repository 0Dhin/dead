import * as THREE from 'three'
import { resolveFactory } from '@schizo/engine'
import { PREVIEW } from '../shared/palette'
import type { Bench } from './bench'

/**
 * THE OVERLAYS — the numbers a def declares, drawn where they actually are.
 *
 * A `WieldSpec` is a dozen vectors and quaternions in the weapon's own frame:
 * `muzzle`, `grip` + `gripRot`, `support` + `supportRot`, a rest carry, a
 * holster pose, a `mount` seat, a first-person `viewmodel`. Every one is typed
 * into `entity.ts` and, before this, **drawn nowhere at all** — which is how
 * ADR 0024's mount came to be authored off headless numbers and be wrong.
 *
 * `gripRot` is the sharpest case. It is a quaternion describing how a palm
 * conforms to the weapon — *"hand frame: −y fingertips, −z palm normal, +x
 * thumb"* — and reading whether it points the way the comment says is not
 * something a person can do from four floats. Drawn as an axis triad it is
 * immediate.
 *
 * Joint cones are the same idea one entity over: the clip viewer already
 * reports *"N past the cone"* and has never been able to show what the cone
 * IS.
 *
 * Nothing here is a second source of truth — every overlay reads the live def
 * off the bench's own world.
 */

/** Axis triad arm length, metres. Long enough to read the orientation on a
 *  0.95 m rifle, short enough not to swamp a 0.3 m pistol. */
const AXIS = 0.09

/** How far the muzzle ray is drawn. A shot goes further; this is about
 *  reading the DIRECTION against the model, and a ray that leaves the frame
 *  takes the framing with it. */
const RAY = 0.6

/** Radius of the ball marking a bare point (a socket with no orientation). */
const DOT = 0.012

/** Cone lines per joint. Enough to read as a cone, few enough to see through
 *  when several overlap. */
const CONE_SEGMENTS = 16

/** How far a cone line reaches from its anchor. About a forearm, so the cone
 *  is read against the limb it governs. */
const CONE_LEN = 0.12

/** The shape of a joint, as much of it as an overlay needs. Narrowed by hand
 *  because `JointDef` is a discriminated union and every arm carries `limits`
 *  differently. */
interface JointLike {
  a: string
  anchorA?: number[]
  limits?: [number, number] | { x?: [number, number]; y?: [number, number]; z?: [number, number] }
}

export interface Overlay {
  group: THREE.Group
  dispose(): void
}

const materials: THREE.LineBasicMaterial[] = []
const mat = (color: number): THREE.LineBasicMaterial => {
  const m = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 })
  materials.push(m)
  return m
}

/**
 * An axis triad: three lines from a point, one per local axis.
 *
 * Colour is the studio's own ink rather than the RGB=XYZ convention, because
 * the palette rule here says the character's own colour is the only colour in
 * frame. Rank carries the axis instead: primary is FORWARD (−z, the way a
 * muzzle or a palm normal points), secondary is up, tertiary is right.
 */
function triad(pos: THREE.Vector3, rot: THREE.Quaternion, scale = 1): THREE.Object3D {
  const g = new THREE.Group()
  const arms: [THREE.Vector3, number][] = [
    [new THREE.Vector3(0, 0, -1), PREVIEW.primary],
    [new THREE.Vector3(0, 1, 0), PREVIEW.secondary],
    [new THREE.Vector3(1, 0, 0), PREVIEW.tertiary],
  ]
  for (const [dir, color] of arms) {
    const end = dir.clone().applyQuaternion(rot).multiplyScalar(AXIS * scale).add(pos)
    g.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([pos.clone(), end]), mat(color)))
  }
  return g
}

function dot(pos: THREE.Vector3, color: number): THREE.Object3D {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(DOT, 10, 8),
    new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }),
  )
  m.position.copy(pos)
  return m
}

const v3 = (a: readonly number[] | undefined): THREE.Vector3 | null =>
  a && a.length >= 3 ? new THREE.Vector3(a[0], a[1], a[2]) : null
const q4 = (a: readonly number[] | undefined): THREE.Quaternion =>
  a && a.length >= 4 ? new THREE.Quaternion(a[0], a[1], a[2], a[3]) : new THREE.Quaternion()

/**
 * Everything a wieldable declares, drawn in the weapon's own frame.
 *
 * Placed under a group carrying the entity's world transform, so the overlay
 * rides the model rather than sitting at the origin next to it.
 */
export function wieldOverlay(bench: Bench): Overlay | null {
  const ent = bench.world.entities.get(bench.id)
  const w = ent?.def?.wieldable as
    | {
        muzzle?: number[]
        grip?: number[]
        gripRot?: number[]
        support?: number[]
        supportRot?: number[]
        mount?: { butt?: number[] }
      }
    | undefined
  if (!ent || !w) return null

  const group = new THREE.Group()
  // The body part is the weapon's own frame — the same one every WieldSpec
  // vector is stated in.
  const rec = bench.world.bodies.get([...ent.partIds.values()][0] ?? -1)
  if (rec) {
    group.position.set(rec.currPos[0], rec.currPos[1], rec.currPos[2])
    group.quaternion.set(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3])
  }

  const grip = v3(w.grip)
  if (grip) group.add(triad(grip, q4(w.gripRot)))
  const support = v3(w.support)
  if (support) group.add(triad(support, q4(w.supportRot), 0.75))

  const muzzle = v3(w.muzzle)
  if (muzzle) {
    group.add(dot(muzzle, PREVIEW.fault))
    // The shot's own direction: −z in the weapon frame, which is what
    // `WieldSpec` says and what nothing has ever drawn.
    const end = new THREE.Vector3(0, 0, -RAY).add(muzzle)
    group.add(
      new THREE.Line(new THREE.BufferGeometry().setFromPoints([muzzle.clone(), end]), mat(PREVIEW.fault)),
    )
  }

  // The mount's BUTT — the plate that seats in the shoulder. Its partner,
  // `pocket`, is not drawn here and cannot be: it is a point in the WIELDER's
  // chest frame, and there is no wielder on a bench.
  const butt = v3(w.mount?.butt)
  if (butt) group.add(dot(butt, PREVIEW.secondary))

  return {
    group,
    dispose() {
      group.removeFromParent()
    },
  }
}

/**
 * The anatomical cone each spherical joint allows, as a fan of limit lines.
 *
 * The clip viewer reports *"N past the cone"* and cannot show what the cone
 * is; this is that. Drawn from the joint anchor along the parent's frame, out
 * to the per-axis limit the def declares.
 */
export function jointOverlay(bench: Bench): Overlay | null {
  const ent = bench.world.entities.get(bench.id)
  if (!ent?.def?.joints) return null
  // `joints` is an OrFactory, and on the one subject cones matter for — a
  // character — it IS a factory, because the anatomy derives from the body's
  // morph. Resolved with the entity's OWN spawn params through the engine's
  // own `resolveFactory`, which is the same call the world makes, so this is
  // not a second derivation of anything.
  const joints = resolveFactory(ent.def.joints, ent.params ?? {})

  const group = new THREE.Group()
  let drew = 0
  for (const j of Object.values(joints) as JointLike[]) {
    const partId = ent.partIds.get(j.a)
    const rec = partId !== undefined ? bench.world.bodies.get(partId) : undefined
    const anchor = v3(j.anchorA)
    if (!rec || !anchor) continue

    // The half-angle this joint allows, taken as the widest of whatever it
    // declares. A revolute carries `limits: [min, max]` about one axis; a
    // spherical carries a per-axis `{x, y, z}` cone. A `fixed` joint carries
    // neither and draws nothing, which is correct — it allows nothing.
    const spread =
      Array.isArray(j.limits) ? Math.max(...j.limits.map(Math.abs))
      : j.limits !== undefined
        ? Math.max(
            ...Object.values(j.limits)
              .filter((L): L is [number, number] => Array.isArray(L))
              .flat()
              .map(Math.abs),
            0,
          )
        : 0
    if (spread <= 0) continue

    const origin = new THREE.Vector3(rec.currPos[0], rec.currPos[1], rec.currPos[2])
    const rot = new THREE.Quaternion(rec.currRot[0], rec.currRot[1], rec.currRot[2], rec.currRot[3])
    const base = anchor.clone().applyQuaternion(rot).add(origin)
    // A fan around the limb's own hang direction (−y), opened to the limit —
    // so the cone reads as the room the joint has, from where it has it.
    const pts: THREE.Vector3[] = []
    for (let i = 0; i <= CONE_SEGMENTS; i++) {
      const t = (i / CONE_SEGMENTS) * Math.PI * 2
      const dir = new THREE.Vector3(
        Math.sin(spread) * Math.cos(t),
        -Math.cos(spread),
        Math.sin(spread) * Math.sin(t),
      )
      pts.push(base.clone(), dir.applyQuaternion(rot).multiplyScalar(CONE_LEN).add(base))
    }
    group.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), mat(PREVIEW.tertiary)))
    drew++
  }
  if (drew === 0) return null
  return {
    group,
    dispose() {
      group.removeFromParent()
    },
  }
}

/** Free the shared line materials. Called when the tool tears down. */
export function disposeOverlayMaterials(): void {
  for (const m of materials) m.dispose()
  materials.length = 0
}
