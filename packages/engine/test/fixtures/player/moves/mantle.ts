import { AnimState, smoothstep, type BodyCap, type Ctx, type InputFrame, type V3 } from '@schizo/engine'
import { VAULT_PLANT } from '../tuning'
import { type PlayerState } from '../state'
import { stowedOrPinned } from '../shared'

/**
 * Mantle/vault PLAYBACK: the scripted curve owns the body until it lands.
 * Both paths have WEIGHT: the climb's rise leads and overshoots a touch
 * before settling onto the feet; the vault arcs over the crest tied to the
 * HORIZONTAL crossing (4·px(1-px)) so the body stays low at the near-side
 * hand plant and only rises as it passes over the object — the hand can
 * reach the top to plant. Both hand real exit velocity back, so the motion
 * flows into the next stride.
 *
 * Returns true when it owns this tick (the driver runs the epilogue + returns).
 */
export const driveMantle = (ctx: Ctx, st: PlayerState, body: BodyCap, inp: InputFrame): boolean => {
  if (!st.mantle) return false
  const m = st.mantle
  m.t++
  const p = Math.min(1, m.t / m.dur)
  let pos: V3
  if (m.kind === 'vault') {
    // Dwell low at the near side while the hand plants, then swing over: the
    // horizontal (and the arc with it) only start after VAULT_PLANT.
    const px = smoothstep(Math.max(0, (p - VAULT_PLANT) / (1 - VAULT_PLANT)))
    const arc = m.hump * 4 * px * (1 - px) // arc tracks the crossing → low at the plant, rises over the crest
    pos = [
      m.from[0] + (m.to[0] - m.from[0]) * px,
      m.from[1] + (m.to[1] - m.from[1]) * px + arc,
      m.from[2] + (m.to[2] - m.from[2]) * px,
    ]
  } else {
    const py = smoothstep(Math.min(1, p * 1.5))
    const pxz = smoothstep(Math.max(0, (p - 0.15) / 0.85))
    const q = Math.min(1, Math.max(0, (p - 0.3) / 0.7))
    const overshoot = 0.07 * 4 * q * (1 - q)
    pos = [
      m.from[0] + (m.to[0] - m.from[0]) * pxz,
      m.from[1] + (m.to[1] - m.from[1]) * py + overshoot,
      m.from[2] + (m.to[2] - m.from[2]) * pxz,
    ]
  }
  body.setPosition(pos)
  body.setVelocity([0, 0, 0])
  stowedOrPinned(ctx, st, pos, body.rotation(), [0, 0, 0])
  if (p >= 1) {
    st.mantle = null
    body.setVelocity(m.exit)
  }
  ctx.setAnim(m.kind === 'vault' ? AnimState.VAULT : AnimState.MANTLE, 0, inp.pitch)
  return true
}
