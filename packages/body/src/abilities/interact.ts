import { Buttons, type Ctx, type V3 } from '@schizo/engine'
import { type PlayerState } from '../state'
import { anySlotFor, openSlotFor } from '../shared'

/**
 * Interact (E): weapons equip to the HANDS (you want it now — Q stows it);
 * plain wearables (hat, pack) go straight onto their body slot; all else hands
 * off to its own onInteract (seats etc.). Every fitting slot full → swap: free
 * the first fit now, wear the new one when the clear lands.
 *
 * `wield` gates the equip-to-hands branch: a lean pawn (wield off) never picks
 * up a weapon it has no ability to drive — the wieldable falls through to its
 * own onInteract like any other prop.
 */
export const runInteract = (
  ctx: Ctx,
  st: PlayerState,
  eye: V3,
  fwd: V3,
  pressed: (b: number) => boolean,
  wield: boolean,
): void => {
  const { INTERACT_RANGE } = st.t
  if (pressed(Buttons.INTERACT)) {
    const hit = ctx.raycast(eye, fwd, INTERACT_RANGE, { excludeSensors: true })
    if (
      wield && hit && hit.body.wieldable() && hit.body.isDynamic() &&
      !hit.body.jointed() && !hit.body.heldByOther()
    ) {
      // Equip: the item self-seeds its draw sweep on its first onUse tick.
      st.weapon = hit.ref
      st.stowing = null // equip draws it into the hand
      st.held = null
    } else if (
      hit && hit.body.attach() !== null && hit.body.isDynamic() &&
      !hit.body.jointed() && !hit.body.heldByOther()
    ) {
      const slot = openSlotFor(hit.body, ctx.gear())
      if (slot !== null) {
        ctx.requestGear(slot, hit.ref)
        st.held = null
      } else {
        // Every fitting slot is full → swap: free the first fit now, wear
        // the new one when the clear lands. The old item drops at your feet.
        const target = anySlotFor(hit.body)
        if (target !== null) {
          ctx.requestGear(target, null)
          st.pendingWear = { slot: target, ref: hit.ref }
          st.held = null
        } else st.gearDenied = ctx.tick
      }
    } else if (hit) ctx.interact(hit.ref)
  }
}
