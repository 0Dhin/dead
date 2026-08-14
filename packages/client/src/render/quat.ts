import type { Q4 } from '@schizo/engine'

/**
 * Render-side quaternion reads. `Math.atan2` is fine HERE — this is not the
 * determinism domain (the guard rightly refuses it in engine math.ts, where
 * the exact-ops relatives like `qRel` live). Shared by the derived-pose
 * systems (spin.ts steering, wheels.ts truing).
 */

/** Twist angle of `q` about the local X axis (a wheel's rolling spin). */
export const qTwistX = (q: Q4): number =>
  Math.atan2(2 * (q[3] * q[0] + q[1] * q[2]), 1 - 2 * (q[0] * q[0] + q[1] * q[1]))

/** Twist angle of `q` about the local Y axis (steering yaw). */
export const qTwistY = (q: Q4): number =>
  Math.atan2(2 * (q[3] * q[1] + q[0] * q[2]), 1 - 2 * (q[1] * q[1] + q[2] * q[2]))
