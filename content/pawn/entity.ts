import type { Ctx } from '@schizo/engine'
import { pawnEntity, type PlayerState } from '@schizo/body'
import { PAWN_TUNING } from './tuning'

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
 */

const REGEN_DELAY_TICKS = 300 // 5 s untouched before healing starts — a zombie pressing the attack denies it
const REGEN_PER_TICK = 0.35 // ~21 hp/s: full from a deep wound in ~5 s of safety

/** One-shot id the pawn view maps to equip.mp3. 32 sits past the flinch
 *  block (8..31); the rig has no clip for it, so the pose is untouched. */
export const ACTION_EQUIP = 32

const lastWeapon = new Map<number, number>()

const base = pawnEntity(PAWN_TUNING, { wield: true })

export default {
  ...base,
  onTick(ctx: Ctx) {
    base.onTick!(ctx)
    const st = ctx.state as unknown as PlayerState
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
