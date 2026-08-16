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
  /**
   * ELBOW SWIVEL (rad) — the pole vector, in the one form this euler chain can
   * hold. A two-bone solve has a whole CIRCLE of valid elbow positions about
   * the shoulder→wrist axis, and `roll = asin(x/d)` below picks one of them as
   * a by-product of the decomposition. That is fine for a hand reaching at
   * something and useless for a hand HOLDING something, where the elbow is
   * most of what the pose says: a high elbow on a rifle reads modern and
   * tactical, a low one reads hunting, and neither was previously askable for.
   *
   * The trick is that the twist is free: rotate the target back by `swivel`
   * about Y, solve as normal, and hand `swivel` out as the upper bone's own
   * y-euler. The chain lands on the SAME world point (Ry ∘ Ry⁻¹ cancels) with
   * the elbow swung around the axis by that much. Zero — the default — is bit
   * for bit the solve this shipped with.
   */
  swivel = 0,
): { pitch: number; bend: number; roll: number; twist: number } {
  if (swivel !== 0) {
    const c = Math.cos(swivel)
    const s = Math.sin(swivel)
    const nx = ex * c - ez * s
    ez = ex * s + ez * c
    ex = nx
  }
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
  return { pitch: pitchAim - bendSign * alpha, bend: bendSign * (Math.PI - interior), roll, twist: swivel }
}

/** Blend an IK result over the eased FK pose at weight w. `y` is the elbow
 *  swivel's half of the solve and is written only when a caller asks for one —
 *  every legacy call omits it, so the twist it never set stays untouched. */
export function blendAngle(
  angles: Record<string, Euler3>, name: string, w: number, x: number, z?: number, y?: number,
): void {
  const a = angles[name] ?? (angles[name] = { x: 0, y: 0, z: 0 })
  a.x = a.x * (1 - w) + x * w
  if (z !== undefined) a.z = a.z * (1 - w) + z * w
  if (y !== undefined) a.y = a.y * (1 - w) + y * w
}
