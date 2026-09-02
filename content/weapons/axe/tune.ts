import {
  qAxisAngle,
  qMul,
  qRotate,
  vAdd,
  vLerp,
  vSub,
  type Q4,
  type V3,
} from '@schizo/engine'
import { REST_REACH_ORIGIN, setRestReach } from '../melee'

/**
 * THE AXE'S LIVE TUNE BAG — the numbers the studio's Pose tab sweeps, and
 * the overlay keys it drops on a stroke.
 *
 * Why a bag rather than `const`s: the studio mutates these in place the way
 * `keys.ts` mutates get-up `CLIPS` and `POSE_TRIM` is mutated for the body.
 * `strikePose` / `restLocal` read the bag every call, so a paused editor that
 * writes a number is looking at the pose the sim would write on the next
 * tick. The copy block emits the new value, not a snapshot delta that has
 * to be folded back into an envelope.
 *
 * Empty overlay is a no-op by construction, so the goldens do not move.
 * [ADR 0075](../../../docs/decisions/0075-studio-poses-with-constants-and-a-cheap-scrub.md)
 *
 * Every stroke is a clip segment since ADR 0090 (the authored arcs of ADR 0089
 * were measured putting the arm where no arm goes, and deleted); what the bag
 * holds for a strike is the envelope AROUND the clip — the yaw, the overlay,
 * the guard the riposte opens from.
 */

/** One additive key on a stroke, in the wielder's yaw frame. */
export interface OverlayKey {
  /** Tick of the strike this key describes. */
  t: number
  /** Grip translation, metres. */
  dp: V3
  /** Turn about the grip, radians, YXZ. */
  dr: V3
}

export const AXE_TUNE = {
  /**
   * Carry: turn about the arm root, so the hanging direction is free of the
   * reach question. 0.347 rad from a pose session (docs/studio.md).
   */
  carrySwing: 0.347,
  carrySwingAxis: [-0.92, -0.238, -0.311] as V3,
  /**
   * Roll about the haft — free, because it cannot move the head — and the
   * one number here that is a TRADE (ADR 0093). The socket is derived from
   * `MELEE_ROLL`, so the carry's wrist depends on this trim alone and its
   * blade on the sum; with the chop's grip a relaxed hand hangs the bit
   * INWARD, edge to the thigh, and turning it anywhere else is wrist. Swept
   * at the drawn body, settled carry:
   *
   *     trim    −3.47  −2.69  −1.90  −1.11  −0.33
   *     wrist    108°    74°    55°    68°    98°
   *     bit      back   back-in  in   fwd-in  fwd
   *
   * −1.11: the edge a hand's breadth forward of the thigh and pointing along
   * it, at 13° more wrist than the relaxed hang. It was −1.9 with the sword
   * grip and read 31° there; the rake alone (0.22 → 0.5) is most of the
   * rest. Shifting it by the roll's change to keep the blade where it WAS
   * (back along the leg) was tried first and measured 138° — on the cone,
   * every frame, on the pose a player looks at most.
   */
  carryRollTrim: -1.11,
  /**
   * Where the palm sits on the haft, weapon frame. +Y is toward the head.
   * The fist centres on the haft; sliding this is how you choke up or down
   * without moving the arm's reach ask. Same array the def's `grip` points
   * at, so the IK target and the pin cannot drift.
   */
  grip: [0, -0.26, 0] as V3,

  /** Turns the quick cut's arc with the drawn chest, about the arm root. */
  swingYaw: 0.15,

  /**
   * Additive overlay on the quick cut. Identity keys are implied at t=0 and
   * t=ticks, so a single mid-stroke key is a hump that leaves both joins
   * alone. Empty = the clip+constants, bit-identical to before this bag.
   */
  overlayQuick: [] as OverlayKey[],

  /**
   * THE BLOCK (RMB) — authored, because no clip in the bank holds an axe up.
   * `Defend` poses the off arm; the pin puts the haft here. Fist in near the
   * chest, haft up and across the face. Rolling about the haft cannot move
   * the head, so `guardRoll` is the wrist's degree of freedom.
   */
  guardPalm: [0.258, 0.285, -0.383] as V3,
  /**
   * THE GUARD, RE-SWEPT FOR THE CHOP'S GRIP (ADR 0093). The pin is authored
   * ABSOLUTELY, so it inherits `MELEE_ROLL` through `HAFT_GRIP_ROT` (the
   * wrist) but not through the pin (the blade): when the roll became the
   * chop's, the block that was liked — fist in, haft across the face, bit
   * to the front — kept its blade and lost its wrist, 73° → 131° mean at
   * the drawn body, on the cone. No roll alone brought it back: the pose was
   * authored around a sword's grip, haft along the forearm.
   *
   * Swept roll × pitch × cross at the drawn body (`axe-swing-pose`, the held
   * block), the corner of the table that keeps the bit to the front:
   *
   *     roll  pitch  cross | wrist | bit (fwd, up, lat)
   *     0.0  −0.14   0.85  |  131° | 0.99 −0.09  0.10   ← what it was
   *     0.5  −0.14   0.50  |   96° | 0.87 −0.34 −0.36
   *     0.5  −0.50   0.50  |   86° | 0.77 −0.60 −0.22   ← this
   *     1.0  −0.50   0.50  |   73° | 0.47 −0.63 −0.61
   *
   * The haft stands more upright and tips forward, the bit faces the enemy
   * tipped down toward them — an axe held up ready to chop — at the wrist
   * the old block had within 13°. The last row is the old wrist exactly and
   * the blade turned off the enemy for it, which is the wrong half to keep.
   */
  /** Rad about X: the head tips forward of vertical, toward the enemy. */
  guardPitch: -0.5,
  /** Rad about Z: how far across the body the haft lies. */
  guardCross: 0.5,
  /** Rad about the haft — the wrist's degree of freedom; see the table. */
  guardRoll: 0.5,
}

/** The guard's orientation: across the body, tipped, rolled about the haft. */
export const guardRot = (): Q4 =>
  qMul(
    qAxisAngle([0, 0, 1], AXE_TUNE.guardCross),
    qMul(qAxisAngle([1, 0, 0], AXE_TUNE.guardPitch), qAxisAngle([0, 1, 0], AXE_TUNE.guardRoll)),
  )


const ZERO: OverlayKey = { t: 0, dp: [0, 0, 0], dr: [0, 0, 0] }

const cloneKey = (k: OverlayKey): OverlayKey => ({
  t: k.t,
  dp: [k.dp[0], k.dp[1], k.dp[2]],
  dr: [k.dr[0], k.dr[1], k.dr[2]],
})

const cloneKeys = (keys: readonly OverlayKey[]): OverlayKey[] => keys.map(cloneKey)
const snapshotTune = () => ({
  carrySwing: AXE_TUNE.carrySwing,
  carrySwingAxis: [AXE_TUNE.carrySwingAxis[0], AXE_TUNE.carrySwingAxis[1], AXE_TUNE.carrySwingAxis[2]] as V3,
  carryRollTrim: AXE_TUNE.carryRollTrim,
  grip: [AXE_TUNE.grip[0], AXE_TUNE.grip[1], AXE_TUNE.grip[2]] as V3,
  swingYaw: AXE_TUNE.swingYaw,
  overlayQuick: cloneKeys(AXE_TUNE.overlayQuick),
  guardPalm: [AXE_TUNE.guardPalm[0], AXE_TUNE.guardPalm[1], AXE_TUNE.guardPalm[2]] as V3,
  guardPitch: AXE_TUNE.guardPitch,
  guardCross: AXE_TUNE.guardCross,
  guardRoll: AXE_TUNE.guardRoll,
})

/** Shipped values, captured once. `restoreAxeTune` writes them back. */
export const AXE_TUNE_ORIGIN = snapshotTune()

export function restoreAxeTune(): void {
  const o = AXE_TUNE_ORIGIN
  AXE_TUNE.carrySwing = o.carrySwing
  AXE_TUNE.carrySwingAxis = [o.carrySwingAxis[0], o.carrySwingAxis[1], o.carrySwingAxis[2]]
  AXE_TUNE.carryRollTrim = o.carryRollTrim
  AXE_TUNE.grip[0] = o.grip[0]
  AXE_TUNE.grip[1] = o.grip[1]
  AXE_TUNE.grip[2] = o.grip[2]
  AXE_TUNE.swingYaw = o.swingYaw
  AXE_TUNE.overlayQuick = cloneKeys(o.overlayQuick)
  AXE_TUNE.guardPalm = [o.guardPalm[0], o.guardPalm[1], o.guardPalm[2]]
  AXE_TUNE.guardPitch = o.guardPitch
  AXE_TUNE.guardCross = o.guardCross
  AXE_TUNE.guardRoll = o.guardRoll
  setRestReach(REST_REACH_ORIGIN)
}

/**
 * Sample the overlay at tick `t` of a `ticks`-long strike.
 *
 * Identity at 0 and at `ticks` is implied unless a key was authored there.
 * A mid-stroke key is still a hump that cannot pull either join off the
 * clip; a key at t=0 is how you pose the opening of a tap. Linear on
 * translation and on the YXZ euler — small additive dresses, not a second clip.
 */
export function overlayAt(keys: readonly OverlayKey[], t: number, ticks: number): OverlayKey {
  if (keys.length === 0) return ZERO
  const sorted = [...keys].sort((a, b) => a.t - b.t)
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5
  const pts: OverlayKey[] = []
  if (!sorted.some((k) => near(k.t, 0))) pts.push({ t: 0, dp: [0, 0, 0], dr: [0, 0, 0] })
  for (const k of sorted) pts.push(k)
  if (!sorted.some((k) => near(k.t, ticks))) pts.push({ t: ticks, dp: [0, 0, 0], dr: [0, 0, 0] })
  if (t <= pts[0]!.t) return { t, dp: pts[0]!.dp, dr: pts[0]!.dr }
  for (let i = 1; i < pts.length; i++) {
    const b = pts[i]!
    const a = pts[i - 1]!
    if (t <= b.t) {
      const span = b.t - a.t
      const u = span <= 0 ? 1 : (t - a.t) / span
      return { t, dp: vLerp(a.dp, b.dp, u), dr: vLerp(a.dr, b.dr, u) }
    }
  }
  return ZERO
}

/** YXZ euler, matching the studio's weapon turn (`pose.ts` `Euler('YXZ')`). */
const eulerYxz = (dr: V3): Q4 =>
  qMul(qAxisAngle([0, 1, 0], dr[1]), qMul(qAxisAngle([1, 0, 0], dr[0]), qAxisAngle([0, 0, 1], dr[2])))

/**
 * Dress a pin with the overlay. No-op on an empty table — the early return
 * is what keeps this from moving a golden.
 */
export function applyAxeOverlay(
  p: { pos: V3; rot: Q4 },
  keys: readonly OverlayKey[],
  t: number,
  ticks: number,
  grip: V3,
): { pos: V3; rot: Q4 } {
  if (keys.length === 0) return p
  const o = overlayAt(keys, t, ticks)
  let pos = vAdd(p.pos, o.dp)
  let rot = p.rot
  if (Math.abs(o.dr[0]) + Math.abs(o.dr[1]) + Math.abs(o.dr[2]) > 1e-8) {
    const q = eulerYxz(o.dr)
    const palm = vAdd(pos, qRotate(rot, grip))
    rot = qMul(q, rot)
    pos = vSub(palm, qRotate(rot, grip))
  }
  return { pos, rot }
}

/** Insert or replace the key at tick `t` (nearest existing within 0.5 ticks). */
export function upsertOverlay(keys: OverlayKey[], t: number, patch: Partial<Pick<OverlayKey, 'dp' | 'dr'>>): OverlayKey {
  const i = keys.findIndex((k) => Math.abs(k.t - t) < 0.5)
  if (i >= 0) {
    const k = keys[i]!
    if (patch.dp) k.dp = [patch.dp[0], patch.dp[1], patch.dp[2]]
    if (patch.dr) k.dr = [patch.dr[0], patch.dr[1], patch.dr[2]]
    return k
  }
  const k: OverlayKey = {
    t,
    dp: patch.dp ? [patch.dp[0], patch.dp[1], patch.dp[2]] : [0, 0, 0],
    dr: patch.dr ? [patch.dr[0], patch.dr[1], patch.dr[2]] : [0, 0, 0],
  }
  keys.push(k)
  keys.sort((a, b) => a.t - b.t)
  return k
}
