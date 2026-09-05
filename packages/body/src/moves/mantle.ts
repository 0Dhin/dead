import { AnimState, smoothstep, type BodyCap, type Ctx, type InputFrame, type V3 } from '@schizo/engine'
import { type PlayerState } from '../state'
import { stowedOrPinned } from '../shared'

/**
 * THE CLIMB'S SHAPE (ADR 0112) — three beats, the ones the rig's own beats
 * are cut to (`states/hang.ts` keys them off the height this produces):
 *
 *  · PULL, to `MANTLE_PULL`: the body rises until the chest is at the lip and
 *    goes nowhere else — a haul is vertical.
 *  · CREST, to `MANTLE_STAND`: the hips come up over the lip AND in over the
 *    top together, which is the fold a body makes over an edge.
 *  · STAND: the last of the rise as the body steps up onto its lead foot, the
 *    rest of the way in, with a small overshoot that settles onto the feet.
 *
 * It used to rise the whole way first — done by two thirds of the clock —
 * and slide in afterwards: an elevator, then a conveyor.
 */
const MANTLE_PULL = 0.38
const MANTLE_STAND = 0.7
/** Shares of the height: the pull brings the chest to the lip (the body
 *  centre from a full arm under it to a forearm under it), the crest brings
 *  the hips over, and the stand is the step-up. */
const PULL_RISE = 0.45
const CREST_RISE = 0.53
/**
 * …and of the way in. Small through the crest, and it cannot be otherwise:
 * the capsule is a collider, and it may only cross the face once its bottom
 * clears the top. The old curve slid in at height for the same reason; what
 * changed is that the crest now RISES to standing height while the rig folds
 * the chest forward over the hands, and the stand walks the body in over its
 * hooked foot — the hips arrive last, which is the order a step-up happens in.
 */
const CREST_IN = 0.18
/** Metres the step-up overshoots the standing height, mid-stand, before
 *  settling — a body that hauled itself up arrives with a little too much. */
const OVERSHOOT = 0.05

/**
 * Mantle/vault PLAYBACK: the scripted curve owns the body until it lands.
 * Both paths have WEIGHT: the climb's beats above; the vault arcs over the
 * crest tied to the HORIZONTAL crossing (4·px(1-px)) so the body stays low at
 * the near-side hand plant and only rises as it passes over the object — the
 * hand can reach the top to plant. Both hand real exit velocity back, so the
 * motion flows into the next stride.
 *
 * Returns true when it owns this tick (the driver runs the epilogue + returns).
 */
export const driveMantle = (ctx: Ctx, st: PlayerState, body: BodyCap, inp: InputFrame): boolean => {
  const { VAULT_PLANT } = st.t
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
    const unit = (v: number): number => Math.min(1, Math.max(0, v))
    const pull = smoothstep(unit(p / MANTLE_PULL))
    const crest = smoothstep(unit((p - MANTLE_PULL) / (MANTLE_STAND - MANTLE_PULL)))
    const stand = smoothstep(unit((p - MANTLE_STAND) / (1 - MANTLE_STAND)))
    const py = PULL_RISE * pull + CREST_RISE * crest + (1 - PULL_RISE - CREST_RISE) * stand
    const pxz = CREST_IN * crest + (1 - CREST_IN) * stand
    const q = unit((p - MANTLE_STAND) / (1 - MANTLE_STAND))
    const overshoot = OVERSHOOT * 4 * q * (1 - q)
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
