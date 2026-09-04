import { flinchAction, qConj, qRotate, vScale, type Ctx, type HitEvent } from '@schizo/engine'
import type { PlayerState } from './state'
import { dollCrash, dollImpact, hitStagger } from './doll'
import { selectStruckPart } from './struck'

/**
 * The pawn's damage handling (combat ledger). Arrives via
 * the sequenced hit op, so it runs on the POSSESSING client — the victim is
 * the single writer of its own health, and everything it does here (knock,
 * flinch trigger, stagger, the death swap) streams out like any of its
 * movement. Death: health hits 0 → the crash-ragdoll flow with the shot's
 * knock folded into the tumble and RESPAWN_TICKS as the corpse timer; the
 * pawn's re-possess (pawn.ts onPossess) is the respawn.
 */

/** tan(22.5°) — the octant boundary slope. atan2 is banned in the sim
 *  domain; 8-way bucketing needs only these comparisons. */
const T22 = 0.41421356237309503

/** Body-local 8-way bucket of the direction a hit CAME FROM: 0 = dead
 *  ahead, clockwise (2 = from the right, 4 = behind, 6 = from the left). */
export const octantOf = (fwd: number, right: number): number => {
  const af = Math.abs(fwd)
  const ar = Math.abs(right)
  if (ar <= af * T22) return fwd >= 0 ? 0 : 4
  if (af <= ar * T22) return right >= 0 ? 2 : 6
  if (fwd >= 0) return right >= 0 ? 1 : 7
  return right >= 0 ? 3 : 5
}

/**
 * A held block answers a frontal hit with a flinch on the guard, not a
 * stagger: the one-shot the pawn's rig plays for it (`content/pawn/view.ts`
 * dresses it with `SwordBlock`). 33: the pawn's own ids start at 32, past the
 * reserved flinch block.
 */
export const ACTION_BLOCKED = 33
/** How far off dead-ahead a hit may come from and still meet the guard —
 *  cos 70°: the front hemisphere less its edges. */
const GUARD_COS = 0.34

export const pawnTakeHit = (ctx: Ctx, hitIn: HitEvent): void => {
  const st = ctx.state as unknown as PlayerState
  const body = ctx.part('body')
  // Zone first (it scales the damage —): head hits bite, leg hits
  // wing. From-octant + zone also drive the flinch id below.
  const from = qRotate(qConj(body.rotation()), [-hitIn.dir[0], -hitIn.dir[1], -hitIn.dir[2]])
  const oct = octantOf(-from[2], from[0])
  // THE BLOCK (ADR 0089): the held item asked the pawn to stop `st.guard` of
  // a frontal hit this tick (`WielderCtx.guard`). What gets through is scaled,
  // the physical reaction with it, and the flinch is the guard's own.
  const fl = Math.sqrt(from[0] * from[0] + from[2] * from[2])
  const frontal = fl > 1e-6 && -from[2] / fl > GUARD_COS
  const blocked = st.guard > 0 && frontal
  const hit: HitEvent = blocked
    ? { ...hitIn, amount: hitIn.amount * (1 - st.guard), impulse: hitIn.impulse * (1 - st.guard) }
    : hitIn
  // The struck PART, by geometry (ADR 0069): the bullet segment tested
  // against the posed doll parts. Zone comes from the part when one was
  // crossed; a capsule graze that crossed none falls back to the height
  // band — except the head band, which demotes to chest: the head is the
  // precision contract, and geometry alone may award it.
  const struck = selectStruckPart(ctx, hit, st.morph)
  const ly = (hit.point[1] - body.position()[1]) / st.dims.capsuleHalf
  const bandZone = ly > 0.55 ? 0 : ly < -0.2 ? 2 : 1 // head / chest / legs
  const zone = struck ? struck.zone : bandZone === 0 ? 1 : bandZone
  // A headshot is LETHAL when the world says so (this game's pawn does —
  // content/pawn/tuning.ts): the classic precision contract. The multiplier
  // path is the framework default and stays for worlds that would rather
  // scale. Lethal means the WHOLE health bar, so falloff and armor-ish
  // future math cannot turn a headshot into a flesh wound at range.
  const amount =
    zone === 0 && st.t.HEADSHOT_LETHAL
      ? st.health
      : Math.round(hit.amount * (zone === 0 ? st.t.HEADSHOT_MULT : zone === 2 ? st.t.LEGSHOT_MULT : 1))
  const wasAlive = st.health > 0
  st.health = Math.max(0, st.health - amount)
  // The shot's shove, applied by the victim's own authority. A velocity kick
  // the movement integrator inherits — deagle-class impulses (10 N·s on
  // ~80 kg) read as a twitch, not displacement; vehicles staying the big
  // knock source is intended (schizo ADR 0016).
  // The capsule shove. On a DOWN body, bullet-class impulses skip it — the
  // whole-corpse shove read as a re-tumble where a localized jolt (the
  // struck part's amplified kick, dollImpact's DOWN_KICK) is the reaction a
  // shot deserves. Shove-class impulses (the stagger shelf and up: melee,
  // charges, a truck) keep bowling the body whatever state it is in — that
  // contract is pinned by the corpse suite.
  if (hit.impulse > 0 && (st.doll.mode === 0 || hit.impulse >= st.t.STAGGER_IMPULSE)) {
    body.applyImpulseAt(vScale(hit.dir, hit.impulse), hit.point)
  }

  // THROWN OUT OF THE CHAIR. A seat that declares `ejectImpulse` has no
  // seatbelt (`SeatDef.ejectImpulse`), and a shove-class hit that clears it
  // dumps the rider on the ground: the doll crashes, which un-seats it on the
  // same edge (dollCrash), and the vehicle rolls on without them.
  //
  // The seat says how much it takes, not this file and not the attacker — a
  // truck driver is behind a door and a wheelchair's rider is out in the
  // open, and only the def that drew them knows which. Omit the field and
  // nothing changes: every seat in the game before this one keeps its rider
  // through anything short of death.
  //
  // `jolt` is the hit's own Δv on the body (impulse ÷ mass), the same units
  // the vehicle-crash caller passes, so the tumble gets its LEG SWEEP: the
  // legs leave first and the body pivots, which is what being knocked out of
  // a chair looks like from outside. A BLOCKED hit does not eject — that is
  // part of what the block bought.
  const riding = ctx.ownerSeat()
  if (!blocked && riding !== null && riding.eject !== null && hit.impulse >= riding.eject) {
    const m = body.mass()
    dollCrash(ctx, st, { jolt: m > 0 ? vScale(hit.dir, hit.impulse / m) : [0, 0, 0] })
  }

  // Death, on the 0-crossing edge only: the pawn's OWN doll becomes
  // the corpse (schizo ADR 0027 — no swap, no ops): tone drains, the near hand
  // clutches the wound (`zone` doubles as it — same vocabulary, zero new
  // wire fields), and the corpse timer respawns at the recorded spawn. Safe
  // for a NEUTRAL (parked) pawn too — everything is local physics + doll
  // state, computed identically on every replica; the old possessed-only
  // guard existed because the swap was a hub op the requester owned.
  if (wasAlive && st.health === 0) {
    dollCrash(ctx, st, { deadTicks: st.t.RESPAWN_TICKS, wound: zone })
  }

  // The flinch: direction + zone ride the one-shot lane inside the
  // action id — every replica poses it identically. (The capsule's rotation
  // IS the look yaw — lockRotations; onTick sets it — so its inverse gave
  // the body frame above: nose -Z, right hand +X.) A BLOCKED hit plays the
  // guard's own beat instead: the arm taking it, not the body folding.
  ctx.triggerAnim(blocked ? ACTION_BLOCKED : flinchAction(zone, oct))
  // …and the PHYSICAL flinch (schizo ADR 0026 R2): the same impulse lands on the
  // struck doll part and knocks that region's tone down — the rig reads the
  // action id above for the blend weight, the doll acts the hit out. Scaled
  // by the block above, so a guarded arm still moves, less.
  dollImpact(ctx, st.doll, zone, oct, hit, st.t, struck?.part)
  if (!blocked) hitStagger(st, hit)

  // Stagger: damp ground speed + break the sprint + gate traversal STARTS
  // for a beat (pawn.ts reads the window) — never cancels a move in flight.
  // A blocked hit does not stagger: that is what the block bought.
  const t = st.t
  const scale = Math.min(2, Math.max(0.6, amount / t.STAGGER_REF_DAMAGE))
  if (!blocked) st.staggerTicks = Math.max(st.staggerTicks, Math.round(t.STAGGER_TICKS * scale))
  // The victim's own view feedback (camera kick) keys off this tick edge.
  st.lastHit = { tick: ctx.tick, octant: oct, zone, amount }
}

