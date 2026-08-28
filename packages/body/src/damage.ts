import { flinchAction, qConj, qRotate, vScale, type Ctx, type HitEvent } from '@schizo/engine'
import type { PlayerState } from './state'
import { dollCrash, dollImpact, dollStagger, suppressedStumble } from './doll'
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

export const pawnTakeHit = (ctx: Ctx, hit: HitEvent): void => {
  const st = ctx.state as unknown as PlayerState
  const body = ctx.part('body')
  // Zone first (it scales the damage —): head hits bite, leg hits
  // wing. From-octant + zone also drive the flinch id below.
  const from = qRotate(qConj(body.rotation()), [-hit.dir[0], -hit.dir[1], -hit.dir[2]])
  const oct = octantOf(-from[2], from[0])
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
  // the body frame above: nose -Z, right hand +X.)
  ctx.triggerAnim(flinchAction(zone, oct))
  // …and the PHYSICAL flinch (schizo ADR 0026 R2): the same impulse lands on the
  // struck doll part and knocks that region's tone down — the rig reads the
  // action id above for the blend weight, the doll acts the hit out.
  dollImpact(ctx, st.doll, zone, oct, hit, st.t, struck?.part)
  // Escalation's middle shelf (R3): a shove-class impulse staggers ON TOP
  // of its flinch — both stock guns sit under the bar (impulse honesty:
  // bullets flinch; melee/charges stumble). The same window also feeds the
  // carrier slow below, so the body and the movement stumble together.
  // Window scales with the impulse (capped ×2); the horizontal push
  // direction feeds grabForSupport's probe (R4).
  if (hit.impulse >= st.t.STAGGER_IMPULSE && st.doll.mode === 0) {
    const w = Math.round(st.t.STAGGER_BODY_TICKS * Math.min(2, hit.impulse / st.t.STAGGER_IMPULSE))
    const hl = Math.sqrt(hit.dir[0] * hit.dir[0] + hit.dir[2] * hit.dir[2])
    dollStagger(st.doll, w, hl > 0.3 ? [hit.dir[0] / hl, 0, hit.dir[2] / hl] : null)
    st.staggerTicks = Math.max(st.staggerTicks, w)
  } else if (suppressedStumble(st.doll)) {
    // SUPPRESSION (ADR 0069): stacked hits inside the window earn the
    // stumble one round's impulse never buys — impulse honesty holds per
    // round; sustained fire is cumulative momentum.
    const hl = Math.sqrt(hit.dir[0] * hit.dir[0] + hit.dir[2] * hit.dir[2])
    dollStagger(st.doll, st.t.STAGGER_BODY_TICKS, hl > 0.3 ? [hit.dir[0] / hl, 0, hit.dir[2] / hl] : null)
    st.staggerTicks = Math.max(st.staggerTicks, st.t.STAGGER_BODY_TICKS)
  }

  // Stagger: damp ground speed + break the sprint + gate traversal STARTS
  // for a beat (pawn.ts reads the window) — never cancels a move in flight.
  const t = st.t
  const scale = Math.min(2, Math.max(0.6, amount / t.STAGGER_REF_DAMAGE))
  st.staggerTicks = Math.max(st.staggerTicks, Math.round(t.STAGGER_TICKS * scale))
  // The victim's own view feedback (camera kick) keys off this tick edge.
  st.lastHit = { tick: ctx.tick, octant: oct, zone, amount }
}
