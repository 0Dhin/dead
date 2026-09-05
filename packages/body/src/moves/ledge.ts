import {
  AnimState,
  qRotate,
  type BodyCap,
  type Ctx,
  type InputFrame,
  type Q4,
  type V3,
} from '@schizo/engine'
import { type PlayerState } from '../state'
import { autoStow, stowedOrPinned } from '../shared'

/**
 * Ledge catch: airborne, falling (or just past apex), a static wall face ahead
 * whose TOP sits in the overhead window — auto-grab. Three probe heights cover
 * thin lips anywhere in the window. Reads the pipeline's grounded/vy/yawQ by
 * value (vy is the walk pipeline's post-gravity vertical velocity).
 *
 * Returns true when a hang is caught (owns the tick); false to fall through.
 */
export const driveLedgeCatch = (
  ctx: Ctx,
  st: PlayerState,
  body: BodyCap,
  inp: InputFrame,
  yawQ: Q4,
  vy: number,
  grounded: boolean,
): boolean => {
  const {
    CAPSULE_HALF,
    CATCH_MAX_FALL,
    CATCH_MAX_RISE,
    GRAB_WINDOW_MAX,
    GRAB_WINDOW_MIN,
  } = st.t
  if (!grounded && st.regrab === 0 && vy < CATCH_MAX_RISE && vy > -CATCH_MAX_FALL) {
    const pos = body.position()
    const feetY = pos[1] - CAPSULE_HALF
    const fwdH = qRotate(yawQ, [0, 0, -1])
    for (const probeH of [2.05, 1.75, 1.5]) {
      const wall = ctx.raycast([pos[0], feetY + probeH, pos[2]], fwdH, 0.75, { excludeSensors: true })
      if (!wall || wall.body.isDynamic() || Math.abs(wall.normal[1]) > 0.35) continue
      const over: V3 = [wall.point[0] - wall.normal[0] * 0.12, wall.point[1] + 0.35, wall.point[2] - wall.normal[2] * 0.12]
      const top = ctx.raycast(over, [0, -1, 0], 0.7, { excludeSensors: true })
      if (!top || top.body.isDynamic() || top.normal[1] < 0.75) continue
      const rel = top.point[1] - feetY
      if (rel < GRAB_WINDOW_MIN || rel > GRAB_WINDOW_MAX) continue
      // Caught. Normal is the wall's horizontal direction toward us; the
      // grip point rides the lip edge at our lateral position. Zeroing a
      // fall in one tick is a catch, not a crash — disarm the detector.
      const nl = Math.sqrt(wall.normal[0] * wall.normal[0] + wall.normal[2] * wall.normal[2])
      if (nl < 0.5) continue
      engageHang(ctx, st, body, inp, yawQ, [wall.point[0], top.point[1], wall.point[2]], [wall.normal[0] / nl, 0, wall.normal[2] / nl])
      return true
    }
  }
  return false
}

/**
 * The catch itself — hands on the lip. Shared with the wall climb (ADR 0109),
 * which finds the lip from underneath at a speed this probe's gate refuses,
 * and hands over here so a run up a wall ends the way a jump at one does.
 */
export const engageHang = (ctx: Ctx, st: PlayerState, body: BodyCap, inp: InputFrame, yawQ: Q4, point: V3, normal: V3): void => {
  const { HANG_HOLD_TICKS } = st.t
  const pos = body.position()
  st.hang = { point, normal }
  st.hangHold = HANG_HOLD_TICKS // a beat of hanging before the climb can fire
  st.held = null
  st.wallrun = null
  autoStow(ctx, st, { pos, yaw: yawQ, vel: [0, 0, 0] }) // hands on the lip — the gun goes to its holster/sling
  stowedOrPinned(ctx, st, pos, yawQ, [0, 0, 0]) // pin THIS tick too — nothing else drives the gun on the catch tick
  body.setVelocity([0, 0, 0])
  ctx.setAnim(AnimState.HANG, 0, inp.pitch)
}
