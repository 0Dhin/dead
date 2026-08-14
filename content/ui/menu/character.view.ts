/**
 * The character view on HOME.
 *
 * The menu does not render a second copy of the pawn. It moves the REAL camera
 * to frame the real one — which means the body you inspect is the body you
 * play, wearing what it is actually wearing, lit by the light actually falling
 * on it, at whatever size `morph` made it (ADR 0007). A separate portrait
 * scene would be a second definition of the character, free to disagree with
 * the first, and it would need its own copy of the rig, the avatar, the gear
 * and the lighting to do it.
 *
 * It wraps the stock rig rather than replacing it, so everything about how the
 * camera behaves in play is untouched — this only takes over while HOME is
 * open, and eases back out.
 *
 * **It assumes a pawn that is STANDING**, and that is a real limit rather than
 * an oversight waiting to be found. The framing aims at `frame.focus`, which is
 * the pawn's eye; a dead pawn is a ragdoll lying on the floor, so its eye is at
 * ankle height and the portrait points at the ground beside it. It looks like
 * the character view is broken and it is not — it is doing exactly what it was
 * told with a body that is no longer upright. Whatever a death screen turns out
 * to be, it owns this case.
 */

import * as THREE from 'three'
import { DefaultCameraRig, type CameraFrame, type CameraRig } from '@schizo/client'

/** Metres back from the pawn, and up, for the portrait. Framed for a
 *  head-to-knee read at the canonical body size; `setBodyScale` moves it, or a
 *  1.8× body is framed at the chest. */
const PORTRAIT_DIST = 3.1
const PORTRAIT_LIFT = 0.25
/** Degrees off the pawn's facing — a three-quarter view reads as a portrait
 *  where dead-on reads as a mugshot, and it shows the silhouette that the
 *  whole game is staged against. */
const PORTRAIT_YAW = 32
/** Metres the aim point sits to the pawn's screen-right, which pushes the pawn
 *  screen-LEFT into the character well. Tuned by looking at 3.1 m. */
const PORTRAIT_SHIFT = 0.95
/** Seconds to ease in and out. Slow enough to read as a move, fast enough not
 *  to be waiting for it. */
const EASE = 0.28

export class MenuCameraRig implements CameraRig {
  private readonly inner = new DefaultCameraRig()
  private blend = 0
  private scale = 1
  /** Set by the menu shell: 1 while HOME is showing, 0 otherwise. */
  target = 0

  update(camera: THREE.PerspectiveCamera, frame: CameraFrame): { firstPerson: boolean } {
    // The stock rig runs FIRST and unconditionally, even at full blend. It
    // owns FOV, collision easing and its own internal state, and a rig that is
    // only ticked half the time comes back from the menu with stale easing —
    // the camera snaps on the frame the menu closes.
    const r = this.inner.update(camera, frame)
    const k = 1 - Math.exp(-(1 / EASE) * Math.max(0, frame.dt))
    this.blend += (this.target - this.blend) * k
    if (this.blend < 0.002) return r

    const yaw = frame.yaw + THREE.MathUtils.degToRad(PORTRAIT_YAW)
    const dist = PORTRAIT_DIST * this.scale
    const want = new THREE.Vector3(
      frame.focus[0] + Math.sin(yaw) * dist,
      frame.focus[1] + PORTRAIT_LIFT * this.scale,
      frame.focus[2] + Math.cos(yaw) * dist,
    )
    camera.position.lerp(want, this.blend)
    // Aim to the RIGHT of the pawn, so the pawn lands on the LEFT of the frame.
    //
    // The HOME tab leaves its left 44% unpainted — the character well — and the
    // world shows through it. Aiming straight at the pawn puts it in the middle
    // of the screen, which is the middle of the DATA column: the body ends up
    // behind the readouts with an empty hole beside it. The offset is lateral in
    // the camera's own frame rather than in world space, so it holds at every
    // portrait yaw.
    const look = new THREE.Vector3(frame.focus[0], frame.focus[1], frame.focus[2])
    const right = new THREE.Vector3().subVectors(look, camera.position).cross(camera.up).normalize()
    look.addScaledVector(right, PORTRAIT_SHIFT * this.scale * this.blend)
    const m = new THREE.Matrix4().lookAt(camera.position, look, camera.up)
    camera.quaternion.slerp(new THREE.Quaternion().setFromRotationMatrix(m), this.blend)
    // Never first person while the portrait is up, or the body being inspected
    // is the one thing hidden.
    return { firstPerson: this.blend < 0.5 ? r.firstPerson : false }
  }

  zoom(dir: number): void {
    // Only in play. The wheel belongs to the menu while it is open.
    if (this.target === 0) this.inner.zoom?.(dir)
  }

  setBodyScale(scale: number): void {
    this.scale = scale
    this.inner.setBodyScale?.(scale)
  }

  debug(): Record<string, unknown> {
    return { ...(this.inner.debug?.() ?? {}), portrait: this.blend.toFixed(2) }
  }
}
