import * as THREE from 'three'
import type { V3 } from '@schizo/engine'
import { PREVIEW } from '../shared/palette'
import { boundsOfEntity, type WorldStage } from './stage'

/**
 * PICKING AND SHOWING WHAT IS PICKED.
 *
 * The pick is `SimWorld.raycast` — the sim's own ray against the sim's own
 * colliders, not a three.js raycast against the drawn meshes. Two reasons, and
 * the second is the one that matters:
 *
 *  · the drawn shape and the collider are different objects on anything with a
 *    rig or a model skin, so a three-side pick would report the mesh while
 *    every readout beside it reported the body;
 *  · the prims draw INSTANCED. `PrimPools` puts a def's parts into one
 *    `InstancedMesh`, so a three-side hit gives you "the crate pool, instance
 *    17" rather than an entity, and turning that back into an id means
 *    maintaining a second index of something the sim already knows.
 *
 * ── THE OUTLINE IS A BOX, and that is not laziness ──
 *
 * At map scale a selected warehouse is forty metres away and mostly behind
 * something. A per-mesh outline (a shell pass, or edges geometry) would draw
 * the silhouette of whatever face happens to be nearest and disappear behind
 * the shell in front of it. A depth-ignoring wire box says WHERE and HOW BIG
 * from any angle, through anything, which is the question an editor asks.
 *
 * Ink only, like everything else in the frame: full `--ink` for the selection,
 * a step back for the drag ghost so the two read as "here" and "going there".
 */

/** m — how far a pick ray reaches. The plaza's far corner from a plan view is
 *  ~180 m, and the camera pulls back further than that. */
const PICK_RANGE = 600

/** Metres of slack around a selection box, so the wire does not z-fight the
 *  faces it encloses. */
const OUTLINE_PAD = 0.06

export interface Selection {
  /** Add both markers to the scene. */
  readonly group: THREE.Group
  /** Draw the outline around this placement, or clear it with −1. */
  show(stage: WorldStage, index: number): void
  /** Draw the drag ghost at a candidate position, or clear it with null. The
   *  size is the selection's own, so what you are dragging looks like what you
   *  picked up rather than like a generic cursor. */
  ghost(at: THREE.Vector3 | null, yaw: number): void
  dispose(): void
}

/** A wire box, unit-sized, positioned and scaled per use. Ink tier decides
 *  which of the two it is. */
function wireBox(color: number): THREE.LineSegments {
  const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1))
  const mat = new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true })
  const mesh = new THREE.LineSegments(geo, mat)
  mesh.visible = false
  // Over everything, for the reason in the header: on a map, most of what you
  // select has a wall in front of it from some angle.
  mesh.renderOrder = 998
  return mesh
}

export function selection(): Selection {
  const group = new THREE.Group()
  const outline = wireBox(PREVIEW.primary)
  // A step back in rank: the ghost is where the thing is GOING, and the
  // selection is where it still is. Same idiom the gizmo uses for hover.
  const drag = wireBox(PREVIEW.secondary)
  group.add(outline, drag)

  let size = new THREE.Vector3(1, 1, 1)
  let centreOffset = new THREE.Vector3()

  return {
    group,
    show(stage, index) {
      if (index < 0) {
        outline.visible = false
        drag.visible = false
        return
      }
      const box = boundsOfEntity(stage.world, stage.ids[index])
      if (box.isEmpty()) {
        outline.visible = false
        return
      }
      box.getSize(size)
      size.addScalar(OUTLINE_PAD * 2)
      const centre = new THREE.Vector3()
      box.getCenter(centre)
      // Kept so the ghost can be drawn about the same offset: a def's origin
      // sits wherever its author put it, and the bounding box's centre is
      // rarely that point — the platform's origin is on the ground and its box
      // is centred 1.5 m up. Without this the ghost jumps by that offset the
      // moment a drag starts.
      const p = stage.layout[index]!.pos
      centreOffset.set(centre.x - p[0], centre.y - p[1], centre.z - p[2])
      outline.position.copy(centre)
      outline.scale.copy(size)
      outline.rotation.y = stage.layout[index]!.yaw ?? 0
      outline.visible = true
      drag.visible = false
    },
    ghost(at, yaw) {
      if (!at) {
        drag.visible = false
        return
      }
      drag.position.copy(at).add(centreOffset)
      drag.scale.copy(size)
      drag.rotation.y = yaw
      drag.visible = true
    },
    dispose() {
      for (const m of [outline, drag]) {
        m.geometry.dispose()
        ;(m.material as THREE.Material).dispose()
        m.removeFromParent()
      }
      group.removeFromParent()
    },
  }
}

/**
 * What the pointer is over, as a placement index — or −1.
 *
 * Population bodies and the fixtures' floor slab resolve to −1 through
 * `stage.indexOf`, deliberately: a mode's bodies are not the map's to move
 * (ADR 0042), and clicking one should deselect rather than quietly select
 * something the editor cannot write.
 */
export function pick(
  stage: WorldStage,
  camera: THREE.Camera,
  ndc: THREE.Vector2,
  caster: THREE.Raycaster,
): number {
  caster.setFromCamera(ndc, camera)
  const o = caster.ray.origin
  const d = caster.ray.direction
  const hit = stage.world.raycast(
    [o.x, o.y, o.z] as V3,
    [d.x, d.y, d.z] as V3,
    PICK_RANGE,
    undefined,
    undefined,
    // Sensors are excluded: the exit signs carry them, and a trigger volume
    // hanging in a doorway is not what a click at that doorway means.
    { excludeSensors: true },
  )
  return hit ? stage.indexOf(hit.ref.entityId) : -1
}
