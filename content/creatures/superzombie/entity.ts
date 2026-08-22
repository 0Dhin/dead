/** Super zombie — sponge. Not the fastest; dumps take a mag. */
import { makeZombie } from '../zombie-brain'
import { ZOMBIE_SPEEDS } from '../speeds'

export default makeZombie({
  defName: 'zombie-super', // must match site/manifest.sim.ts and WAVE_VARIANTS
  colorSlots: [
    0x6b2d5b, // slot 0 — head/torso: dark purple
    0x3d1a35, // slot 1 — pelvis/thighs: deep burgundy
    0x8b3d7b, // slot 2 — forearms/hands: lighter purple
    0x5a2450, // slot 3 — accent
  ],
  // Speeds live in ../speeds.ts — the view reads the same row as its gait anchors.
  ...ZOMBIE_SPEEDS['zombie-super'],
  SWIPE_DAMAGE: 24,
  SWIPE_IMPULSE: 70,
  SWIPE_RANGE: 1.8,
  LUNGE_SPEED: 3.4,
  LIMB_HP: 110,
  SLACK_ARMS: 0.5,
  // Past `retireTotal(CORPSE_LINGER)` = 186, and that is the constraint rather
  // than a taste: `dollCrash` takes this as `deadTicks`, and at the deadline
  // `packages/body/src/doll.ts` FULL-HEALS the body and stands it up. The old
  // value (600) sat inside the corpse clock, so the moment the shared
  // retirement landed a variant would have risen mid-dissolve. Nothing observed
  // it before because the flat despawn always fired first — three tunables that
  // looked like a balance lever and could not be reached.
  RESPAWN_TICKS: 216000,
  HEADSHOT_LETHAL: false,
  HEADSHOT_MULT: 2.5, // deagle head ~125 → three to the dome
  HORDE_ATTACK: 2,
  MAX_HEALTH: 280, // 3 deagle heads / ~6 rifle heads at first appearance
})
