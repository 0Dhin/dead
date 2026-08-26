import * as THREE from 'three'
import type { RestBone } from '../../../content/clips/sample'
import { PREVIEW } from '../shared/palette'

/**
 * THE SOURCE SKELETON, drawn from the bake's rest table.
 *
 * This is the RAW lane: the clip on its own bones, in its own frames, with
 * nothing interpreted. It is deliberately the first thing built and the first
 * thing to look at, because every other lane is a claim about this one. A
 * retarget that looks wrong is either a bad mapping or a bad clip, and without
 * the reference beside it there is no way to tell which.
 *
 * It needs no retarget, no rig and no sim — which is why it can exist before
 * any of them. A bone is an Object3D at its rest offset; a clip sets each
 * bone's local quaternion; three composes the chain. That is the entire model,
 * and it is the same one the source DCC used.
 *
 * WHAT IS DRAWN. A bone in this format is a POINT with an offset from its
 * parent, not a volume — the length you see between two joints is the CHILD's
 * rest offset. So each bone draws one segment per child, parented to itself.
 * A leaf (a hand, a toe, an eye) has no child and therefore no length of its
 * own; it gets a small marker so it is visible without inventing a limb.
 */

const BONE_COLOR = PREVIEW.secondary
const SPINE_COLOR = PREVIEW.primary
const LEAF_COLOR = PREVIEW.tertiary
/** Bones that read as the body's centre line, coloured apart so orientation is
 *  legible at a glance — the difference between a clip facing you and one
 *  facing away is otherwise a guess. */
const SPINE = /^(hips|spine|chest|neck|head)$/

export interface Skeleton {
  root: THREE.Object3D
  /** Bone name → its joint node. Poses write `quaternion` here. */
  joints: Map<string, THREE.Object3D>
  /** The rest rotation each joint starts at, so an unanimated bone can be put
   *  back rather than left wherever the last clip left it. */
  restRot: Map<string, THREE.Quaternion>
}

export function buildSkeleton(rest: Readonly<Record<string, RestBone>>): Skeleton {
  const joints = new Map<string, THREE.Object3D>()
  const restRot = new Map<string, THREE.Quaternion>()
  const root = new THREE.Object3D()

  // Pass 1: a node per bone, at its rest offset in the parent's frame.
  for (const [name, b] of Object.entries(rest)) {
    const o = new THREE.Object3D()
    o.name = name
    o.position.set(b.pos[0], b.pos[1], b.pos[2])
    const q = new THREE.Quaternion(b.rot[0], b.rot[1], b.rot[2], b.rot[3])
    o.quaternion.copy(q)
    restRot.set(name, q.clone())
    joints.set(name, o)
  }

  // Pass 2: hook the chain up. The table is verified acyclic and single-rooted
  // by site/test/clip.test.ts, so this cannot loop or orphan.
  for (const [name, b] of Object.entries(rest)) {
    const o = joints.get(name)!
    if (b.parent === null) root.add(o)
    else joints.get(b.parent)!.add(o)
  }

  // Pass 3: geometry. Each bone draws a segment TO each child, because that is
  // where its length actually lives (see the header).
  //
  // Nothing is collected for disposal: the viewer builds one skeleton at boot
  // and never rebuilds it, so a `dispose` would be a method with no caller and
  // an array that exists only to feed it.
  const childrenOf = new Map<string, string[]>()
  for (const [name, b] of Object.entries(rest)) {
    if (b.parent === null) continue
    const list = childrenOf.get(b.parent) ?? []
    list.push(name)
    childrenOf.set(b.parent, list)
  }

  for (const [name] of Object.entries(rest)) {
    const parent = joints.get(name)!
    const kids = childrenOf.get(name) ?? []
    const mat = new THREE.MeshStandardMaterial({
      color: SPINE.test(name) ? SPINE_COLOR : kids.length === 0 ? LEAF_COLOR : BONE_COLOR,
      roughness: 0.7,
      metalness: 0,
    })

    if (kids.length === 0) {
      // A leaf has no length of its own — a marker, not an invented limb.
      const g = new THREE.BoxGeometry(0.022, 0.022, 0.022)
      const marker = new THREE.Mesh(g, mat)
      marker.castShadow = true
      parent.add(marker)
      continue
    }

    for (const kid of kids) {
      const off = rest[kid]!.pos
      const len = Math.hypot(off[0], off[1], off[2])
      if (len < 1e-5) continue // coincident joints have nothing to draw
      const thick = Math.min(0.05, Math.max(0.014, len * 0.16))
      const g = new THREE.BoxGeometry(thick, len, thick)
      // Box geometry runs along +Y; move its origin to the base so it spans
      // joint→joint rather than straddling the midpoint.
      g.translate(0, len / 2, 0)
      const seg = new THREE.Mesh(g, mat)
      seg.castShadow = true
      // …then aim +Y down the child's offset. The offset is in THIS bone's
      // frame, which is exactly the frame the segment is parented into.
      seg.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(off[0], off[1], off[2]).normalize(),
      )
      parent.add(seg)
    }
  }

  return { root, joints, restRot }
}
