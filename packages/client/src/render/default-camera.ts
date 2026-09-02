import type * as THREE from 'three'
import type { CameraFrame, CameraRig } from '../api'
import { CameraJuice, OrbitCamera } from './camera'

/** Base and aim-down-sights FOV for the stock rig. The juice punch adds on
 *  top of base; ADS overrides both (tight and calm). */
const FOV_BASE = 75
const FOV_ADS = 58
const FOV_EASE = 8 // 1/s — fast-in for the launch punch; juice decays slow-out

/**
 * The stock shoulder camera behind the composition API's `CameraRig` slot:
 * fy's WoW-style orbit (zoom to first person, over-shoulder framing,
 * collision pull-in, ADS pull, wall-run roll) plus the FOV easing that fy's
 * app loop owned. A world replaces it by default-exporting its own rig from
 * world/camera.ts.
 */
export class DefaultCameraRig implements CameraRig {
  private orbit = new OrbitCamera()

  /** Follow a character of another size (ADR 0007) — the orbit's zoom step and
   *  range are lengths, so they ride the body. */
  setBodyScale(scale: number): void {
    this.orbit.bodyScale = scale
  }

  update(camera: THREE.PerspectiveCamera, f: CameraFrame): { firstPerson: boolean } {
    this.orbit.aiming = f.aiming
    this.orbit.roll = f.roll
    this.orbit.shoulder = f.shoulder
    // FOV first: the orbit's shoulder framing reads live camera.fov, so the
    // ease must land before the position solve (fy's frame order).
    const wantFov = f.aiming ? FOV_ADS : FOV_BASE + f.fovAdd
    if (Math.abs(camera.fov - wantFov) > 0.01) {
      camera.fov += (wantFov - camera.fov) * Math.min(1, f.dt * FOV_EASE)
      camera.updateProjectionMatrix()
    }
    const firstPerson = this.orbit.update(camera, f.focus, f.yaw, f.pitch, f.dt, f.collide, f.minDist)
    return { firstPerson }
  }

  zoom(dir: number): void {
    this.orbit.zoom(dir)
  }

  zoomTo(dist: number): void {
    this.orbit.setDistance(dist)
  }

  debug(): Record<string, unknown> {
    return { ...this.orbit.debug() }
  }
}

export { CameraJuice }
