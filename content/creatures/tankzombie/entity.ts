/** Tank zombie — brick. Slow walk, soaks a magazine. */
import { makeZombie } from '../zombie-brain'
import { ZOMBIE_SPEEDS } from '../speeds'

export default makeZombie({
  defName: 'zombie-tank', // must match site/manifest.sim.ts and WAVE_VARIANTS
  colorSlots: [
    0x4a4a4a, // slot 0 — head/torso: charcoal grey
    0x2a2a2a, // slot 1 — pelvis/thighs: near-black
    0x6a6a6a, // slot 2 — forearms/hands: lighter grey
    0x3a3a3a, // slot 3 — accent
  ],
  // Speeds live in ../speeds.ts — the view reads the same row as its gait anchors.
  ...ZOMBIE_SPEEDS['zombie-tank'],
  SWIPE_DAMAGE: 30, // ~4 hits to drop a pawn
  SWIPE_IMPULSE: 80,
  SWIPE_RANGE: 2.0,
  LUNGE_SPEED: 1.9,
  LIMB_HP: 90,
  SLACK_ARMS: 0.7,
  // Past `retireTotal(CORPSE_LINGER)` = 186, and that is the constraint rather
  // than a taste: `dollCrash` takes this as `deadTicks`, and at the deadline
  // `packages/body/src/doll.ts` FULL-HEALS the body and stands it up. The old
  // value (720) sat inside the corpse clock, so the moment the shared
  // retirement landed a variant would have risen mid-dissolve. Nothing observed
  // it before because the flat despawn always fired first — three tunables that
  // looked like a balance lever and could not be reached.
  RESPAWN_TICKS: 216000,
  HEADSHOT_LETHAL: false, // a tank is a problem you solve, not a dome
  HEADSHOT_MULT: 2.5, // deagle head ~125 → two to the dome; rifle ~4
  HORDE_ATTACK: 2,
  MAX_HEALTH: 180, // 2 deagle heads / 4 rifle heads at wave 1
})
