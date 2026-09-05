import { AnimState, ease, smoothstep, type BodyRec, type EntityInst, type SimWorld } from '@schizo/engine'
import { TOUCH_WALL_NY, type Euler3 } from '../tuning'
import type { RigInst } from '../types'
import type { PoseCtx } from '../ctx'

/**
 * WALLCLIMB (ADR 0109) — a run straight UP a wall.
 *
 * ── WHAT THE FIRST CUT GOT WRONG, MEASURED ────────────────────────────────
 *
 * It was the sideways wallrun turned ninety degrees: the whole skeleton
 * pitched 49° toward the face and the ground gait left to pump inside it. It
 * does not work, and the reason is geometric. Pitching the body toward the
 * wall swings its DOWN axis away from the wall, so the gait's legs — which
 * hang along that axis — end up behind the body with nothing under them.
 * Measured on the live pawn, the thighs hung within 25° of straight down for
 * the whole climb and swung ±17° about it: a body dangling from its hands,
 * which is exactly what "our legs are not even running up the wall" is. The
 * arms were worse: the gait's arm swing at |vy| = 8 is ±50°, and over a −49°
 * raise plus a hand IK'd onto the face they crossed 180° in half a second.
 *
 * ── THE SHAPE, INSTEAD ────────────────────────────────────────────────────
 *
 * A body running up a wall is nearly UPRIGHT — a tic-tac, not a Spider-Man
 * crawl. It leans a little into the face so the hands can reach it, the legs
 * drive FORWARD and up into the wall in alternation (a high knee, then a leg
 * that extends as it pushes down the face), and the arms reach up the wall
 * contralaterally, the way a climber's do.
 *
 * So the legs and arms are AUTHORED here rather than borrowed: the module
 * writes both absolutely (lerped by its own blend, so it eases in and out),
 * over the gait and over content's ground clips, both of which describe a
 * body on a floor. What it keeps from the driver is the PHASE — the gait's
 * own distance-driven clock, running on vertical speed (`gaitSpeed`), so the
 * legs cycle at the rate the body is actually climbing and slow as it stalls.
 *
 * Sign conventions are the rig's: +x pitches a hanging bone (thigh, arm)
 * FORWARD and an upright one (chest, head) BACK; a shin bends on −x.
 */

// --- Wall-climb feel. Private to this move (ADR 0005).
/** Whole-skeleton lean INTO the face (rad). Small: the body is upright, and
 *  this is the tip that brings the chest near enough for the hands. A big
 *  pitch is what the first cut did, and it puts the legs behind the body. */
export const WALLCLIMB_TILT = 0.22
/** Root push OFF the face and drop (m on the canonical body): the pivot of
 *  that lean is the FEET, so the hips move back and down a little with it. */
export const WALLCLIMB_OUT = 0.06
export const WALLCLIMB_DROP = 0.03
/** Weight ease-in (1/s) — the catch is quick, and quicker than the hang's own
 *  16 for a reason: the pose it eases OUT of is a leap's, arms swept back, and
 *  the reach below is 129° the other way, so a slow blend spends its first
 *  eighth of a second with the arms still behind the body. Release runs at 7,
 *  slow enough that the roll into a sideways run reads as a roll. */
export const WALLCLIMB_EASE = 18
/** THE LEGS. A base drive FORWARD into the face, and the alternation about
 *  it. The base is what puts the soles on a wall that is in front of the body
 *  rather than under it; the swing is one leg driving up while the other
 *  extends down the face behind it. */
export const WALLCLIMB_LEG_BASE = 0.95
export const WALLCLIMB_LEG_SWING = 0.5
/** …and the knee: bent hard under a high knee, straighter on the leg that has
 *  just pushed. */
export const WALLCLIMB_KNEE_BASE = 0.35
export const WALLCLIMB_KNEE_SWING = 1.25
/** The sole onto the face (rad, toes UP): a foot running a vertical wall is
 *  dorsiflexed, the way a foot running a floor is not. */
export const WALLCLIMB_FOOT_FLAT = 0.55
/** THE ARMS, reaching up the FACE — contralateral, so the left arm is high
 *  while the right knee is.
 *
 *  Past 90°, and that is the whole geometry: +x pitches an arm FORWARD, 90°
 *  is horizontal-forward, and the reach continues past it to up-and-forward.
 *  Straight up (180°) would put the hand directly over the shoulder, which is
 *  a body's own radius short of a wall it is 0.42 m from — so the reach leans
 *  into the face, and the hand meets it. Measured: authored back instead
 *  (−1.15, "up" through the other side) the arms pointed horizontally AWAY
 *  from the wall and the hand IK dragged them across, which is what the
 *  180° flail was. The reach stays at 158° at its highest, so the arm never
 *  approaches the euler pole a straight-up arm sits on — and the SWING is
 *  wide, because the two arms are doing different jobs: the high one is
 *  nearly straight and slapping the face, the low one is folded and has just
 *  pulled past it. A narrow swing left both arms up in front together, which
 *  is a body reaching rather than a body climbing. */
export const WALLCLIMB_ARM_BASE = 1.85
export const WALLCLIMB_ARM_SWING = 0.9
/** …spread off the chest, and the elbow, which folds on the arm that is
 *  PULLING (the low one) and straightens on the one reaching. */
export const WALLCLIMB_ARM_OUT = 0.15
export const WALLCLIMB_ELBOW_BASE = 0.4
export const WALLCLIMB_ELBOW_SWING = 0.95
/** The spine arches back off the face — a curve, not a plank — and the head
 *  looks UP the wall, where the next hand is going. */
export const WALLCLIMB_ARCH = 0.16
export const WALLCLIMB_HEAD_UP = 0.4
/** m/s the gait runs at even as the climb stalls, so the legs do not freeze
 *  mid-stride before the peel. */
export const WALLCLIMB_GAIT_MIN = 2.2
/** The reaching palm: probe height above the body centre (body heights), its
 *  reach (arms), how far up the face it leads (legs), the contact's trail
 *  speed (1/s), and its weight — a hand that finds the wall under an authored
 *  reach, not a pin that drags the arm to one. */
export const WALLCLIMB_HAND_H = 0.5
export const WALLCLIMB_HAND_RAY = 1.2
export const WALLCLIMB_HAND_LEAD = 0.5
export const WALLCLIMB_HAND_FOLLOW = 14
export const WALLCLIMB_HAND_W = 0.45

/** Blend lifecycle: quick in (it's a catch), softer out. */
export function updateWallclimb(inst: RigInst, ent: EntityInst, dt: number): void {
  const climbing = ent.animState === AnimState.WALLCLIMB
  inst.climb.blend = ease(inst.climb.blend, climbing ? 1 : 0, dt, climbing ? WALLCLIMB_EASE : 7)
}

/** The gait runs on VERTICAL speed up a wall, floored so it never freezes. */
export function wallclimbGaitSpeed(_inst: RigInst, _vx: number, vy: number, _vz: number): number {
  return Math.max(Math.abs(vy), WALLCLIMB_GAIT_MIN)
}

/** Blend one euler channel toward an authored value — absolute, not additive:
 *  what is underneath describes a body on a floor. */
const put = (t: Record<string, Partial<Euler3>>, bone: string, axis: 'x' | 'y' | 'z', v: number, w: number): void => {
  const e = t[bone] ?? (t[bone] = {})
  e[axis] = (e[axis] ?? 0) * (1 - w) + v * w
}

/** The climb cycle, over whatever the gait and the ground clips wrote. */
export function wallclimbTargets(t: Record<string, Partial<Euler3>>, inst: RigInst): void {
  const wb = smoothstep(inst.climb.blend)
  if (wb <= 0.001) return
  // The gait's own convention: the LEFT leg swings forward while sin(phase)
  // is positive. The climb keeps it, so entering and leaving the move does
  // not reverse which leg is up.
  const s = Math.sin(inst.phase)
  for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
    const drive = sign * s // +1 = this leg is the one driving up
    put(t, `thigh${side}`, 'x', WALLCLIMB_LEG_BASE + WALLCLIMB_LEG_SWING * drive, wb)
    put(t, `shin${side}`, 'x', -(WALLCLIMB_KNEE_BASE + WALLCLIMB_KNEE_SWING * Math.max(0, drive)), wb)
    put(t, `foot${side}`, 'x', WALLCLIMB_FOOT_FLAT, wb)
    // …and the leg's own TWIST and splay out. Both are written by the ground
    // clips underneath (`applyClipToRig` writes a thigh's full ball rotation),
    // and a twisted thigh swings the foot off the face sideways — measured at
    // 0.48 m of it as the climb stalled and the clip's walk took over.
    put(t, `thigh${side}`, 'y', 0, wb)
    put(t, `thigh${side}`, 'z', 0, wb)
    // The arms are CONTRALATERAL: the left one reaches while the right knee
    // drives, which is what a climbing body does and what the gait's own
    // counter-swing already believes.
    put(t, `arm${side}`, 'x', WALLCLIMB_ARM_BASE - WALLCLIMB_ARM_SWING * drive, wb)
    put(t, `arm${side}`, 'z', sign * WALLCLIMB_ARM_OUT, wb)
    put(t, `arm${side}`, 'y', 0, wb)
    put(t, `foreArm${side}`, 'x', WALLCLIMB_ELBOW_BASE + WALLCLIMB_ELBOW_SWING * Math.max(0, drive), wb)
  }
  put(t, 'belly', 'x', WALLCLIMB_ARCH * 0.4, wb)
  put(t, 'chest', 'x', WALLCLIMB_ARCH * 0.6, wb)
  put(t, 'head', 'x', WALLCLIMB_HEAD_UP, wb)
  put(t, 'pelvis', 'z', 0, wb)
}

/** The lean into the face, about the FEET: push out, drop, tip. Mutates
 *  ctx.vA/qB in place immediately before mRoot.compose. */
export function wallclimbRootTilt(ctx: PoseCtx, inst: RigInst): void {
  if (inst.climb.blend <= 0.001) return
  const wb = smoothstep(inst.climb.blend)
  ctx.vB.set(1, 0, 0).applyQuaternion(ctx.qB) // yaw-frame right
  ctx.vG.set(0, 0, -1).applyQuaternion(ctx.qB) // facing = into the wall
  ctx.vA.addScaledVector(ctx.vG, -WALLCLIMB_OUT * inst.body.height * wb)
  ctx.vA.y -= WALLCLIMB_DROP * inst.body.height * wb
  // A positive angle about the right axis tips the top BACK; into the wall
  // is forward, the negative.
  ctx.qA.setFromAxisAngle(ctx.vB, -WALLCLIMB_TILT * wb)
  ctx.qB.premultiply(ctx.qA)
}

/**
 * The reaching hand lands on the face. Whichever arm the cycle above has
 * HIGH is the one reaching, so the hands take the wall in turn; the pose is
 * already up the wall, so this is a contact that finds it rather than an IK
 * that drags an arm to one. Derived per replica (probe + IK), zero netcode.
 */
export function wallclimbArm(
  ctx: PoseCtx, world: SimWorld, inst: RigInst, rec: BodyRec,
  freeL: boolean, freeR: boolean, swayX: number, bobY: number, dt: number,
): void {
  const rig = inst.rig
  if (inst.climb.blend <= 0.02 || rig.bones.armL?.parent === undefined) return
  // High arm = the one whose `drive` is negative (see the contralateral pair
  // above): the LEFT reaches while sin(phase) is negative.
  const left = Math.sin(inst.phase) < 0
  const s = left ? 'L' : 'R'
  if (!(left ? freeL : freeR)) return
  ctx.vG.setFromMatrixColumn(ctx.mRoot, 2).negate() // facing, flat
  ctx.vG.y = 0
  if (ctx.vG.lengthSq() > 1e-6) ctx.vG.normalize()
  const h = world.raycast(
    [rec.currPos[0], rec.currPos[1] + WALLCLIMB_HAND_H * inst.body.height, rec.currPos[2]],
    [ctx.vG.x, 0, ctx.vG.z], WALLCLIMB_HAND_RAY * inst.body.arm, inst.ent.id, undefined,
    { excludeSensors: true },
  )
  if (h && !h.body.isDynamic() && Math.abs(h.normal[1]) < TOUCH_WALL_NY) {
    ctx.vN.set(h.normal[0], h.normal[1], h.normal[2])
    ctx.vT.set(h.point[0], h.point[1] + WALLCLIMB_HAND_LEAD * inst.body.leg, h.point[2])
    if (inst.climb.blend < 0.06) {
      inst.climb.point.copy(ctx.vT)
      inst.climb.normal.copy(ctx.vN)
    } else {
      inst.climb.point.lerp(ctx.vT, Math.min(1, dt * WALLCLIMB_HAND_FOLLOW))
      inst.climb.normal.lerp(ctx.vN, Math.min(1, dt * WALLCLIMB_HAND_FOLLOW)).normalize()
    }
  }
  const w = smoothstep(inst.climb.blend) * WALLCLIMB_HAND_W
  if (w < 0.02) return
  ctx.buildChestFrame(inst, rig, swayX, bobY)
  // Fingers point UP the face — the hand lands oriented with the climb.
  ctx.handOnWall(inst, rig, s, inst.climb.point, inst.climb.normal, 0, 0, 0.7, w)
}
