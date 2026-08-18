/**
 * Screen coordinates → which panel, and where on it.
 *
 * A raycast rather than an inverse of the placement maths. The panels are
 * angled — and, when bowed, bent — and the mapping from screen to panel is
 * exactly what the renderer already knows how to do. `uv` off the intersection
 * is the panel's own space, so a hit test runs against the same rectangles the
 * painter drew and cannot disagree with them however the angle is retuned.
 */

import * as THREE from 'three'
import type { Panel } from '../surface/panel'
import type { UiSurface } from '../surface/scene'

export interface PanelHit {
  readonly panel: Panel
  /** In the panel's own CSS-pixel space — the layout's coordinates. */
  readonly x: number
  readonly y: number
}

/** One raycaster, reused. Allocating one per pointer event would be a garbage
 *  churn on the busiest event the app has. */
const RAY = new THREE.Raycaster()
const NDC = new THREE.Vector2()

/**
 * Which panel is under these client coordinates, and where.
 *
 * Returns `null` for "the world should have this" — which is the overwhelmingly
 * common answer, because most pointer events are aiming, not clicking. Callers
 * treat a null as "not mine" and let the event through.
 */
export function panelAt(
  surface: UiSurface,
  clientX: number,
  clientY: number,
  rect: DOMRect,
  only?: Panel,
): PanelHit | null {
  // `only` asks ONE panel, and it exists because the nearest-hit rule is not
  // always the right answer. Two panels that overlap on screen also overlap in
  // depth here — a bowed surface reaches its own front plane at its corners, so
  // a small panel sitting in a big one's corner is a coin toss the raycast
  // resolves differently at different window sizes. Where one of the two is
  // deliberately on top (the menu button owns its corner, and is the way back
  // out of the menu that is under it), the caller says so rather than hoping.
  const meshes = only ? (only.visible ? [only.mesh] : []) : surface.meshes
  if (meshes.length === 0) return null
  NDC.set(((clientX - rect.left) / rect.width) * 2 - 1, -(((clientY - rect.top) / rect.height) * 2 - 1))
  RAY.setFromCamera(NDC, surface.camera)
  const hits = RAY.intersectObjects(meshes as unknown as THREE.Object3D[], false)
  for (const h of hits) {
    const panel = surface.panelOf(h.object)
    if (!panel || !h.uv) continue
    return {
      panel,
      x: h.uv.x * panel.cssW,
      y: (1 - h.uv.y) * panel.cssH,
    }
  }
  return null
}
