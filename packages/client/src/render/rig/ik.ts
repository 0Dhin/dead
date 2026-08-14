import type { Euler3 } from './tuning'

/**
 * Closed-form two-bone IK in parent space. Roll is innermost in the YXZ
 * euler, so pitch solves independently. Shared by legs (bendSign -1, knees
 * bend back) and arms (bendSign +1, elbows bend forward) — a robustness fix
 * here reaches both.
 */
export function solveTwoBone(
  ex: number, ey: number, ez: number,
  L1: number, L2: number,
  bendSign: 1 | -1,
  rollMin: number, rollMax: number,
  minD: number,
  /**
   * Body scale of the limb being solved (ADR 0007) — 1 for the canonical
   * adult. The knee-lock guard below is a LENGTH, and it is the tightest
   * budget in the rig: the authored leg reaches its own foot target with about
   * half a millimetre to spare, so a body whose limbs grew while the guard did
   * not runs out of reach outright. Measured: a 1.8× character's foot could
   * not touch the floor and the whole body read as floating.
   */
  scale = 1,
): { pitch: number; bend: number; roll: number } {
  let d = Math.sqrt(ex * ex + ey * ey + ez * ez)
  // Never fully straighten: a locked knee/elbow is both ugly and a singularity
  // for the solve. Subtracted rather than taken as a ratio so that `scale = 1`
  // is bit-identical to the number this shipped with.
  const maxD = L1 + L2 - 0.012 * scale
  if (d > maxD) {
    const f = maxD / d
    ex *= f; ey *= f; ez *= f
    d = maxD
  }
  d = Math.max(d, minD)
  const roll = Math.min(rollMax, Math.max(rollMin, Math.asin(Math.max(-0.95, Math.min(0.95, ex / d)))))
  const pitchAim = Math.atan2(-ez, -ey)
  const alpha = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d))))
  const interior = Math.acos(Math.max(-1, Math.min(1, (L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2))))
  return { pitch: pitchAim - bendSign * alpha, bend: bendSign * (Math.PI - interior), roll }
}

/** Blend an IK result over the eased FK pose at weight w. */
export function blendAngle(angles: Record<string, Euler3>, name: string, w: number, x: number, z?: number): void {
  const a = angles[name] ?? (angles[name] = { x: 0, y: 0, z: 0 })
  a.x = a.x * (1 - w) + x * w
  if (z !== undefined) a.z = a.z * (1 - w) + z * w
}
