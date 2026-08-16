import { Buttons, type BodyCap, type Ctx, type Q4, type V3 } from '@schizo/engine'
import { type PlayerState } from '../state'
import { anySlotFor, openSlotFor, takeIntoHands } from '../shared'

/**
 * Interact (E): weapons go to the HANDS, plain wearables go straight onto their
 * body slot, everything else hands off to its own onInteract (seats etc.).
 *
 * **Picking up a second weapon HOLSTERS the first**, which is the whole of what
 * this used to get wrong. It assigned `st.weapon = hit.ref` and stopped there —
 * no gear op, no pin — so the gun already in your hands simply stopped being
 * pinned and fell on the floor behind you. Walking over a rifle while carrying
 * a pistol cost you the pistol, silently, and the only way to notice was to go
 * looking for it. `takeIntoHands` is the shared path now, so E, a slot digit
 * and a draw all put something in your hands the same way.
 *
 * `wield` gates the equip branch: a lean pawn (wield off) never picks up a
 * weapon it has no ability to drive — the wieldable falls through to its own
 * onInteract like any other prop.
 */
export const runInteract = (
  ctx: Ctx,
  st: PlayerState,
  eye: V3,
  fwd: V3,
  pressed: (b: number) => boolean,
  wield: boolean,
  body: BodyCap,
  yawQ: Q4,
): void => {
  const { INTERACT_RANGE } = st.t
  if (!pressed(Buttons.INTERACT)) return
  const hit = ctx.raycast(eye, fwd, INTERACT_RANGE, { excludeSensors: true })
  if (!hit) return
  const free = hit.body.isDynamic() && !hit.body.jointed() && !hit.body.heldByOther()

  if (wield && hit.body.wieldable() && free) {
    // Refused only when the held weapon has nowhere to go — see
    // `takeIntoHands`. Keeping what you have beats leaving it on the ground.
    if (!takeIntoHands(ctx, st, hit.ref, { pos: body.position(), yaw: yawQ, vel: body.velocity() })) return
    return
  }

  if (hit.body.attach() !== null && free) {
    const slot = openSlotFor(hit.body, ctx.gear())
    if (slot !== null) {
      ctx.requestGear(slot, hit.ref)
      st.held = null
      return
    }
    // Every fitting slot is full → swap: free the first fit now, wear the new
    // one when the clear lands. The old item drops at your feet — which is the
    // right answer for a HAT and the wrong one for a weapon, which is why
    // wieldables take the branch above instead.
    const target = anySlotFor(hit.body)
    if (target !== null) {
      ctx.requestGear(target, null)
      st.pendingWear = { slot: target, ref: hit.ref }
      st.held = null
    } else st.gearDenied = ctx.tick
    return
  }

  ctx.interact(hit.ref)
}
