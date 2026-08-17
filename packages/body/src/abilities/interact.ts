import { Buttons, type BodyCap, type Ctx, type Q4, type V3 } from '@schizo/engine'
import { type PlayerState } from '../state'
import { anySlotFor, nearestLoosePickup, openSlotFor, takeIntoHands } from '../shared'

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
  if (!hit) {
    assist(ctx, st, fwd, wield, body, yawQ)
    return
  }
  const free = hit.body.isDynamic() && !hit.body.jointed() && !hit.body.heldByOther()

  if (wield && hit.body.wieldable() && free) {
    // Refused only when the held weapon has nowhere to go — see
    // `takeIntoHands`. Keeping what you have beats leaving it on the ground.
    if (!takeIntoHands(ctx, st, hit.ref, { pos: body.position(), yaw: yawQ, vel: body.velocity() })) return
    return
  }

  // The ray found SCENERY — the floor, a wall, a crate. That is not a reason to
  // do nothing: a weapon lying flat is six centimetres of silhouette, and the
  // aim window on a dropped pistol measures 1.1° WIDE at two metres, so the
  // common miss is looking a hair past the thing you are standing over.
  if (!hit.body.wieldable() && hit.body.attach() === null && !hit.body.interactable()) {
    assist(ctx, st, fwd, wield, body, yawQ)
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

/**
 * The ray came back with scenery. Take the nearest loose weapon roughly in
 * front of you instead, if there is one within arm's reach of where you are
 * STANDING — a pickup radius is about your feet, not your crosshair.
 *
 * Only reached when the ray had no answer, so nothing here can ever take
 * precedence over what the player was actually looking at.
 */
const assist = (
  ctx: Ctx, st: PlayerState, fwd: V3, wield: boolean, body: BodyCap, yawQ: Q4,
): void => {
  if (!wield) return
  const { PICKUP_ASSIST_RANGE, PICKUP_ASSIST_DOT } = st.t
  const pos = body.position()
  // No `skip`: the memory that stops an automatic pickup re-taking what you
  // just put down has no business overriding you pressing the key.
  const ref = nearestLoosePickup(ctx, pos, PICKUP_ASSIST_RANGE, null, {
    fwd,
    minDot: PICKUP_ASSIST_DOT,
  })
  if (ref) takeIntoHands(ctx, st, ref, { pos, yaw: yawQ, vel: body.velocity() })
}
