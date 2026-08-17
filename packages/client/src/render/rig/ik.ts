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
   * So: solve normally, then rotate the elbow it produced about the actual
   * shoulder→wrist axis by this much and read the eulers back off the result
   * (`swing`, below). The hand does not move — every point on that circle is a
   * valid solution — and zero, the default, never enters that path at all, so
   * the unswiveled solve is bit for bit the one this shipped with.
   */
  swivel = 0,
): { pitch: number; bend: number; roll: number; twist: number } {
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
  const pitch = pitchAim - bendSign * alpha
  const bend = bendSign * (Math.PI - interior)
  if (swivel === 0) return { pitch, bend, roll, twist: 0 }
  return swing(ex, ey, ez, L1, L2, pitch, roll, bend, swivel)
}

/**
 * Rotate a solved chain's ELBOW about its own shoulder→wrist axis, and re-read
 * the eulers off the result. The hand does not move: every point on that circle
 * is a valid solution, which is the whole reason the swivel is free.
 *
 * The reference is the chain that was JUST solved, so `swivel = 0` never
 * reaches here and the unswiveled path stays bit-identical — and any swivel is
 * continuous from it rather than snapping to some canonical pole.
 *
 * The first version of this rotated the TARGET about bone-space Y and handed
 * the angle back as the twist. That is not a pole, and it only looked like one:
 * it works when the limb happens to lie near the Y axis (an arm hanging at a
 * shouldered rifle) and does almost nothing when the limb points away from it
 * (an arm extended at a pistol), where it swung the whole chain sideways
 * instead — 21 cm of weapon drift and an elbow that would not move. Caught by
 * sweeping it in the studio on the pistol and watching nothing happen.
 */
function swing(
  tx: number, ty: number, tz: number,
  L1: number, L2: number,
  pitch: number, roll: number, bend: number, swivel: number,
): { pitch: number; bend: number; roll: number; twist: number } {
  // The reference elbow, FK'd off the base solve (its twist is zero, so the
  // upper arm is Rx(pitch)·Rz(roll) and its own −Y points at the elbow).
  const sr = Math.sin(roll)
  const cr = Math.cos(roll)
  const sp = Math.sin(pitch)
  const cp = Math.cos(pitch)
  // Rx(pitch)·Rz(roll)·(0,−L1,0)
  let ex = L1 * sr
  let ey = -L1 * cr * cp
  let ez = -L1 * cr * sp
  // Rodrigues about the unit shoulder→wrist axis.
  const d = Math.sqrt(tx * tx + ty * ty + tz * tz)
  if (d < 1e-6) return { pitch, bend, roll, twist: 0 }
  const ux = tx / d
  const uy = ty / d
  const uz = tz / d
  const c = Math.cos(swivel)
  const s = Math.sin(swivel)
  const dot = ux * ex + uy * ey + uz * ez
  const rx = ex * c + (uy * ez - uz * ey) * s + ux * dot * (1 - c)
  const ry = ey * c + (uz * ex - ux * ez) * s + uy * dot * (1 - c)
  const rz = ez * c + (ux * ey - uy * ex) * s + uz * dot * (1 - c)
  // Segment directions: upper arm to the elbow, forearm on to the wrist.
  const e1x = rx / L1
  const e1y = ry / L1
  const e1z = rz / L1
  const f1x = (tx - rx) / L2
  const f1y = (ty - ry) / L2
  const f1z = (tz - rz) / L2
  // The upper arm's local basis. Its −Y is the segment; the bend plane fixes
  // the rest: f = cos(b)·e − sin(b)·z_local, so z_local falls out of the two.
  const cb = e1x * f1x + e1y * f1y + e1z * f1z
  const b2 = Math.acos(Math.max(-1, Math.min(1, cb)))
  const sb = Math.sin(b2)
  if (sb < 1e-4) return { pitch, bend, roll, twist: 0 } // straight: no bend plane to read
  const zx = (cb * e1x - f1x) / sb
  const zy = (cb * e1y - f1y) / sb
  const zz = (cb * e1z - f1z) / sb
  const yx = -e1x
  const yy = -e1y
  const yz = -e1z
  const xx = yy * zz - yz * zy
  const xy = yz * zx - yx * zz
  const xz = yx * zy - yy * zx
  // YXZ eulers off the basis (columns x_local | y_local | z_local), matching
  // `boneLocal`'s Ry·Rx·Rz composition.
  const m23 = zy
  const px = Math.asin(-Math.max(-1, Math.min(1, m23)))
  let py: number
  let pz: number
  if (Math.abs(m23) < 0.9999999) {
    py = Math.atan2(zx, zz)
    pz = Math.atan2(xy, yy)
  } else {
    py = Math.atan2(-xz, xx)
    pz = 0
  }
  return { pitch: px, bend: bend < 0 ? -b2 : b2, roll: pz, twist: py }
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
