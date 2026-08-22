/** Tiny zombie — glass rocket. Fast close, weak bite. */
import { makeZombie } from '../zombie-brain'
import { ZOMBIE_SPEEDS } from '../speeds'

export default makeZombie({
  defName: 'zombie-tiny', // must match site/manifest.sim.ts and WAVE_VARIANTS
  colorSlots: [
    0x8b7355, // slot 0 — head/torso: rust-brown
    0x4a3728, // slot 1 — pelvis/thighs: dark umber
    0xb8956a, // slot 2 — forearms/hands: lighter tan
    0x6b5344, // slot 3 — accent
  ],
  // Speeds live in ../speeds.ts — the view reads the same row as its gait anchors.
  ...ZOMBIE_SPEEDS['zombie-tiny'],
  SWIPE_DAMAGE: 5, // 20 hits to drop 100hp — a nibble, the pack is the threat
  SWIPE_IMPULSE: 18,
  SWIPE_RANGE: 1.1,
  LUNGE_SPEED: 7.2,
  LIMB_HP: 18,
  SLACK_ARMS: 0.35,
  // Past `retireTotal(CORPSE_LINGER)` = 186, and that is the constraint rather
  // than a taste: `dollCrash` takes this as `deadTicks`, and at the deadline
  // `packages/body/src/doll.ts` FULL-HEALS the body and stands it up. The old
  // value (480) sat inside the corpse clock, so the moment the shared
  // retirement landed a variant would have risen mid-dissolve. Nothing observed
  // it before because the flat despawn always fired first — three tunables that
  // looked like a balance lever and could not be reached.
  RESPAWN_TICKS: 216000,
  HEADSHOT_LETHAL: true, // glass rocket — a headshot is always the answer
  HORDE_ATTACK: 2,
  MAX_HEALTH: 40, // 3 rifle / 1 deagle on the body
})
