/** Tiny zombie — small, fast, fragile. */
import { makeZombie } from '../zombie-brain'

export default makeZombie({
  colorSlots: [
    0x8b7355, // slot 0 — head/torso: rust-brown
    0x4a3728, // slot 1 — pelvis/thighs: dark umber
    0xb8956a, // slot 2 — forearms/hands: lighter tan
    0x6b5344, // slot 3 — accent
  ],
  SHAMBLE_SPEED: 1.2,   // fast wander
  LURCH_SPEED: 3.2,     // very fast chase
  SEARCH_SPEED: 1.8,
  SWIPE_DAMAGE: 8,      // weak swipe
  SWIPE_IMPULSE: 30,
  SWIPE_RANGE: 1.3,
  LUNGE_SPEED: 4.2,
  LIMB_HP: 25,          // very fragile limbs
  SLACK_ARMS: 0.4,
  RESPAWN_TICKS: 480,   // rises faster (8s)
  HEADSHOT_LETHAL: true,
  HORDE_ATTACK: 2,
})
