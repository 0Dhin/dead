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

/**
 * Wall-run (active): re-probe the face every tick — it may drift gently
 * (curved walls) but a corner, the wall's end, landing, timeout, or steering
 * away all release. Space kicks off, Ctrl drops.
 *
 * Returns true when it OWNS this tick (kick / drop / run — the driver runs the
 * epilogue + returns); false when the run LEAVES and the walk pipeline should
 * pick this tick up mid-air (leave() already updated st).
 */
export const driveWallrunActive = (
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
    COYOTE_TICKS,
    FALL_GRAVITY_MULT,
    GRAVITY,
    WALLRUN_ATTACH,
    WALLRUN_COOLDOWN,
    WALLRUN_FADE,
    WALLRUN_GAP,
    WALLRUN_GRAVITY,
    WALLRUN_KICK_KEEP,
    WALLRUN_KICK_OUT,
    WALLRUN_KICK_STEER,
    WALLRUN_KICK_UP,
    WALLRUN_RELEASE,
    WALLRUN_SNAP,
    WALLRUN_SNAP_MAX,
    WALLRUN_TICKS,
    WALLRUN_TURN_COS,
  } = st.t
  if (!st.wallrun) return false
  const wr = st.wallrun
  const pos = body.position()
  const face = ctx.raycast(pos, [-wr.n[0], 0, -wr.n[2]], WALLRUN_ATTACH + 0.25, { excludeSensors: true })
  let n: V3 | null = null
  let gap = 0
  if (face && !face.body.isDynamic() && Math.abs(face.normal[1]) < 0.35) {
    const nl = Math.sqrt(face.normal[0] * face.normal[0] + face.normal[2] * face.normal[2])
    if (nl > 0.5) {
      const cand: V3 = [face.normal[0] / nl, 0, face.normal[2] / nl]
      if (cand[0] * wr.n[0] + cand[2] * wr.n[2] >= WALLRUN_TURN_COS) {
        n = cand
        gap = face.distance
      }
    }
  }
  wr.t++
  // Camera-relative input pointing OFF the wall steers you off it.
  const aw = qRotate(yawQ, [inp.move[0], 0, inp.move[2]])
  const release = aw[0] * wr.n[0] + aw[2] * wr.n[2] > WALLRUN_RELEASE
  const leave = (): void => {
    st.wallrun = null
    st.wallrunCd = WALLRUN_COOLDOWN
    st.wallrunCdN = wr.n
    st.coyote = COYOTE_TICKS // running off a wall's end still deserves a jump
    st.fell = true // …but it is a fall from its first tick unless the kick below says otherwise
  }
  if (n && pressed(Buttons.JUMP)) {
    // Kick off: away + up + carried tangent speed, steered toward the
    // look so the exit is aimable mid-run — but never back INTO the wall.
    const tan: V3 = [-n[2] * wr.side, 0, n[0] * wr.side]
    const keep = wr.speed * WALLRUN_KICK_KEEP
    let kx = tan[0] * keep + n[0] * WALLRUN_KICK_OUT
    let kz = tan[2] * keep + n[2] * WALLRUN_KICK_OUT
    const f = qRotate(yawQ, [0, 0, -1])
    const fl = Math.sqrt(f[0] * f[0] + f[2] * f[2])
    if (fl > 0.3) {
      const kl = Math.sqrt(kx * kx + kz * kz)
      kx += ((f[0] / fl) * kl - kx) * WALLRUN_KICK_STEER
      kz += ((f[2] / fl) * kl - kz) * WALLRUN_KICK_STEER
      const away = kx * n[0] + kz * n[2]
      const minAway = WALLRUN_KICK_OUT * 0.6
      if (away < minAway) {
        kx += n[0] * (minAway - away)
        kz += n[2] * (minAway - away)
      }
    }
    leave()
    // A kick off a wall IS a leap (ADR 0109): without this the rig drew the
    // jump's ascent for the coyote window and then the FALL's dive — legs
    // snapping into a plunge a few ticks after a push-off.
    st.leapt = true
    body.setVelocity([kx, WALLRUN_KICK_UP, kz])
    ctx.setAnim(AnimState.NORMAL, 0, inp.pitch)
    return true
  }
  if (n && pressed(Buttons.CROUCH)) {
    // Drop: shed the run and fall. Consumed HERE so the same press
    // doesn't also flip the crouch toggle on the way down.
    leave()
    body.setVelocity([v[0] * 0.5, Math.min(v[1], 0), v[2] * 0.5])
    ctx.setAnim(AnimState.NORMAL, 0, inp.pitch)
    return true
  }
  if (!n || grounded || release || wr.t > WALLRUN_TICKS + WALLRUN_FADE) {
    leave() // fall through — normal movement picks this tick up mid-air
    return false
  } else {
    wr.n = n
    const tan: V3 = [-n[2] * wr.side, 0, n[0] * wr.side]
    // Reduced gravity while stuck; past WALLRUN_TICKS it fades back in
    // and the run droops off the wall on its own.
    const over = wr.t - WALLRUN_TICKS
    const g = over <= 0
      ? WALLRUN_GRAVITY
      : WALLRUN_GRAVITY + (FALL_GRAVITY_MULT - WALLRUN_GRAVITY) * (over / WALLRUN_FADE)
    // Soft gap spring: lean into the face just enough to keep contact —
    // never a kinematic pin (corners and odd geometry stay safe).
    const pull = clamp((gap - WALLRUN_GAP) * WALLRUN_SNAP, -WALLRUN_SNAP_MAX, WALLRUN_SNAP_MAX)
    const rv: V3 = [
      tan[0] * wr.speed - n[0] * pull,
      v[1] - GRAVITY * g * DT,
      tan[2] * wr.speed - n[2] * pull,
    ]
    body.setVelocity(rv)
    // The body faces the RUN, not the camera — free look, and remote
    // replicas read the facing straight off the body stream.
    const runQ = yawFacingWall([-tan[0], 0, -tan[2]])
    body.setRotation(runQ)
    stowedOrPinned(ctx, st, pos, runQ, rv)
    ctx.setAnim(AnimState.WALLRUN, wr.side < 0 ? AnimFlags.WALLRUN_L : 0, inp.pitch)
    return true
  }
}

/**
 * Wall-run engage: airborne with real speed, a tall static face beside us,
 * moving mostly ALONG it, well off the ground, and not a face we just left.
 * Probes run perpendicular to TRAVEL (not look), so free-look can't detach a
 * run; two heights reject rails/half-walls. Re-samples the body's own velocity
 * and position (verbatim from the walk pipeline — no threaded operands).
 *
 * Returns true when it engages (owns the tick); false to fall through.
 */
export const driveWallrunEngage = (ctx: Ctx, st: PlayerState, body: BodyCap, inp: InputFrame): boolean => {
  const {
    CAPSULE_HALF,
    CATCH_MAX_FALL,
    SPRINT_SPEED,
    WALLRUN_ALIGN,
    WALLRUN_ATTACH,
    WALLRUN_LIFT,
    WALLRUN_MIN_CLEAR,
    WALLRUN_MIN_SPEED,
    WALLRUN_SAME_COS,
  } = st.t
  const vw = body.velocity()
  const hs = Math.sqrt(vw[0] * vw[0] + vw[2] * vw[2])
  if (hs >= WALLRUN_MIN_SPEED && vw[1] > -CATCH_MAX_FALL) {
    const pos = body.position()
    const clear =
      ctx.raycast(pos, [0, -1, 0], CAPSULE_HALF + WALLRUN_MIN_CLEAR, { excludeSensors: true }) === null
    if (clear) {
      const dx = vw[0] / hs
      const dz = vw[2] / hs
      for (const side of [1, -1] as const) {
        const sd: V3 = [-dz * side, 0, dx * side] // +1 probes right of travel
        const lo = ctx.raycast(pos, sd, WALLRUN_ATTACH, { excludeSensors: true })
        if (!lo || lo.body.isDynamic() || Math.abs(lo.normal[1]) > 0.35) continue
        const hi = ctx.raycast([pos[0], pos[1] + 0.55, pos[2]], sd, WALLRUN_ATTACH + 0.1, { excludeSensors: true })
        if (!hi || hi.body.isDynamic() || Math.abs(hi.normal[1]) > 0.35) continue
        const nl = Math.sqrt(lo.normal[0] * lo.normal[0] + lo.normal[2] * lo.normal[2])
        if (nl < 0.5) continue
        const n: V3 = [lo.normal[0] / nl, 0, lo.normal[2] / nl]
        // Both probes on ONE face (not a rail edge or a corner seam).
        if (hi.normal[0] * n[0] + hi.normal[2] * n[2] < 0.9) continue
        const tan: V3 = [-n[2] * side, 0, n[0] * side]
        const along = vw[0] * tan[0] + vw[2] * tan[2]
        // Fast ALONG the face — head-on hits stay a slide, not a run.
        if (along < WALLRUN_MIN_SPEED || along < WALLRUN_ALIGN * hs) continue
        // The face we just left refuses; a different facing engages
        // immediately (wall-to-wall chains are the fun path).
        if (
          st.wallrunCd > 0 && st.wallrunCdN &&
          n[0] * st.wallrunCdN[0] + n[2] * st.wallrunCdN[2] > WALLRUN_SAME_COS
        ) continue
        st.wallrun = { n, side, t: 0, speed: Math.min(along, SPRINT_SPEED + 1), up: false }
        st.held = null // the hands are running the wall now, not carrying
        // The leap that got here is spent (ADR 0109): what leaves this wall
        // is a kick (a leap again, set there) or a droop (a FALL, with the
        // dive's legs and the peel's arms) — never the jump's own descent.
        st.leapt = false
        // …and the gun goes to its holster/sling. The wall-facing yaw is the
        // pose the pawn is about to take, so the stow pin lands where the body
        // will be rather than where it was.
        autoStow(ctx, st, { pos, yaw: yawFacingWall([-tan[0], 0, -tan[2]]), vel: body.velocity() })
        // Catching the wall LIFTS you into the run — never a downward jerk.
        const rv: V3 = [tan[0] * st.wallrun.speed, Math.max(vw[1], WALLRUN_LIFT), tan[2] * st.wallrun.speed]
        body.setVelocity(rv)
        const runQ = yawFacingWall([-tan[0], 0, -tan[2]])
        body.setRotation(runQ)
        stowedOrPinned(ctx, st, pos, runQ, rv)
        ctx.setAnim(AnimState.WALLRUN, side < 0 ? AnimFlags.WALLRUN_L : 0, inp.pitch)
        return true
      }
    }
  }
  return false
}
