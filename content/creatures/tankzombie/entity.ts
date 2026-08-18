/** Tank zombie — big, slow, tough. Can take hits. */
import { makeZombie } from '../zombie-brain'

export default makeZombie({
  colorSlots: [
    0x4a4a4a, // slot 0 — head/torso: charcoal grey
    0x2a2a2a, // slot 1 — pelvis/thighs: near-black
    0x6a6a6a, // slot 2 — forearms/hands: lighter grey
    0x3a3a3a, // slot 3 — accent
  ],
  SHAMBLE_SPEED: 0.6,   // slow wander
  LURCH_SPEED: 2.0,     // slow chase
  SEARCH_SPEED: 1.0,
  SWIPE_DAMAGE: 30,     // devastating swipe
  SWIPE_IMPULSE: 80,
  SWIPE_RANGE: 2.0,
  LUNGE_SPEED: 2.8,
  LIMB_HP: 80,          // tough limbs
  SLACK_ARMS: 0.7,
  RESPAWN_TICKS: 720,   // takes longer to rise (12s)
  HEADSHOT_LETHAL: true,
  HORDE_ATTACK: 2,
})
