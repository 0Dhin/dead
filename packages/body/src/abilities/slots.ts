import { Buttons, type Ctx, type ExternalBodyRef, type InputFrame } from '@schizo/engine'
import { PLAYER_SLOTS, type PlayerState } from '../state'
import { beginStow, slotAccepts, takeIntoHands, type WieldFrame } from '../shared'

/**
 * The item verbs that were missing (ADR 0021): pick a SPECIFIC slot, and put a
 * thing DOWN.
 *
 * What the pawn could do before this file: equip whatever the interact ray
 * happened to hit, stow it, and draw back whatever the scan found first. What
 * it could not do, at all:
 *
 *  · **choose.** With a pistol on the hip and a rifle on the sling, `holster`
 *    takes `lastGearSlot` or the first key in `PLAYER_SLOTS` — so the player
 *    got whichever the object order handed them and had no way to ask again.
 *  · **take something off.** `requestGear(slot, null)` existed and nothing
 *    called it. A hat went on and stayed on for the rest of the session.
 *  · **set something down.** The only way to part with a weapon was to THROW
 *    it, which is a very different sentence.
 *
 * ── One verb, because they are one idea ───────────────────────────────────
 *
 * A slot press means **"that slot ↔ my hands"**, and every case falls out of
 * the same rule rather than needing its own:
 *
 *   hands empty            → draw it (or take the worn thing off into them)
 *   holding that slot's    → put it back
 *   holding something else → swap: the held thing goes where it fits, the
 *                            asked-for one comes out
 *
 * The alternative — separate draw / stow / take-off verbs — is three keys and
 * three rules for what a player experiences as one gesture, and it is how you
 * end up with a hat you cannot remove.
 *
 * ── Why `slot` is a scalar and not bits ──────────────────────────────────
 *
 * `InputFrame.slot` carries a NUMBER: `1..n` for a named slot, `-1` for "the
 * next occupied one" (the shape a pad needs, having no digit row and no button
 * to spare). A bit per slot would cost one bit per slot and still not reach
 * the n+1th, which is the same argument `reach` already made for itself.
 */

/** Ticks after a deliberate drop before `runWield`'s draw may fire again.
 *  Without it the same frame's held AIM re-draws what you just set down and
 *  the item looks glued to your hand. */
const DRAW_LOCK_TICKS = 20

/** Slot order for `InputFrame.slot`. The digit row's meaning, and stable: it
 *  is `PLAYER_SLOTS`' own key order, so slot 1 is whatever the body model
 *  declares first rather than whatever a second list happened to say. */
const SLOT_ORDER = Object.keys(PLAYER_SLOTS)

/** Gear items are single-part `body` by convention (the same assumption
 *  `runWield`'s draw makes). */
const refOf = (id: number): ExternalBodyRef => ({ entityId: id, part: 'body' })

/**
 * Resolve the frame's slot request to a slot name, or null.
 *
 * `-1` cycles to the next OCCUPIED slot after the one in hand, so a pad's
 * single button walks the belt instead of stopping on the first empty loop.
 * Resolved here rather than on the client because only the sim knows what is
 * actually worn — a replica that guessed would disagree with the hub the
 * first time a pickup was in flight.
 */
const slotFor = (ctx: Ctx, st: PlayerState, want: number): string | null => {
  const worn = ctx.gear()
  if (want > 0) return SLOT_ORDER[want - 1] ?? null
  if (want !== -1) return null
  const from = st.lastGearSlot === null ? -1 : SLOT_ORDER.indexOf(st.lastGearSlot)
  for (let i = 1; i <= SLOT_ORDER.length; i++) {
    const name = SLOT_ORDER[(from + i + SLOT_ORDER.length) % SLOT_ORDER.length]
    if (worn[name] !== undefined) return name
  }
  return null
}

/**
 * Slot select and drop. Runs before the wield block so a slot press that draws
 * a weapon is wielded on the same tick it was asked for.
 */
export const runSlots = (
  ctx: Ctx,
  st: PlayerState,
  inp: InputFrame,
  pressed: (b: number) => boolean,
  f: WieldFrame,
): void => {
  // --- DROP: put down what is in your hands, gently. The long-press half of
  //     the stow verb (ADR 0021), so the tap is always the recoverable one —
  //     a player reaching for "put this away" who holds a beat too long has
  //     set it at their feet, not thrown it into the dark.
  if (pressed(Buttons.DROP)) {
    if (st.weapon !== null) {
      // Releasing the pin IS the drop: the item is a dynamic body that the
      // pawn was holding in place every tick, so it simply falls where the
      // hand was. No op, and therefore nothing to desync.
      //
      // Remember WHAT was put down, or the automatic pickup hands it straight
      // back and there is no way to set a gun on the floor at all — which is
      // the whole point of the long press (`PlayerState.autoSkip`). This is the
      // second of two drop paths; the toss in `runWield` is the other, and
      // missing this one is exactly what `items.test.ts` caught.
      st.autoSkip = st.weapon.entityId
      st.weapon = null
      st.stowing = null
      st.drawLockUntil = ctx.tick + DRAW_LOCK_TICKS
      return
    }
    if (st.held !== null) {
      st.held = null
      return
    }
  }

  // EDGE-DETECTED, exactly as the LIGHT and HOLSTER bits are, and for exactly
  // the same reason: the wire carries a LEVEL rather than an event (a
  // one-frame pulse can be missed when the hub steps between two client
  // frames), so a held digit arrives every single tick. Read as a level this
  // draws on one tick and stows on the next — the item is in hand by then, so
  // the toggle branch below fires — and oscillates at 60 Hz for as long as a
  // finger rests on the key.
  const want = Math.trunc(inp.slot)
  const fresh = want !== 0 && want !== st.prevSlot
  st.prevSlot = want
  if (!fresh) return
  const slot = slotFor(ctx, st, want)
  if (slot === null) return
  const inSlot = ctx.gear()[slot]

  // AN EMPTY SLOT IS THE OTHER HALF OF THE TOGGLE: put what is in your hands
  // there. This is also what "press the slot you are already holding" means —
  // the item came OUT of that slot, so the slot is empty — which is why there
  // is no separate branch for it. A slot that does not take the item refuses
  // and says so rather than silently choosing a different one; the player
  // named a slot.
  if (inSlot === undefined) {
    if (st.weapon === null) return
    if (!slotAccepts(slot, ctx.body(st.weapon))) {
      st.gearDenied = ctx.tick
      return
    }
    st.stowing = slot
    st.stowRef = null // plain holster — st.weapon IS the item going in
    st.stowT = ctx.tick
    beginStow(ctx, st, slot, f)
    return
  }

  const ref = refOf(inSlot)
  const cap = ctx.body(ref)
  if (cap === null) return

  // A WIELDABLE comes into the hands — through the same path E and a draw use,
  // so a swap cannot behave differently from a pick-up. It refuses when the
  // held weapon has nowhere to go, rather than dropping it: losing a weapon to
  // a keypress is never the right answer to "give me the other one".
  if (cap.wieldable() && !takeIntoHands(ctx, st, ref, f)) return
  // …and anything else (a hat, a pack) comes OFF into them, which is the same
  // gesture and the only way to take worn gear off at all.
  ctx.requestGear(slot, null)
  st.lastGearSlot = slot
}
