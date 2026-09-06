import { CameraJuice } from './camera'
import { CameraBrain, stockBook } from './shots'

/**
 * The stock shoulder camera behind the composition API's `CameraRig` slot:
 * fy's WoW-style orbit (zoom to first person, over-shoulder framing,
 * collision pull-in, ADS pull, wall-run roll) plus the FOV easing that fy's
 * app loop owned. Since ADR 0114 it is the `CameraBrain` running the four
 * stock shots (`stockBook`) — the same picture at 16:9, and a field-of-view
 * POLICY rather than a number everywhere else. A world replaces it by
 * default-exporting its own rig from world/camera.ts, or hands the brain its
 * own book.
 */
export class DefaultCameraRig extends CameraBrain {
  constructor() {
    super(stockBook())
  }
}

export { CameraJuice }
