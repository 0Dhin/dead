import {
  qAxisAngle,
  qMul,
  qRotate,
  scaleSlotAnchor,
  vAdd,
  type BodyCap,
  type Ctx,
  type ExternalBodyRef,
  type Q4,
  type RaycastHit,
  type V3,
} from '@schizo/engine'
import type { PawnTuning } from './tuning'
import { PLAYER_SLOTS, type PlayerState } from './state'

/** Fallback outfit palette when spawn params carry none: [shirt, pants,
 *  skin, accent]. ONE definition — the pawn def and the ragdoll def must
 *  agree, or a crash swap changes the outfit. */
export const FALLBACK_OUTFIT: number[] = [0x9aa4ad, 0x3a4046, 0xd8b08a, 0xffd166]

/** Yaw quaternion facing INTO the wall (-normal), trig-free: half-angle
 *  from the horizontal normal via exact sqrt — deterministic by design. */
export const yawFacingWall = (n: V3): Q4 => {
  const cy = Math.sqrt(Math.max(0, (1 + n[2]) / 2))
  const sy = (n[0] >= 0 ? 1 : -1) * Math.sqrt(Math.max(0, (1 - n[2]) / 2))
  return [0, sy, 0, cy]
}

/** Keep a wielded weapon riding the hip — for states that own the body
 *  (hang/mantle), where the item's own onUse pin isn't driven — or STOWED at
 *  the holster (holster=true). Anchor geometry comes from the wieldable spec
 *  (single source with onUse). */
export const pinHip = (gun: BodyCap, bodyPos: V3, yawQ: Q4, vel: V3, holster = false, anchorOverride?: V3): void => {
  const spec = gun.wieldable()
  // Stow flights override the anchor with the TARGET SLOT's — so the pin and
  // the engine's worn pin agree structurally and the confirm tick can't snap.
  // A weapon without a holster pose falls back to its CARRY pose — never to
  // [0,0,0], which is the middle of the pawn's capsule: a solid gun embedded
  // there fights the contact solver every tick of an online stow flight.
  const anchor =
    anchorOverride ?? ((holster ? spec?.holsterAnchor ?? spec?.holdAnchor : spec?.holdAnchor) ?? [0, 0, 0])
  const tilt = (holster ? spec?.holsterTilt ?? spec?.holdTilt : spec?.holdTilt) ?? 0
  gun.setPosition(vAdd(bodyPos, qRotate(yawQ, anchor)))
  gun.setRotation(qMul(yawQ, qAxisAngle([1, 0, 0], tilt)))
  gun.setVelocity(vel)
  gun.setAngvel([0, 0, 0])
}

/** Does this named slot take this item? One definition, so "where can it go"
 *  and "may it go HERE" cannot disagree. */
export const slotAccepts = (slot: string, item: BodyCap | null): boolean => {
  const att = item?.attach()
  const def = PLAYER_SLOTS[slot]
  return att !== null && att !== undefined && def !== undefined && att.fits.some((f) => def.accepts.includes(f))
}

/** First OPEN slot that accepts this item's fit tags — where Q stows it and
 *  where E puts a wearable. Iteration order = PLAYER_SLOTS declaration order,
 *  so a pistol prefers hipR, then hipL. */
export const openSlotFor = (item: BodyCap | null, worn: Readonly<Record<string, number>>): string | null => {
  for (const slot of Object.keys(PLAYER_SLOTS)) {
    if (worn[slot] === undefined && slotAccepts(slot, item)) return slot
  }
  return null
}

/** First slot that FITS regardless of occupancy — the swap target when
 *  everything fitting is full (free it, wear the new one on arrival). */
export const anySlotFor = (item: BodyCap | null): string | null => {
  const att = item?.attach()
  if (!att) return null
  for (const slot of Object.keys(PLAYER_SLOTS)) {
    if (att.fits.some((f) => PLAYER_SLOTS[slot].accepts.includes(f))) return slot
  }
  return null
}

/** The wielder's frame, for the one tick a stow needs it. */
export interface WieldFrame {
  readonly pos: V3
  readonly yaw: Q4
  readonly vel: V3
}

/**
 * PUT THE WIELDED ITEM AWAY into `slot`. The ONE place a stow begins.
 *
 * Four callers had grown their own version of this — Q in `runWield`, the slot
 * swap, the pick-up swap, and `autoStow` for traversal — and they had drifted:
 * some pinned the item at the target slot for the flight and some left it
 * loose, none of them told the item anything. Every stow now does the same
 * three things:
 *
 *  · asks the hub to gear it (the op is the truth),
 *  · pins it AT THE TARGET SLOT for the flight, so it does not sag through the
 *    round trip and the confirm tick has nothing to snap,
 *  · and TELLS THE ITEM it is being put away, which is how a lit flashlight
 *    goes out instead of surviving the holster (WielderCtx.stow).
 *
 * The caller owns `st.stowing`: `runWield` tracks the flight and can time it
 * out, while a SWAP cannot (its `st.weapon` is already the new item) and
 * accepts a fire-and-forget gear op instead. The slot was checked free and
 * fitting a moment earlier, so a reject is a hub-level anomaly rather than an
 * expected path.
 */
export const beginStow = (ctx: Ctx, st: PlayerState, slot: string, f: WieldFrame): void => {
  const ref = st.weapon
  if (ref === null) return
  ctx.requestGear(slot, ref)
  // NOTIFY FIRST, PIN LAST, and the order is load-bearing rather than tidy.
  // `stow` is optional (WielderCtx), so an item that ignores it runs its
  // ORDINARY drive on this tick — which for a weapon means pinning itself at
  // its carry pose. Pinning before the notice let that undo the slot pin, and
  // the gun spent the stow flight at the hip instead of the holster: caught by
  // golden parity as a two-rounding-step bone drift fifty ticks later, because
  // a weapon in the wrong place is a contact in the wrong place.
  ctx.useWielded(ref, {
    eye: f.pos,
    fwd: qRotate(f.yaw, [0, 0, -1]),
    look: f.yaw,
    bodyPos: f.pos,
    yaw: f.yaw,
    vel: f.vel,
    crouched: false,
    wielder: ctx.id,
    use: false,
    aim: false,
    drop: false,
    stow: true,
  })
  const gun = ctx.body(ref)
  if (gun) pinHip(gun, f.pos, f.yaw, f.vel, true, PLAYER_SLOTS[slot]?.anchor)
}

/**
 * TAKE AN ITEM INTO THE HANDS, putting away whatever is already there.
 *
 * The one path for "this is my weapon now" — E on a gun, a digit for a slot,
 * Q with empty hands. Before this, picking a second gun up simply overwrote
 * `st.weapon`: no gear op, no pin, so the one you were holding stopped being
 * pinned and FELL ON THE FLOOR. Silent, and the single most expensive thing
 * this system did — walking over a rifle while holding a pistol cost you the
 * pistol, and nothing on screen said so.
 *
 * Returns false when it refused, which happens exactly once: the held item has
 * nowhere to go. Refusing beats swapping there, because the alternative to
 * "you keep what you have" is "your weapon is on the ground behind you".
 */
export const takeIntoHands = (
  ctx: Ctx,
  st: PlayerState,
  ref: ExternalBodyRef,
  f: WieldFrame,
): boolean => {
  if (st.weapon?.entityId === ref.entityId) return false
  if (st.weapon !== null) {
    const home = openSlotFor(ctx.body(st.weapon), ctx.gear())
    if (home === null) {
      st.gearDenied = ctx.tick
      return false
    }
    // Track the OLD weapon's stow so stowedOrPinned can confirm it —
    // st.weapon is about to become the NEW item, so the confirm check
    // (ctx.gear()[slot] === weapon.entityId) would match the wrong gun.
    //
    // BOTH halves, and the missing one was the bug: every consumer of
    // `stowRef` is inside an `if (st.stowing !== null)`, so a swap that set
    // the ref without opening the flight was a ref nothing could ever clear.
    // It then outlived the swap and mismatched the NEXT plain holster —
    // `gear()[sling] === <the pistol from two presses ago>` is false forever,
    // so the confirm never landed and the rifle stayed welded to the hand.
    // `beginStow` reads `st.weapon`, which is still the OLD gun on this line,
    // so the item, the ref and the slot all agree.
    st.stowRef = st.weapon.entityId
    st.stowing = home
    st.stowT = ctx.tick
    beginStow(ctx, st, home, f)
    st.lastGearSlot = home
  }
  st.weapon = ref
  // st.stowing stays open past this line — the old weapon's gear op is in
  // flight and stowedOrPinned needs the slot to pin it at the holster anchor
  // until the confirm lands. st.stowRef tracks WHICH item is being stowed.
  st.held = null
  // Taking anything at all ends the "I put that down on purpose" memory.
  st.autoSkip = null
  return true
}

/**
 * The nearest loose weapon within `radius` of `pos` — the answer to both "E,
 * and I was not looking exactly at it" and "I walked over one with empty
 * hands".
 *
 * DETERMINISTIC by construction, which matters more than it looks: `ctx.nearby`
 * answers in broadphase order, and an auto-pickup that resolved differently on
 * two replicas would hand the same gun to two people. Candidates are ranked by
 * distance with the ENTITY ID as the tiebreak — ids are replicated and every
 * replica sorts the same pile the same way.
 *
 * `skip` is the weapon you just put down (`PlayerState.autoSkip`).
 */
export const nearestLoosePickup = (
  ctx: Ctx,
  pos: V3,
  radius: number,
  skip: number | null,
  /** Optional facing test: unit look direction + the minimum dot to accept. */
  facing?: { fwd: V3; minDot: number },
): ExternalBodyRef | null => {
  let best: ExternalBodyRef | null = null
  let bestD = Infinity
  let bestId = 0
  // LOOSE is the operative word, and a holstered weapon is not: it is a
  // dynamic body, a metre from you, and held by nobody else — so it passes
  // every other test here and gets "picked up" off your own hip. Which means
  // stowing becomes impossible, and boarding a vehicle (which stows for you)
  // puts the gun straight back in your hands. Drawing from a slot is a
  // different verb with its own key; this function is only about the floor.
  const worn = ctx.gear()
  for (const near of ctx.nearby(pos, radius)) {
    if (near.ref.entityId === skip) continue
    let isWorn = false
    for (const k in worn) if (worn[k] === near.ref.entityId) { isWorn = true; break }
    if (isWorn) continue
    const b = near.body
    if (!b.wieldable() || !b.isDynamic() || b.jointed() || b.heldByOther()) continue
    const p = b.position()
    const dx = p[0] - pos[0]
    const dy = p[1] - pos[1]
    const dz = p[2] - pos[2]
    const d2 = dx * dx + dy * dy + dz * dz
    if (facing) {
      const d = Math.sqrt(d2)
      // Straight underfoot has no meaningful direction — accept it rather than
      // ask the player to look at their own feet.
      if (d > 0.35) {
        const dot = (dx * facing.fwd[0] + dy * facing.fwd[1] + dz * facing.fwd[2]) / d
        if (dot < facing.minDot) continue
      }
    }
    if (d2 < bestD - 1e-6 || (d2 < bestD + 1e-6 && near.ref.entityId < bestId)) {
      best = near.ref
      bestD = d2
      bestId = near.ref.entityId
    }
  }
  return best
}

/**
 * EMPTY HANDS + a weapon on the floor = pick it up, no key.
 *
 * The measurement that argues for it: the interact ray asks the player to put
 * a crosshair on the target's real silhouette, and a gun lying flat is 1.1° of
 * yaw at two metres. Reaching for a key at all is the wrong shape of work for
 * "I walked over a pistol with nothing in my hands"; there is no decision to
 * make, because there is nothing to displace.
 *
 * Which is also the whole safety argument for it being automatic (ADR 0026). It
 * fires ONLY with empty hands, so it can never take a choice away — it cannot swap your
 * rifle, cannot interrupt a reload, cannot cost you anything you were holding.
 * The moment there is something to lose, the key comes back.
 */
export const runAutoPickup = (ctx: Ctx, st: PlayerState, body: BodyCap, yawQ: Q4): void => {
  const { AUTO_PICKUP_RANGE, AUTO_SKIP_CLEAR } = st.t
  // Zero turns it off — a world that wants every pickup to be a decision sets
  // it there, and `golden-parity` sets it there so its comparison stays a claim
  // about the POSE pipeline rather than about pawn behaviour the frozen fixture
  // predates.
  if (AUTO_PICKUP_RANGE <= 0) return
  if (st.weapon !== null || st.stowing !== null) return
  const pos = body.position()
  // Forget the weapon you put down once you have walked away from it — this is
  // what makes a deliberate drop stick while you stand over it, and stop being
  // sticky the moment you have actually left.
  if (st.autoSkip !== null) {
    const dropped = ctx.body({ entityId: st.autoSkip, part: 'body' })
    if (!dropped) st.autoSkip = null
    else {
      const p = dropped.position()
      const dx = p[0] - pos[0]
      const dy = p[1] - pos[1]
      const dz = p[2] - pos[2]
      // HYSTERESIS, and it is not a nicety. Clearing the memory at the same
      // radius that re-takes the weapon means one step past the line re-arms
      // it and the next step back takes it — which is what a backpedal away
      // from a dropped gun actually looks like tick by tick, and it walked the
      // gun back into the hand while the player was leaving. You have to get
      // properly clear, not just technically clear.
      const clear = AUTO_PICKUP_RANGE * AUTO_SKIP_CLEAR
      if (dx * dx + dy * dy + dz * dz > clear * clear) st.autoSkip = null
    }
  }
  const ref = nearestLoosePickup(ctx, pos, AUTO_PICKUP_RANGE, st.autoSkip)
  if (ref) takeIntoHands(ctx, st, ref, { pos, yaw: yawQ, vel: body.velocity() })
}

/** Hands-busy traversal begins (ledge catch, wall-run, vault), or a seat takes
 *  the hands: stow the wielded item into the first open slot that fits — the
 *  pistol drops into its holster, the rifle slings across the back. Nothing
 *  fitting free → it keeps riding the hip pin (never force-drop a weapon
 *  because the belt is full). */
export const autoStow = (ctx: Ctx, st: PlayerState, f: WieldFrame): void => {
  if (st.weapon === null || st.stowing !== null) return
  const slot = openSlotFor(ctx.body(st.weapon), ctx.gear())
  if (slot === null) return
  st.stowing = slot
  st.stowRef = null // plain holster — st.weapon IS the item being stowed
  st.stowT = ctx.tick
  beginStow(ctx, st, slot, f)
}

/** Per-tick weapon upkeep inside traversal states — they early-return before
 *  the wield block, so the stow confirmation must live here too: the moment
 *  the gear op lands the engine's worn pin owns the item and the hands are
 *  truly free; until then (or with no free slot) the gun rides the hip pin. */
export const stowedOrPinned = (ctx: Ctx, st: PlayerState, bodyPos: V3, yawQ: Q4, vel: V3): void => {
  const { STOW_TIMEOUT_TICKS } = st.t
  if (st.weapon === null && st.stowing === null) return
  if (st.stowing !== null) {
    // A swap stows the OLD weapon while st.weapon is already the NEW one.
    // stowRef tracks the old weapon's id; if absent, this is a plain Q-holster
    // stow and st.weapon is the item being stowed (same id).
    const stowEntityId = st.stowRef ?? st.weapon?.entityId
    if (stowEntityId !== undefined && ctx.gear()[st.stowing] === stowEntityId) {
      st.lastGearSlot = st.stowing
      st.stowing = null
      // A plain Q-holster (no swap) sets st.weapon to null after autoStow;
      // a swap keeps the new weapon. Clear the old weapon only if this
      // WAS a plain holster (stowRef was null = st.weapon was the stowed item).
      const wasSwap = st.stowRef !== null
      st.stowRef = null
      if (!wasSwap) st.weapon = null
      return
    }
    if (ctx.tick - st.stowT > STOW_TIMEOUT_TICKS) {
      // A hub reject is a silent no-reply — deadline back to the hand rather
      // than a weapon soft-locked in flight forever.
      st.stowing = null
      st.stowRef = null
      st.gearDenied = ctx.tick
    }
  }
  if (st.weapon === null) return
  const gun = ctx.body(st.weapon)
  if (gun) {
    // Use the slot anchor only for a plain holster (stowRef null); a swap's
    // stowing is for the OLD weapon, not the new one in the hand.
    const atSlot = st.stowing !== null && st.stowRef === null
    const sd = atSlot ? PLAYER_SLOTS[st.stowing!] : undefined
    const slotAnchor = sd ? scaleSlotAnchor(sd.anchor, st.dims) : undefined
    pinHip(gun, bodyPos, yawQ, vel, atSlot, slotAnchor)
  }
}

/**
 * Near + loose + light = pick it UP (carry); otherwise the beam. "Loose"
 * means single-part AND not welded/hinged to anything — carrying one crate
 * of a welded tower would fight the joints.
 */
export const canCarry = (t: PawnTuning, hit: RaycastHit): boolean =>
  hit.distance < t.CARRY_PICK_RANGE &&
  hit.body.partCount() === 1 &&
  !hit.body.jointed() &&
  hit.body.mass() < t.CARRY_MAX_MASS
