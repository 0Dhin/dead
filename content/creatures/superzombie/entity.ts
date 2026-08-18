/** Super zombie — tall, fast, aggressive. Better off running. */
import { makeZombie } from '../zombie-brain'

export default makeZombie({
  colorSlots: [
    0x6b2d5b, // slot 0 — head/torso: dark purple
    0x3d1a35, // slot 1 — pelvis/thighs: deep burgundy
    0x8b3d7b, // slot 2 — forearms/hands: lighter purple
    0x5a2450, // slot 3 — accent
  ],
  SHAMBLE_SPEED: 1.1,   // fast wander
  LURCH_SPEED: 3.5,     // very fast chase
  SEARCH_SPEED: 2.0,
  SWIPE_DAMAGE: 22,     // hard swipe
  SWIPE_IMPULSE: 65,
  SWIPE_RANGE: 1.8,
  LUNGE_SPEED: 4.5,
  LIMB_HP: 60,          // fairly tough limbs
  SLACK_ARMS: 0.5,
  RESPAWN_TICKS: 600,   // same respawn as normal (10s)
  HEADSHOT_LETHAL: true,
  HORDE_ATTACK: 2,
})
