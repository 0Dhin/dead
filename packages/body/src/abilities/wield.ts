import {
  Buttons,
  type BodyCap,
  type Ctx,
  type ExternalBodyRef,
  type InputFrame,
  type Q4,
  type V3,
  type WielderCtx,
} from '@schizo/engine'
import { PLAYER_SLOTS, type PlayerState } from '../state'
import { beginStow, openSlotFor, pinHip } from '../shared'

/**
 * Wield + draw: delegate the equipped weapon's behavior to its own onUse
 * (pin, aim, draw, fire, toss). The pawn owns the wielder frame, which weapon
 * (st.weapon), and — via the driver's setAnim — the WIELD/AIM anim flags; the
 * item owns how it is used. Q stows into the first fitting slot; Q/aim with
 * empty hands draws a stowed wieldable back out.
 *
 * Returns `aiming` (the driver folds it into the anim-flags call).
 */
export const runWield = (
  ctx: Ctx,
  st: PlayerState,
  body: BodyCap,
  inp: InputFrame,
  pressed: (b: number) => boolean,
  look: Q4,
  fwd: V3,
  yawQ: Q4,
  eye: V3,
  crouched: boolean,
): boolean => {
  const { STOW_TIMEOUT_TICKS, TOSS_DRAW_LOCK_TICKS } = st.t
  let aiming = false
  const gun = st.weapon ? ctx.body(st.weapon) : null
  if (st.weapon && !gun) {
    st.weapon = null // weapon despawned under us
    st.stowing = null
    st.stowRef = null
  }
  if (gun && st.weapon) {
    const wantAim = (inp.buttons & Buttons.AIM) !== 0
    // A swap (stowRef set) stows the OLD weapon in the background; the NEW
    // weapon should run onUse normally, so treat stowing as transparent.
    const stowingActive = st.stowing !== null && st.stowRef === null
    if (stowingActive) {
      // Plain Q-holster stow in flight: hold the transitional pin at the
      // target slot until ctx.gear() confirms, then the engine's gear pin
      // owns the item and the hands are free. A silent hub reject would
      // soft-lock the weapon, so a deadline reverts to the hand.
      if (ctx.gear()[st.stowing!] === st.weapon.entityId) {
        st.lastGearSlot = st.stowing!
        st.stowing = null
        st.weapon = null
      } else if (ctx.tick - st.stowT > STOW_TIMEOUT_TICKS) {
        st.stowing = null
        st.gearDenied = ctx.tick
      } else {
        pinHip(gun, body.position(), yawQ, body.velocity(), true, PLAYER_SLOTS[st.stowing!]?.anchor)
      }
    } else {
      // Swap stow confirm check (stowedOrPinned in traversal also handles it)
      if (st.stowing !== null && st.stowRef !== null) {
        const stowEntityId = st.stowRef
        if (ctx.gear()[st.stowing] === stowEntityId) {
          st.lastGearSlot = st.stowing
          st.stowing = null
          st.stowRef = null
        } else if (ctx.tick - st.stowT > STOW_TIMEOUT_TICKS) {
          st.stowing = null
          st.stowRef = null
          st.gearDenied = ctx.tick
        }
      }
      // Q stows into the first open slot that FITS the weapon (a pistol
      // takes a hip; the rifle only ever the back sling). Nothing fitting
      // free → it stays in hand and the HUD gets a "no fitting slot" beat.
      if (pressed(Buttons.HOLSTER)) {
        const slot = openSlotFor(gun, ctx.gear())
        if (slot !== null) {
          st.stowing = slot
          st.stowRef = null // plain holster — st.weapon IS the item being stowed
          st.stowT = ctx.tick
          beginStow(ctx, st, slot, { pos: body.position(), yaw: yawQ, vel: body.velocity() })
        } else st.gearDenied = ctx.tick
      }
      if (st.stowing === null) {
        aiming = wantAim
        const drop = pressed(Buttons.THROW)
        const wc: WielderCtx = {
          eye,
          fwd,
          look,
          bodyPos: body.position(),
          yaw: yawQ,
          vel: body.velocity(),
          crouched,
          wielder: ctx.id,
          use: (inp.buttons & Buttons.GRAB) !== 0,
          aim: aiming,
          drop,
          light: pressed(Buttons.LIGHT),
          // EDGE, not level — the item starts a countdown off this, and a
          // level would restart it every tick for as long as a finger rests
          // on the key. Same shape as LIGHT, and the same bug the slot digit
          // had before it was edge-detected (ADR 0021's review pass).
          reload: pressed(Buttons.RELOAD),
        }
        ctx.useWielded(st.weapon, wc)
        // What the item asked of the body (ADR 0089), applied under the
        // pawn's own authority. The step-in lands AFTER the movement wrote
        // this tick's velocity, so it is the last word on it and the blend
        // settles it over the next few ticks — a lunge, not a shove. The
        // guard is remembered for the damage path (`damage.ts`); it is a
        // per-tick request, so a lowered block clears it by not asking.
        if (wc.push) {
          const v = body.velocity()
          body.setVelocity([v[0] + wc.push[0], v[1] + wc.push[1], v[2] + wc.push[2]])
        }
        st.guard = wc.guard ?? 0
        // The item let go of ITSELF (ADR 0124) — a thrown weapon leaving on
        // its own trigger. Identical consequences to the press below, because
        // they are the same event: something that was in the hands no longer
        // is. Folded into one branch rather than duplicated, so the autoSkip
        // and the draw lock cannot drift apart between the two ways out.
        if (drop || wc.release === true) {
          // Remember it, or the automatic pickup below hands it straight back
          // — a drop at your feet would undo itself and there would be no way
          // to put a gun down at all (`PlayerState.autoSkip`).
          st.autoSkip = st.weapon.entityId
          st.weapon = null // the item tossed itself; back to bare hands
          // The replicated gear map is stale for ~RTT — an immediate draw
          // would "re-equip" the flying gun and reel it back to the hand.
          st.drawLockUntil = ctx.tick + TOSS_DRAW_LOCK_TICKS
        }
      }
    }
  }
  // Draw: Q (or aiming — the seamless combat move) with empty hands pulls a
  // stowed wieldable back out. Prefer the last-stowed slot, then scan. The
  // engine's gear pin holds the weapon at the slot until the clear op lands;
  // the fresh-equip draw sweep then animates it from the hip/back for free.
  if (
    st.weapon === null &&
    ctx.tick >= st.drawLockUntil &&
    (pressed(Buttons.HOLSTER) || (inp.buttons & Buttons.AIM) !== 0)
  ) {
    const worn = ctx.gear()
    const tryDraw = (slot: string): boolean => {
      const id = worn[slot]
      if (id === undefined) return false
      const ref: ExternalBodyRef = { entityId: id, part: 'body' } // gear items are single-part 'body' by convention
      if (!ctx.body(ref)?.wieldable()) return false
      ctx.requestGear(slot, null)
      st.weapon = ref
      st.lastGearSlot = slot
      return true
    }
    if (!(st.lastGearSlot !== null && tryDraw(st.lastGearSlot))) {
      for (const slot of Object.keys(PLAYER_SLOTS)) if (tryDraw(slot)) break
    }
  }
  return aiming
}
