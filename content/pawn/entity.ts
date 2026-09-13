import { Buttons, type Ctx } from '@schizo/engine'
import { pawnEntity, type PlayerState } from '@schizo/body'
import { PAWN_TUNING } from './tuning'
import { interactWithNearbyScooter } from '../vehicles/scooter-mount'

/**
 * The world-owned pawn: a thin assembly over @schizo/body's machinery
 * (walk/jump/fly, hang/vault/wallrun, grab/interact) with THIS world's
 * tuning. This world ships weapons, so the pawn opts into wield/gear (the
 * hip/sling slots + equip machinery). Delete this folder (+ set pawn: null
 * in the app/hub config) for a pawnless spectator world.
 *
 * THIS world also regenerates: with zombies swiping chip damage, health is
 * pressure, not a ratchet — survive the pack, catch your breath, go back in.
 * The HUD's red vignette floor is (1 − hp/max)^1.6, so healing is also what
 * clears the screen. A composition here, not a body edit: regen is a WORLD
 * combat rule (like HEADSHOT_LETHAL), and the base onTick runs untouched.
 *
 * And THIS world's pawn does not fly on its own (ADR 0076). `fly: 'granted'`
 * makes the base script ask `PlayerState.canFly` before every takeoff and on
 * every tick of the flight; the line that answers is below. Same composition
 * as the regen: the body machinery owns the mechanism, this file owns the
 * rule, and neither has to learn the other's vocabulary — `pawnEntity` never
 * hears the word "jetpack", and the jetpack has no script at all.
 */

const REGEN_DELAY_TICKS = 300 // 5 s untouched before healing starts — a zombie pressing the attack denies it
const REGEN_PER_TICK = 0.35 // ~21 hp/s: full from a deep wound in ~5 s of safety

/** One-shot id the pawn view maps to equip.mp3. 32 sits past the flinch
 *  block (8..31); the rig has no clip for it, so the pose is untouched. */
export const ACTION_EQUIP = 32

const lastWeapon = new Map<number, number>()

/** The def name of the thing that grants flight. Content may know a def name
 *  — that is the whole difference between this file and `packages/body`. */
const JETPACK = 'jetpack'

/**
 * `fly: 'granted'` — see the header. `grab: 'granted'` for the same reason and
 * with nothing granting it yet: the telekinesis beam was the build tools'
 * verb, and a bare hand that can hover a truck across the plaza is a
 * creative-mode power, not a survival one. The machinery is intact and dormant
 * (`body/abilities/grab.ts`); a "gravity gun" item grants it exactly the way
 * the jetpack grants flight, and the crosshair's beam bracket comes back with
 * it because the client reads `canGrab` rather than assuming.
 */
const base = pawnEntity(PAWN_TUNING, { wield: true, fly: 'granted', grab: 'granted' })

export default {
  ...base,
  onTick(ctx: Ctx) {
    const scooterRiding = ctx.ownerSeat()?.posture === 'scooter'
    // The scooter already steps onto clear ground; the stock car-cabin exit
    // lift would turn that step into a second, involuntary jump.
    if (!scooterRiding && ctx.state.scooterRiding === true) ctx.state.wasRiding = false
    ctx.state.scooterRiding = scooterRiding
    /**
     * FLIGHT IS SOMETHING YOU WEAR — and it is decided BEFORE the base tick,
     * not after.
     *
     * The base script reads `canFly` on the same tick it reads the toggle, so
     * a grant written afterwards is a grant that arrives one tick late: press
     * the key with no pack and you would fly for exactly one frame — 8 m/s for
     * 1/60 s, a visible 13 cm lurch — before this line took it back. Written
     * first, the answer is simply true when the key is read.
     *
     * `entityIds` is spawn-ordered and identical on every replica, and `gear`
     * is an op-replicated fact, so this is the same answer everywhere with no
     * clock and no rng (D1–D3). Both are cheap: the id list is cached until
     * the entity set changes, and a pawn wears at most four things.
     *
     * Any slot counts, not just `back`. The pack only FITS the back slot
     * (`attach.fits: ['pack']` against `PLAYER_SLOTS`), so asking about the
     * slot as well would be a second copy of a rule the engine already
     * enforces — and the copy is the one that would disagree if the slot were
     * ever renamed.
     */
    const st = ctx.state as unknown as PlayerState
    const worn = ctx.gear()
    st.canFly = ctx.entityIds(JETPACK).some((id) => {
      for (const k in worn) if (worn[k] === id) return true
      return false
    })

    const input = ctx.input()
    if (ctx.possessor() !== null && !ctx.ownerSeat() && st.health > 0 && st.doll.mode === 0 && !st.hang && !st.mantle && !st.wallrun &&
        (input.buttons & Buttons.INTERACT) && !(st.prevButtons & Buttons.INTERACT) && interactWithNearbyScooter(ctx)) {
      // Consume this edge so E cannot also pick up a gun or open an aimed door.
      // The base tick still owns movement and advances the real input history.
      st.prevButtons |= Buttons.INTERACT
    }
    base.onTick!(ctx)
    // Alive, hurt, and unbothered for the delay window (lastHit is stamped by
    // the combat ledger on every damage source — guns, swipes, vehicles).
    // Deterministic on every replica that runs this script: tick-counted,
    // no clocks. A dead pawn's corpse timer owns its own respawn heal.
    if (
      st.health > 0 &&
      st.health < st.t.MAX_HEALTH &&
      (st.lastHit === null || ctx.tick - st.lastHit.tick >= REGEN_DELAY_TICKS)
    ) {
      st.health = Math.min(st.t.MAX_HEALTH, st.health + REGEN_PER_TICK)
    }
    // Equip edge: a new entity in the hands (E, auto-pickup, draw, swap).
    // Drop / holster goes to 0 and stays quiet. Module-local last-seen is
    // fine — only the holder runs this script, and triggerAnim replicates.
    const held = st.weapon?.entityId ?? 0
    const prev = lastWeapon.get(ctx.id) ?? 0
    if (held !== 0 && held !== prev) ctx.triggerAnim(ACTION_EQUIP)
    lastWeapon.set(ctx.id, held)
  },
}
