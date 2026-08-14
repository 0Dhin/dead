import {
  qAxisAngle,
  qMul,
  qRotate,
  scaleSlotAnchor,
  vAdd,
  type BodyCap,
  type Ctx,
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

/** First OPEN slot that accepts this item's fit tags — where Q stows it and
 *  where E puts a wearable. Iteration order = PLAYER_SLOTS declaration order,
 *  so a pistol prefers hipR, then hipL. */
export const openSlotFor = (item: BodyCap | null, worn: Readonly<Record<string, number>>): string | null => {
  const att = item?.attach()
  if (!att) return null
  for (const slot of Object.keys(PLAYER_SLOTS)) {
    if (worn[slot] !== undefined) continue
    if (att.fits.some((f) => PLAYER_SLOTS[slot].accepts.includes(f))) return slot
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

/** Hands-busy traversal begins (ledge catch, wall-run, vault): stow the
 *  wielded item into the first open slot that fits — the pistol drops into
 *  its holster as you grab the ledge, the rifle slings across the back.
 *  Nothing fitting free → it keeps riding the hip pin (never force-drop a
 *  weapon because the belt is full). */
export const autoStow = (ctx: Ctx, st: PlayerState): void => {
  if (st.weapon === null || st.stowing !== null) return
  const slot = openSlotFor(ctx.body(st.weapon), ctx.gear())
  if (slot !== null) {
    st.stowing = slot
    st.stowT = ctx.tick
    ctx.requestGear(slot, st.weapon)
  }
}

/** Per-tick weapon upkeep inside traversal states — they early-return before
 *  the wield block, so the stow confirmation must live here too: the moment
 *  the gear op lands the engine's worn pin owns the item and the hands are
 *  truly free; until then (or with no free slot) the gun rides the hip pin. */
export const stowedOrPinned = (ctx: Ctx, st: PlayerState, bodyPos: V3, yawQ: Q4, vel: V3): void => {
  const { STOW_TIMEOUT_TICKS } = st.t
  if (st.weapon === null) return
  if (st.stowing !== null) {
    if (ctx.gear()[st.stowing] === st.weapon.entityId) {
      st.lastGearSlot = st.stowing
      st.stowing = null
      st.weapon = null
      return
    }
    if (ctx.tick - st.stowT > STOW_TIMEOUT_TICKS) {
      // A hub reject is a silent no-reply — deadline back to the hand rather
      // than a weapon soft-locked in flight forever.
      st.stowing = null
      st.gearDenied = ctx.tick
    }
  }
  const gun = ctx.body(st.weapon)
  if (gun) {
    // The slot anchor is scaled EXACTLY as the engine's worn pin scales it
    // (world.ts gear pass: lateral/fore-aft by the shell, vertical by height —
    // ADR 0007). The whole point of overriding the anchor here is that the
    // stow flight and the worn pin agree, so the confirm tick can't snap; a
    // raw anchor on a morphed pawn made the weapon fly to the CANONICAL spot
    // and then jump to the scaled one the moment the gear op confirmed.
    const sd = st.stowing !== null ? PLAYER_SLOTS[st.stowing] : undefined
    const slotAnchor = sd ? scaleSlotAnchor(sd.anchor, st.dims) : undefined
    pinHip(gun, bodyPos, yawQ, vel, st.stowing !== null, slotAnchor)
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
