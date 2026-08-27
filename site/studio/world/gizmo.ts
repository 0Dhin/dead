import * as THREE from 'three'
import { PREVIEW } from '../shared/palette'

/**
 * THE HANDLE — translate and yaw, in ink rather than in colour.
 *
 * `three/addons/controls/TransformControls.js` is in the tree and does all of
 * this already, and it is deliberately not used. It ships red / green / blue
 * axes with a yellow highlight, and the studio's dialect
 * ([ADR 0055](../../../docs/decisions/0055-the-studio-wears-the-games-ink.md))
 * reserves chroma for exactly one meaning: **something is wrong**. A gizmo
 * wearing three saturated hues puts a second colour language on the screen,
 * and it puts it on the thing your eye is already locked to — so `--threat`
 * would stop being the only coloured mark in frame, which is the entire
 * mechanism by which it works.
 *
 * So the axes are ranked the way every other selected thing in this studio is
 * ranked: by INK TIER and WEIGHT, the game's own `STATE` table. Idle handles
 * sit at `--ink-faint`, the one under the pointer comes to full `--ink`, and
 * the letter cap says which axis it is — because with colour gone, direction
 * alone cannot tell X from Z in a top-down view, and that is the one job the
 * RGB convention was actually doing.
 *
 * Nothing here types a colour: `palette.ts` imports the game's tokens
 * directly, which is why the 3D lane needs no pinning test at all.
 */

/**
 * Metres of handle per metre of camera distance — a screen-constant size, so
 * the gizmo is the same thing to grab whether you are down among the crates or
 * looking at the whole plaza.
 *
 * 0.25 puts the arms at about a sixth of the viewport's height at the default
 * 75° field, which is the size every manipulator in the industry settles on.
 * The first cut was 0.11 and it measured out at ~55 px of arm — small enough
 * that aiming at it was the hard part of moving something.
 */
const SCREEN_SCALE = 0.25

/** The field `SCREEN_SCALE` is calibrated against — `makeView`'s own. See
 *  `frame`, which corrects for any other. */
const REFERENCE_FOV = 75

/** Fractions of the handle length. The shaft stops where the head begins. */
const SHAFT = 0.78
const SHAFT_R = 0.018
const HEAD_R = 0.06
const HEAD_H = 0.22

/**
 * How much fatter the INVISIBLE pick geometry is than the drawn shaft.
 *
 * A handle you can see and a handle you can hit are different sizes, and the
 * gap is not small: the drawn shaft is 2.3 % of the gizmo's length, which on a
 * 120-pixel gizmo is about three pixels. Three pixels is not a target — the
 * first cut of this was measured by trying to drag it and missing.
 *
 * So each axis carries a second cylinder at eight times the radius with an
 * `opacity: 0` material, and THAT is what the raycaster hits. It must stay
 * `visible: true`, because `Raycaster` skips invisible objects outright — a
 * transparent material is the only way to have a thing that is hittable and
 * not drawn.
 */
const PICK_FAT = 8

/** Where the yaw ring sits, as a fraction of handle length. Outside the arrow
 *  heads so the two never compete for the same pixel. */
const RING_R = 1.18
const RING_TUBE = 0.022

/** Pixels of pointer travel below which a press is a CLICK, not a drag. A
 *  gizmo that started editing on a 1 px tremor would make selecting a thing
 *  and nudging it the same gesture. */
const DEAD_PX = 3

/** How large the label sits, as a fraction of handle length. */
const LABEL_SIZE = 0.3

export type Axis = 'x' | 'y' | 'z' | 'yaw'

export interface GizmoChange {
  pos: [number, number, number]
  yaw: number
}

export interface Gizmo {
  readonly group: THREE.Group
  /** Show it at a place, or hide it with `null`. */
  attach(at: THREE.Vector3 | null, yaw: number): void
  /** Keep it screen-constant and repaint the hover tier. Every frame. */
  frame(camera: THREE.Camera): void
  /** Which handle the pointer is over, or null. Sets the hover tier. */
  hover(ray: THREE.Raycaster): Axis | null
  /** Begin a drag on the hovered handle, from a pointer position. False if
   *  nothing is under it. The position is the dead zone's origin — the gizmo
   *  owns that rather than the canvas, so a press-and-release stays a click. */
  begin(ray: THREE.Raycaster, px: number, py: number): boolean
  /** Continue a drag. Null until the pointer has passed the dead zone. */
  drag(ray: THREE.Raycaster, px: number, py: number): GizmoChange | null
  end(): void
  readonly dragging: boolean
  /** Round translations to this, and yaw to `yawStep`. 0 disables. */
  snap: number
  yawStep: number
  dispose(): void
}

/** One glyph, painted into a texture in the studio's own mono face and ink.
 *  Read from the live custom properties so this is not a second definition of
 *  either — `theme.css` stays the one place type and colour are stated. */
function labelSprite(ch: string): THREE.Sprite {
  const css = getComputedStyle(document.documentElement)
  const font = css.getPropertyValue('--font-mono').trim() || 'monospace'
  const size = 96
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const g = canvas.getContext('2d')!
  g.font = `700 ${size * 0.7}px ${font}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = `#${PREVIEW.primary.toString(16).padStart(6, '0')}`
  g.fillText(ch, size / 2, size / 2)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false }),
  )
  return sprite
}

/** The closest point on the infinite line `o + t·d` to a pointer ray. Returns
 *  `t`. The standard two-line closest approach; `null` when the ray is
 *  parallel to the axis, which is exactly the view in which dragging that axis
 *  is meaningless anyway. */
function axisT(o: THREE.Vector3, d: THREE.Vector3, ray: THREE.Ray): number | null {
  const w0 = new THREE.Vector3().subVectors(o, ray.origin)
  const a = d.dot(d)
  const b = d.dot(ray.direction)
  const c = ray.direction.dot(ray.direction)
  const den = a * c - b * b
  if (Math.abs(den) < 1e-8) return null
  return (b * ray.direction.dot(w0) - c * d.dot(w0)) / -den
}

export function gizmo(): Gizmo {
  const group = new THREE.Group()
  group.visible = false
  // Drawn OVER the world. A handle behind a wall is a handle you cannot use,
  // and on a map most of what you select has a wall in front of it from some
  // angle. Depth-testing the gizmo would make the tool angle-dependent.
  group.renderOrder = 999

  const dim = () =>
    new THREE.MeshBasicMaterial({ color: PREVIEW.tertiary, depthTest: false, depthWrite: false })
  const materials: Record<Axis, THREE.MeshBasicMaterial> = {
    x: dim(),
    y: dim(),
    z: dim(),
    yaw: dim(),
  }

  const parts = new Map<THREE.Object3D, Axis>()
  const dirs: Record<'x' | 'y' | 'z', THREE.Vector3> = {
    x: new THREE.Vector3(1, 0, 0),
    y: new THREE.Vector3(0, 1, 0),
    z: new THREE.Vector3(0, 0, 1),
  }

  /** Hittable, never drawn. See `PICK_FAT`. */
  const invisible = (): THREE.MeshBasicMaterial =>
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthTest: false, depthWrite: false })

  for (const axis of ['x', 'y', 'z'] as const) {
    const arm = new THREE.Group()
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(SHAFT_R, SHAFT_R, SHAFT, 8),
      materials[axis],
    )
    shaft.position.y = SHAFT / 2
    const head = new THREE.Mesh(new THREE.ConeGeometry(HEAD_R, HEAD_H, 12), materials[axis])
    head.position.y = SHAFT + HEAD_H / 2
    const cap = labelSprite(axis.toUpperCase())
    cap.position.y = SHAFT + HEAD_H + LABEL_SIZE * 0.7
    cap.scale.setScalar(LABEL_SIZE)
    // The whole arm's worth of grab, head included, in one cylinder.
    const grab = new THREE.Mesh(
      new THREE.CylinderGeometry(SHAFT_R * PICK_FAT, SHAFT_R * PICK_FAT, SHAFT + HEAD_H, 6),
      invisible(),
    )
    grab.position.y = (SHAFT + HEAD_H) / 2
    arm.add(shaft, head, cap, grab)
    // Cylinders and cones are built along +Y; turn each arm onto its axis.
    if (axis === 'x') arm.rotation.z = -Math.PI / 2
    if (axis === 'z') arm.rotation.x = Math.PI / 2
    // Only the fat one is registered: the drawn shaft is inside it, so hit
    // testing both would return two hits for one gesture and sort them by
    // distance for no reason.
    parts.set(grab, axis)
    group.add(arm)
  }

  const ring = new THREE.Mesh(new THREE.TorusGeometry(RING_R, RING_TUBE, 8, 48), materials.yaw)
  ring.rotation.x = Math.PI / 2
  group.add(ring)
  const ringGrab = new THREE.Mesh(
    new THREE.TorusGeometry(RING_R, RING_TUBE * PICK_FAT, 6, 32),
    invisible(),
  )
  ringGrab.rotation.x = Math.PI / 2
  parts.set(ringGrab, 'yaw')
  group.add(ringGrab)

  let hovered: Axis | null = null
  let held: Axis | null = null
  let startYaw = 0
  let startPos = new THREE.Vector3()
  let grabT = 0
  let grabAngle = 0
  let downX = 0
  let downY = 0
  let live = false
  let snap = 0.25
  let yawStep = Math.PI / 12

  /** What the ray is over, repainting the tier when it changes. A free
   *  function so `begin` can call it too — see the note there. */
  const hover = (ray: THREE.Raycaster): Axis | null => {
    if (held !== null) return held
    const hits = ray.intersectObjects([...parts.keys()], false)
    const next = hits.length > 0 ? (parts.get(hits[0]!.object) ?? null) : null
    if (next !== hovered) {
      hovered = next
      paint()
    }
    return hovered
  }

  const paint = (): void => {
    const lit = held ?? hovered
    for (const axis of ['x', 'y', 'z', 'yaw'] as const) {
      materials[axis].color.setHex(axis === lit ? PREVIEW.primary : PREVIEW.tertiary)
    }
  }

  /** Where the pointer ray meets the gizmo's own horizontal plane — the yaw
   *  ring's plane, which is the only one an angle can be read off. */
  const onPlane = (ray: THREE.Ray): THREE.Vector3 | null => {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -group.position.y)
    const hit = new THREE.Vector3()
    return ray.intersectPlane(plane, hit) ? hit : null
  }

  const round = (v: number, to: number): number => (to > 0 ? Math.round(v / to) * to : v)

  return {
    group,
    get snap() {
      return snap
    },
    set snap(v: number) {
      snap = v
    },
    get yawStep() {
      return yawStep
    },
    set yawStep(v: number) {
      yawStep = v
    },
    get dragging() {
      return held !== null && live
    },
    attach(at, yaw) {
      if (!at) {
        group.visible = false
        return
      }
      group.visible = true
      group.position.copy(at)
      group.rotation.y = yaw
    },
    frame(camera) {
      if (!group.visible) return
      const d = camera.position.distanceTo(group.position)
      // Distance ALONE is not screen-constant, and the plan view is what
      // proves it: the same world size fills more of the screen through a
      // narrower lens, so toggling from 75° to 24° made the gizmo 3.6× bigger
      // and it filled the map. Scaling by the half-angle's tangent is what
      // makes "a sixth of the viewport" mean a sixth of the viewport at any
      // field of view.
      const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : REFERENCE_FOV
      const k = Math.tan((fov * Math.PI) / 360) / Math.tan((REFERENCE_FOV * Math.PI) / 360)
      group.scale.setScalar(Math.max(0.25, d * SCREEN_SCALE * k))
    },
    hover,
    begin(ray, px, py) {
      // Hit-test HERE rather than trusting a prior `hover`. A press is not
      // required to be preceded by a move — a synthesized click, a touch, or
      // simply a pointer that entered the canvas already over the handle all
      // arrive with `hovered` still null, and the first cut of this silently
      // refused every one of them. Found by scripting a drag that worked
      // intermittently, which is the worst way for it to fail.
      if (hovered === null) hover(ray)
      if (hovered === null) return false
      held = hovered
      live = false
      downX = px
      downY = py
      startYaw = group.rotation.y
      startPos = group.position.clone()
      if (held === 'yaw') {
        const p = onPlane(ray.ray)
        grabAngle = p ? Math.atan2(p.x - startPos.x, p.z - startPos.z) : 0
      } else {
        grabT = axisT(startPos, dirs[held], ray.ray) ?? 0
      }
      paint()
      return true
    },
    drag(ray, px, py) {
      if (held === null) return null
      // The dead zone, latched: once a drag is live it stays live, so a
      // gesture that comes back near its start does not stop editing halfway.
      if (!live) {
        if (Math.abs(px - downX) < DEAD_PX && Math.abs(py - downY) < DEAD_PX) return null
        live = true
      }
      if (held === 'yaw') {
        const p = onPlane(ray.ray)
        if (!p) return null
        const now = Math.atan2(p.x - startPos.x, p.z - startPos.z)
        return {
          pos: [startPos.x, startPos.y, startPos.z],
          yaw: round(startYaw + (now - grabAngle), yawStep),
        }
      }
      const t = axisT(startPos, dirs[held], ray.ray)
      if (t === null) return null
      const delta = t - grabT
      const at = startPos.clone().addScaledVector(dirs[held], delta)
      // Snap the DRAGGED axis only. Rounding all three would drag a placement
      // authored at 5.7 onto the grid the moment you touched a different axis,
      // silently editing a number you never aimed at — the exit signs are all
      // on off-grid heights for a reason.
      const out: [number, number, number] = [startPos.x, startPos.y, startPos.z]
      const i = held === 'x' ? 0 : held === 'y' ? 1 : 2
      out[i] = round(at.getComponent(i), snap)
      return { pos: out, yaw: startYaw }
    },
    end() {
      held = null
      live = false
      paint()
    },
    dispose() {
      group.removeFromParent()
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose()
          // The pick proxies own their own materials; the drawn parts share
          // the four in `materials`, disposed once below.
          const m = o.material as THREE.Material
          if (!Object.values(materials).includes(m as THREE.MeshBasicMaterial)) m.dispose()
        }
      })
      for (const m of Object.values(materials)) m.dispose()
      group.traverse((o) => {
        if (o instanceof THREE.Sprite) {
          o.material.map?.dispose()
          o.material.dispose()
        }
      })
    },
  }
}
