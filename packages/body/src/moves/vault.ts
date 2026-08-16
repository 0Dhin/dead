import {
  AnimState,
  Buttons,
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
 * Vault: SPRINTING (BOOST held) into a waist-high static obstacle steps up
 * over it — a run-only move, so just walking into things bumps them instead of
 * auto-traversing. The window sits below the hang catch window; taller faces
 * refuse naturally (the top probe starts inside them and reports
 * out-of-window). Reads the pipeline's grounded/crouched/v/yawQ by value.
 *
 * Returns true when a vault/step-up curve is armed (owns the tick); false to
 * fall through to the step-up + engage checks.
 */
export const driveVaultEngage = (
  ctx: Ctx,
  st: PlayerState,
  body: BodyCap,
  inp: InputFrame,
  yawQ: Q4,
  v: V3,
  grounded: boolean,
  crouched: boolean,
): boolean => {
  const {
    CAPSULE_HALF,
    MANTLE_CLEAR,
    MANTLE_IN,
    VAULT_ARC,
    VAULT_MAX,
    VAULT_MIN,
    VAULT_MIN_SPEED,
    VAULT_TICKS,
  } = st.t
  if (
    grounded && !crouched && (inp.buttons & Buttons.BOOST) !== 0 &&
    (inp.buttons & Buttons.AIM) === 0 && inp.move[2] < -0.5
  ) {
    const pos = body.position()
    const feetY = pos[1] - CAPSULE_HALF
    const fwdH = qRotate(yawQ, [0, 0, -1])
    const vFwd = v[0] * fwdH[0] + v[2] * fwdH[2]
    if (vFwd >= VAULT_MIN_SPEED) {
      const wall = ctx.raycast([pos[0], feetY + 0.75, pos[2]], fwdH, 0.7, { excludeSensors: true })
      if (wall && !wall.body.isDynamic() && Math.abs(wall.normal[1]) < 0.35) {
        const top = ctx.raycast(
          [wall.point[0] + fwdH[0] * 0.15, feetY + VAULT_MAX + 0.15, wall.point[2] + fwdH[2] * 0.15],
          [0, -1, 0], VAULT_MAX - VAULT_MIN + 0.3, { excludeSensors: true },
        )
        if (top && !top.body.isDynamic() && top.normal[1] > 0.75) {
          const rel = top.point[1] - feetY
          if (rel >= VAULT_MIN && rel <= VAULT_MAX) {
            const topY = top.point[1]
            // Deep surface (a platform) → step ONTO it. Thin obstacle
            // with ground beyond → speed-vault OVER, keeping the run.
            const cont = ctx.raycast(
              [wall.point[0] + fwdH[0] * 1.1, topY + 0.3, wall.point[2] + fwdH[2] * 1.1],
              [0, -1, 0], 0.55, { excludeSensors: true },
            )
            const beyond = cont
              ? null
              : ctx.raycast(
                  [wall.point[0] + fwdH[0] * 1.35, topY + 0.3, wall.point[2] + fwdH[2] * 1.35],
                  [0, -1, 0], topY + 1.0 - feetY, { excludeSensors: true },
                )
            if (beyond && !beyond.body.isDynamic() && beyond.normal[1] > 0.75) {
              // Over: crest the capsule just above the top, land beyond.
              const to: V3 = [wall.point[0] + fwdH[0] * 1.35, beyond.point[1] + CAPSULE_HALF + MANTLE_CLEAR, wall.point[2] + fwdH[2] * 1.35]
              const crest = ctx.raycast(
                [wall.point[0] + fwdH[0] * 0.35, topY + 0.05, wall.point[2] + fwdH[2] * 0.35],
                [0, 1, 0], 1.85, { excludeSensors: true },
              )
              if (!crest) {
                const hump = Math.max(0, topY + VAULT_ARC - (pos[1] + to[1]) / 2)
                const keep = Math.max(3, vFwd * 0.85)
                st.mantle = {
                  from: pos, to, t: 0, dur: VAULT_TICKS,
                  kind: 'vault', exit: [fwdH[0] * keep, 0, fwdH[2] * keep], hump,
                }
                st.held = null // the hands are planting on the obstacle, not carrying
                autoStow(ctx, st, { pos, yaw: yawQ, vel: [0, 0, 0] })
                stowedOrPinned(ctx, st, pos, yawQ, [0, 0, 0]) // pin the entry tick (see the catch)
                ctx.setAnim(AnimState.VAULT, 0, inp.pitch)
                return true
              }
            }
            // Onto: the classic step-up, exiting with most of the run.
            const to: V3 = [wall.point[0] + fwdH[0] * MANTLE_IN, topY + CAPSULE_HALF + MANTLE_CLEAR, wall.point[2] + fwdH[2] * MANTLE_IN]
            const room = ctx.raycast([to[0], topY + 0.05, to[2]], [0, 1, 0], 1.85, { excludeSensors: true })
            if (!room) {
              const keep = Math.min(vFwd * 0.7, 4.5)
              st.mantle = {
                from: pos, to, t: 0, dur: VAULT_TICKS,
                kind: 'mantle', exit: [fwdH[0] * keep, 0, fwdH[2] * keep], hump: 0,
              }
              st.held = null // the hands are planting on the obstacle, not carrying
              autoStow(ctx, st, { pos, yaw: yawQ, vel: [0, 0, 0] })
              stowedOrPinned(ctx, st, pos, yawQ, [0, 0, 0]) // pin the entry tick (see the catch)
              ctx.setAnim(AnimState.MANTLE, 0, inp.pitch)
              return true
            }
          }
        }
      }
    }
  }
  return false
}
