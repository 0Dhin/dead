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
import { REST_REACH_ORIGIN, setRestReach, type ArcKey } from '../melee'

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
 * Since ADR 0089 the bag also holds the AUTHORED ARCS: the cocked stance the
 * charge rises into, the overhead that falls out of it, and the poll bash from
 * the guard — each a list of `ArcKey`s in the wielder's yaw frame (+x right,
 * +y up, −z forward, origin at the body centre; the shoulder is at
 * `SHOULDER` = (0.26, 0.557, 0), and a palm may sit at most `REACH_MAX` 0.48
 * from it). A key states where the PALM is, which way the HAFT points and
 * which way the EDGE faces; `keyRot` makes the orientation from the last two,
 * so "the edge leads the stroke" is a property of the key you wrote.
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

const key = (at: number, palm: V3, haft: V3, edge: V3): ArcKey => ({ at, palm, haft, edge })

export const AXE_TUNE = {
  /**
   * Carry: turn about the arm root, so the hanging direction is free of the
   * reach question. 0.347 rad from a pose session (docs/studio.md).
   */
  carrySwing: 0.347,
  carrySwingAxis: [-0.92, -0.238, -0.311] as V3,
  /** Roll about the haft — free, because it cannot move the head. */
  carryRollTrim: -1.9,
  /**
   * Where the palm sits on the haft, weapon frame. +Y is toward the head.
   * The fist centres on the haft; sliding this is how you choke up or down
   * without moving the arm's reach ask. Same array the def's `grip` points
   * at, so the IK target and the pin cannot drift.
   */
  grip: [0, -0.26, 0] as V3,

  /** Turns the quick cut's arc with the drawn chest, about the arm root. */
  swingYaw: 0.32,

  /**
   * THE COCKED STANCE — where a held attack waits (ADR 0089). Fist above and
   * behind the shoulder by the ear, elbow high, the haft pointing up and back
   * so the head sits above and behind the head, and the bit facing the
   * threat. 0.24 m from the shoulder: a bent, loaded arm.
   */
  cocked: key(0, [0.34, 0.72, 0.16], [0.15, 0.8, 0.58], [0, -0.4, -1]),

  /**
   * THE OVERHEAD — the arc that falls out of that stance. Over the top (the
   * head high and forward), then the impact key with the HAFT HORIZONTAL and
   * pointing at the target and the edge facing straight down — the moment a
   * real chop's wrist snaps the head over — then through and low. The strike
   * segment 0.28 → 0.50 → 0.62 is the short one, so the head is fast there and
   * slow either side. The head sits 0.57 m up the haft from the palm, so the
   * impact key puts it 0.93 m out at the height of a standing body's neck; the
   * aim lifts or drops it onto the head from there.
   */
  overhead: [
    key(0.0, [0.34, 0.72, 0.16], [0.15, 0.8, 0.58], [0, -0.4, -1]),
    key(0.28, [0.3, 0.82, -0.1], [0.02, 0.62, -0.78], [0, -1, -0.3]),
    key(0.5, [0.27, 0.56, -0.37], [0, 0.08, -1], [0, -1, 0]),
    key(0.62, [0.24, 0.3, -0.4], [0, -0.55, -0.83], [0, -1, 0]),
    key(0.8, [0.32, 0.18, -0.28], [0.1, -0.85, -0.5], [0, -0.5, 0.86]),
    key(1.0, [0.4, 0.1, -0.14], [0.2, -0.9, -0.35], [0, -0.2, 0.98]),
  ] as ArcKey[],

  /**
   * THE POLL BASH — from the guard, a short thrust and back. Seeded below
   * from the guard itself (`seedBash`) so a guard edit moves the bash with
   * it: the first and last keys ARE the guard, and the middle key is the
   * fist driven `BASH_REACH` forward with the head turned a half-turn about
   * the haft, so the POLL — not the bit — is what arrives. Placeholders
   * here; the seed overwrites them before the origin snapshot is taken.
   */
  bash: [
    key(0.0, [0.258, 0.285, -0.383], [0, 1, 0], [0, 0, -1]),
    key(0.4, [0.2, 0.32, -0.66], [0, 1, 0], [0, 0, -1]),
    key(1.0, [0.258, 0.285, -0.383], [0, 1, 0], [0, 0, -1]),
  ] as ArcKey[],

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
  /** Rad about X: the head tips a little forward of vertical. */
  guardPitch: -0.14,
  /** Rad about Z: how far across the body the haft lies. */
  guardCross: 0.85,
  /**
   * Zero since the roll turned (ADR 0089): the guard is authored ABSOLUTELY
   * rather than off `clipArc`, so it inherits `MELEE_ROLL` through
   * `HAFT_GRIP_ROT` but not through the pin. With the roll a half-turn from
   * where it was, the compensating half-turn this used to carry cancels to
   * nothing.
   */
  guardRoll: 0,
}

/** The guard's orientation: across the body, tipped, rolled about the haft. */
export const guardRot = (): Q4 =>
  qMul(
    qAxisAngle([0, 0, 1], AXE_TUNE.guardCross),
    qMul(qAxisAngle([1, 0, 0], AXE_TUNE.guardPitch), qAxisAngle([0, 1, 0], AXE_TUNE.guardRoll)),
  )

/** The guard as an arc key, so the bash can open and close on it. */
export const guardKey = (at = 0): ArcKey => {
  const rot = guardRot()
  return {
    at,
    palm: [AXE_TUNE.guardPalm[0], AXE_TUNE.guardPalm[1], AXE_TUNE.guardPalm[2]],
    haft: qRotate(rot, [0, 1, 0]),
    edge: qRotate(rot, [0, 0, -1]),
  }
}

/** How far the fist drives forward on the bash, from the guard palm. Short:
 *  it is a shove from a braced stance, not a lunge. */
const BASH_REACH = 0.28
/** …and how far it lifts, so the poll comes in at the face rather than the
 *  chest from a guard held low. */
const BASH_LIFT = 0.04

/** Write the bash's keys from the guard (see `AXE_TUNE.bash`). */
export function seedBash(): void {
  const g = guardKey(0)
  const edge: V3 = [-g.edge[0], -g.edge[1], -g.edge[2]]
  const mid: ArcKey = {
    at: 0.4,
    palm: [g.palm[0], g.palm[1] + BASH_LIFT, g.palm[2] - BASH_REACH],
    haft: [g.haft[0], g.haft[1], g.haft[2]],
    edge,
  }
  const end = guardKey(1)
  AXE_TUNE.bash.length = 0
  AXE_TUNE.bash.push(g, mid, end)
}
seedBash()

const ZERO: OverlayKey = { t: 0, dp: [0, 0, 0], dr: [0, 0, 0] }

const cloneKey = (k: OverlayKey): OverlayKey => ({
  t: k.t,
  dp: [k.dp[0], k.dp[1], k.dp[2]],
  dr: [k.dr[0], k.dr[1], k.dr[2]],
})

const cloneKeys = (keys: readonly OverlayKey[]): OverlayKey[] => keys.map(cloneKey)
const cloneArc = (k: ArcKey): ArcKey => ({
  at: k.at, palm: [k.palm[0], k.palm[1], k.palm[2]], haft: [k.haft[0], k.haft[1], k.haft[2]], edge: [k.edge[0], k.edge[1], k.edge[2]],
})
const cloneArcs = (keys: readonly ArcKey[]): ArcKey[] => keys.map(cloneArc)

const snapshotTune = () => ({
  carrySwing: AXE_TUNE.carrySwing,
  carrySwingAxis: [AXE_TUNE.carrySwingAxis[0], AXE_TUNE.carrySwingAxis[1], AXE_TUNE.carrySwingAxis[2]] as V3,
  carryRollTrim: AXE_TUNE.carryRollTrim,
  grip: [AXE_TUNE.grip[0], AXE_TUNE.grip[1], AXE_TUNE.grip[2]] as V3,
  swingYaw: AXE_TUNE.swingYaw,
  cocked: cloneArc(AXE_TUNE.cocked),
  overhead: cloneArcs(AXE_TUNE.overhead),
  bash: cloneArcs(AXE_TUNE.bash),
  overlayQuick: cloneKeys(AXE_TUNE.overlayQuick),
  guardPalm: [AXE_TUNE.guardPalm[0], AXE_TUNE.guardPalm[1], AXE_TUNE.guardPalm[2]] as V3,
  guardPitch: AXE_TUNE.guardPitch,
  guardCross: AXE_TUNE.guardCross,
  guardRoll: AXE_TUNE.guardRoll,
})

/** Shipped values, captured once. `restoreAxeTune` writes them back. */
export const AXE_TUNE_ORIGIN = snapshotTune()

const writeArc = (dst: ArcKey, src: ArcKey): void => {
  dst.at = src.at
  dst.palm[0] = src.palm[0]; dst.palm[1] = src.palm[1]; dst.palm[2] = src.palm[2]
  dst.haft[0] = src.haft[0]; dst.haft[1] = src.haft[1]; dst.haft[2] = src.haft[2]
  dst.edge[0] = src.edge[0]; dst.edge[1] = src.edge[1]; dst.edge[2] = src.edge[2]
}

export function restoreAxeTune(): void {
  const o = AXE_TUNE_ORIGIN
  AXE_TUNE.carrySwing = o.carrySwing
  AXE_TUNE.carrySwingAxis = [o.carrySwingAxis[0], o.carrySwingAxis[1], o.carrySwingAxis[2]]
  AXE_TUNE.carryRollTrim = o.carryRollTrim
  AXE_TUNE.grip[0] = o.grip[0]
  AXE_TUNE.grip[1] = o.grip[1]
  AXE_TUNE.grip[2] = o.grip[2]
  AXE_TUNE.swingYaw = o.swingYaw
  writeArc(AXE_TUNE.cocked, o.cocked)
  // The arcs are the same ARRAYS the strikes hold a reference to, so they
  // are restored in place rather than replaced.
  for (let i = 0; i < o.overhead.length; i++) writeArc(AXE_TUNE.overhead[i]!, o.overhead[i]!)
  for (let i = 0; i < o.bash.length; i++) writeArc(AXE_TUNE.bash[i]!, o.bash[i]!)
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
