import {
  AnimFlags,
  AnimState,
  Buttons,
  DT,
  clamp,
  qRotate,
  type BodyCap,
  type Ctx,
  type InputFrame,
  type Q4,
  type V3,
} from '@schizo/engine'
import { type PlayerState } from '../state'
import { autoStow, stowedOrPinned, yawFacingWall } from '../shared'
import { engageHang } from './ledge'

/**
 * WALL-CLIMB (ADR 0109): a sprint jump that meets a tall face HEAD-ON runs
 * straight up it.
 *
 * The sideways wall-run's own record (`st.wallrun`, with `up`), so every gate
 * that asks "is this body on a wall" — the swim, the flight, the stow — keeps
 * its answer. The approach speed becomes climb speed, gravity brings it down
 * over a few strides, and the run ends one of five ways:
 *
 *   · a LEDGE within reach — hands on the lip, the hang takes it (the same
 *     catch a jump at the wall gets, handed over from underneath);
 *   · JUMP — a kick backwards off the face, and it is a leap;
 *   · CROUCH — let go;
 *   · input ALONG the face — the sideways WALLRUN, inheriting the approach
 *     speed and whatever climb is left, so it rises into the run;
 *   · the speed runs out, or the face does — a PEEL, pushed a hand's breadth
 *     off the wall so the fall does not scrape it.
 */

const faceAt = (ctx: Ctx, pos: V3, dir: V3, reach: number): { n: V3; gap: number } | null => {
  const h = ctx.raycast(pos, dir, reach, { excludeSensors: true })
  if (!h || h.body.isDynamic() || Math.abs(h.normal[1]) > 0.35) return null
  const nl = Math.sqrt(h.normal[0] * h.normal[0] + h.normal[2] * h.normal[2])
  if (nl < 0.5) return null
  return { n: [h.normal[0] / nl, 0, h.normal[2] / nl], gap: h.distance }
}

/**
 * Engage: airborne with real speed, a tall static face AHEAD, moving mostly
 * INTO it, and not a face we just left. Probes run along TRAVEL, not look.
 * Returns true when it engages (owns the tick); false to fall through.
 */
export const driveWallclimbEngage = (ctx: Ctx, st: PlayerState, body: BodyCap, inp: InputFrame): boolean => {
  const {
    CATCH_MAX_FALL,
    WALLRUN_ATTACH,
    WALLRUN_SAME_COS,
    WALLCLIMB_ALIGN,
    WALLCLIMB_CONVERT,
    WALLCLIMB_MAX_VY,
    WALLCLIMB_MIN_SPEED,
    WALLCLIMB_TALL,
  } = st.t
  const vw = body.velocity()
  const hs = Math.sqrt(vw[0] * vw[0] + vw[2] * vw[2])
  if (hs < WALLCLIMB_MIN_SPEED || vw[1] <= -CATCH_MAX_FALL) return false
  const pos = body.position()
  const d: V3 = [vw[0] / hs, 0, vw[2] / hs]
  const lo = faceAt(ctx, pos, d, WALLRUN_ATTACH)
  if (!lo) return false
  const hi = faceAt(ctx, [pos[0], pos[1] + 0.55, pos[2]], d, WALLRUN_ATTACH + 0.1)
  // Both probes on ONE face, and the face still there well above the head —
  // a short wall is a mantle's or a vault's, not a climb's.
  if (!hi || hi.n[0] * lo.n[0] + hi.n[2] * lo.n[2] < 0.9) return false
  const tall = faceAt(ctx, [pos[0], pos[1] + WALLCLIMB_TALL, pos[2]], d, WALLRUN_ATTACH + 0.4)
  if (!tall || tall.n[0] * lo.n[0] + tall.n[2] * lo.n[2] < 0.9) return false
  const n = lo.n
  // Head-on. The sideways run's own gate is 0.55 ALONG the face, so the two
  // never both claim a tick.
  if (-(d[0] * n[0] + d[2] * n[2]) < WALLCLIMB_ALIGN) return false
  if (st.wallrunCd > 0 && st.wallrunCdN && n[0] * st.wallrunCdN[0] + n[2] * st.wallrunCdN[2] > WALLRUN_SAME_COS) return false
  st.wallrun = { n, side: 1, t: 0, speed: hs, up: true }
  st.held = null
  // The leap that got here is spent: what leaves this wall is a kick (a leap
  // again, set there) or a peel (a fall), never the jump's own descent.
  st.leapt = false
  const faceQ = yawFacingWall(n) // the body faces INTO the wall
  autoStow(ctx, st, { pos, yaw: faceQ, vel: vw })
  // The approach becomes the climb — never a downward jerk, and capped so a
  // boosted run does not launch you onto the roof.
  const rv: V3 = [0, Math.max(vw[1], Math.min(hs * WALLCLIMB_CONVERT, WALLCLIMB_MAX_VY)), 0]
  body.setVelocity(rv)
  body.setRotation(faceQ)
  stowedOrPinned(ctx, st, pos, faceQ, rv)
  ctx.setAnim(AnimState.WALLCLIMB, 0, inp.pitch)
  return true
}

/**
 * Active: re-probe the face, look for a lip, read the exits, else climb.
 * Returns true when it OWNS the tick; false when it LEAVES and the walk
 * pipeline should pick the tick up mid-air (`leave()` already updated st).
 */
export const driveWallclimbActive = (
  ctx: Ctx,
  st: PlayerState,
  body: BodyCap,
  inp: InputFrame,
  pressed: (b: number) => boolean,
  yawQ: Q4,
  v: V3,
  grounded: boolean,
): boolean => {
  const {
    CAPSULE_HALF,
    COYOTE_TICKS,
    GRAB_WINDOW_MAX,
    GRAB_WINDOW_MIN,
    GRAVITY,
    WALLRUN_ATTACH,
    WALLRUN_COOLDOWN,
    WALLRUN_GAP,
    WALLRUN_LIFT,
    WALLRUN_MIN_SPEED,
    WALLRUN_SNAP,
    WALLRUN_SNAP_MAX,
    WALLRUN_TURN_COS,
    WALLCLIMB_DRIFT,
    WALLCLIMB_GRAVITY,
    WALLCLIMB_KICK_OUT,
    WALLCLIMB_KICK_UP,
    WALLCLIMB_MAX_TICKS,
    WALLCLIMB_MIN_TICKS,
    WALLCLIMB_PEEL_OUT,
    WALLCLIMB_RUN_KEEP,
    WALLCLIMB_STALL,
    WALLCLIMB_TO_RUN,
  } = st.t
  if (!st.wallrun || !st.wallrun.up) return false
  const wr = st.wallrun
  const pos = body.position()
  const into: V3 = [-wr.n[0], 0, -wr.n[2]]
  const face = faceAt(ctx, pos, into, WALLRUN_ATTACH + 0.25)
  const n = face && face.n[0] * wr.n[0] + face.n[2] * wr.n[2] >= WALLRUN_TURN_COS ? face.n : null
  wr.t++
  const leave = (): void => {
    st.wallrun = null
    st.wallrunCd = WALLRUN_COOLDOWN
    st.wallrunCdN = wr.n
    st.coyote = COYOTE_TICKS // a stalled climb still deserves a jump…
    st.fell = true // …and is a FALL from its first tick unless the kick says otherwise
  }
  // THE LEDGE, from underneath. The ledge catch's own probe refuses a body
  // rising this fast (it is written for a leap's apex), so the climb looks
  // for the lip itself: the face gone at reach height while still there at
  // the chest means the top is between, and a drop-probe finds it.
  if (n) {
    const feetY = pos[1] - CAPSULE_HALF
    const reachY = feetY + GRAB_WINDOW_MAX
    const above = ctx.raycast([pos[0], reachY, pos[2]], into, WALLRUN_ATTACH + 0.25, { excludeSensors: true })
    if (!above) {
      const over: V3 = [pos[0] - n[0] * (face!.gap + 0.12), reachY + 0.05, pos[2] - n[2] * (face!.gap + 0.12)]
      const top = ctx.raycast(over, [0, -1, 0], GRAB_WINDOW_MAX - GRAB_WINDOW_MIN + 0.4, { excludeSensors: true })
      if (top && !top.body.isDynamic() && top.normal[1] > 0.75) {
        const rel = top.point[1] - feetY
        if (rel >= GRAB_WINDOW_MIN - 0.25 && rel <= GRAB_WINDOW_MAX) {
          leave()
          st.wallrunCd = 0 // hanging from it is not leaving it
          st.wallrunCdN = null
          st.fell = false
          const lipQ = yawFacingWall(n)
          engageHang(ctx, st, body, inp, lipQ, [pos[0] - n[0] * face!.gap, top.point[1], pos[2] - n[2] * face!.gap], n)
          return true
        }
      }
    }
  }
  if (n && pressed(Buttons.JUMP)) {
    // Kick BACKWARDS off the face, and it is a leap (the rig's ascent, not the
    // fall's dive). Steered a little by the look so the exit is aimable.
    let kx = n[0] * WALLCLIMB_KICK_OUT
    let kz = n[2] * WALLCLIMB_KICK_OUT
    const f = qRotate(yawQ, [0, 0, -1])
    const fl = Math.sqrt(f[0] * f[0] + f[2] * f[2])
    if (fl > 0.3) {
      const away = (f[0] / fl) * n[0] + (f[2] / fl) * n[2]
      if (away > 0) {
        kx += ((f[0] / fl) * WALLCLIMB_KICK_OUT - kx) * 0.45
        kz += ((f[2] / fl) * WALLCLIMB_KICK_OUT - kz) * 0.45
      }
    }
    leave()
    st.leapt = true
    body.setVelocity([kx, WALLCLIMB_KICK_UP, kz])
    ctx.setAnim(AnimState.NORMAL, 0, inp.pitch)
    return true
  }
  if (n && pressed(Buttons.CROUCH)) {
    leave()
    body.setVelocity([n[0] * WALLCLIMB_PEEL_OUT, Math.min(v[1], 0), n[2] * WALLCLIMB_PEEL_OUT])
    ctx.setAnim(AnimState.NORMAL, 0, inp.pitch)
    return true
  }
  // Camera-relative input ALONG the face turns the climb into the run.
  const aw = qRotate(yawQ, [inp.move[0], 0, inp.move[2]])
  const along = n ? aw[0] * -n[2] + aw[2] * n[0] : 0 // signed, +1 = the +1 side's tangent
  if (n && wr.t >= WALLCLIMB_MIN_TICKS && Math.abs(along) > WALLCLIMB_TO_RUN) {
    const side: 1 | -1 = along > 0 ? 1 : -1
    const tan: V3 = [-n[2] * side, 0, n[0] * side]
    const speed = Math.max(WALLRUN_MIN_SPEED, wr.speed * WALLCLIMB_RUN_KEEP)
    st.wallrun = { n, side, t: 0, speed, up: false }
    // Whatever climb is left carries into the run, so it RISES into it —
    // never less than the run's own entry lift.
    const rv: V3 = [tan[0] * speed, Math.max(v[1], WALLRUN_LIFT), tan[2] * speed]
    body.setVelocity(rv)
    const runQ = yawFacingWall([-tan[0], 0, -tan[2]])
    body.setRotation(runQ)
    stowedOrPinned(ctx, st, pos, runQ, rv)
    ctx.setAnim(AnimState.WALLRUN, side < 0 ? AnimFlags.WALLRUN_L : 0, inp.pitch)
    return true
  }
  if (!n || grounded || v[1] <= WALLCLIMB_STALL || wr.t > WALLCLIMB_MAX_TICKS) {
    // The PEEL: a hand's breadth off the face, and the walk pipeline picks
    // the tick up mid-air as a fall.
    const away = n ?? wr.n
    leave()
    body.setVelocity([away[0] * WALLCLIMB_PEEL_OUT, v[1], away[2] * WALLCLIMB_PEEL_OUT])
    return false
  }
  wr.n = n
  const pull = clamp((face!.gap - WALLRUN_GAP) * WALLRUN_SNAP, -WALLRUN_SNAP_MAX, WALLRUN_SNAP_MAX)
  const rv: V3 = [
    -n[0] * pull + -n[2] * along * WALLCLIMB_DRIFT,
    v[1] - GRAVITY * WALLCLIMB_GRAVITY * DT,
    -n[2] * pull + n[0] * along * WALLCLIMB_DRIFT,
  ]
  body.setVelocity(rv)
  const faceQ = yawFacingWall(n)
  body.setRotation(faceQ)
  stowedOrPinned(ctx, st, pos, faceQ, rv)
  ctx.setAnim(AnimState.WALLCLIMB, 0, inp.pitch)
  return true
}
