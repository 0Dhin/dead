/**
 * THE ZOMBIE — the ordinary one, and the tuning every other zombie is measured
 * against.
 *
 * The BRAIN is `../zombie-brain.ts`, shared with tiny/tank/super. This file is
 * only what makes this one the normal one, which is how it should always have
 * been: the factory was extracted FROM this file and then the original was left
 * standing beside it, so for one merge cycle there were two implementations of
 * one creature. 40 constants were name-and-value identical, `onHit` and
 * `onTick` were the same algorithm modulo `cfg.` lookups, and the two had
 * already drifted once — the corpse-retirement rewrite landed here and never
 * reached the variants, so three of four zombies in the same wave ran the code
 * it replaced. Every tuning pass had to be made twice and nothing failed when
 * it was made once.
 *
 * The collapse was checked rather than reasoned about: a probe ran this def and
 * the factory's side by side in identical worlds for 1,400 ticks — through the
 * hunt, a wounding, a lethal headshot, the corpse clock and the despawn — and
 * compared position to five decimals plus health, windup, cooldown, heading,
 * the limb ledger and the retirement counter at 140 samples. Byte-identical, so
 * this is a refactor and not a retune.
 */
import { makeZombie } from '../zombie-brain'

export default makeZombie({
  defName: 'zombie', // must match site/manifest.sim.ts and WAVE_VARIANTS

  // THE ROT PALETTE. Four slots, walked by the prim skin and (via the VRM
  // path) left to the avatar's own materials: sickly green over dark cloth,
  // with the extremities lighter so hands and forearms read at distance.
  colorSlots: [
    0x7c8a5a, // slot 0 — head/torso: sallow green
    0x3f3a33, // slot 1 — pelvis/thighs: rotted cloth
    0x93a56f, // slot 2 — forearms/hands: lighter, so the reach reads
    0x5a6247, // slot 3 — accent
  ],

  SHAMBLE_SPEED: 1.1, // m/s aimless — still a shuffle, but it covers ground
  LURCH_SPEED: 3.4, // m/s with eyes on you — you outrun it jogging, not walking
  SEARCH_SPEED: 2.1, // m/s closing from smell range
  LUNGE_SPEED: 4.2, // m/s during the windup

  SWIPE_DAMAGE: 15, // ~7 hits to down a full pawn — a mob is the threat, not one
  SWIPE_IMPULSE: 48, // N·s — over STAGGER_IMPULSE 40: the escalation shelf's first customer
  SWIPE_RANGE: 1.6, // m — an arm past the loom distance; the windup can still miss

  /**
   * Damage one limb absorbs before it is ruined.
   *
   * 45 against 100 body health: a limb is roughly half a body, so shooting one
   * off is a CHOICE — you are spending damage you could have spent killing it.
   * Never reset within a life, so the damage accumulates across a long fight
   * rather than healing between magazines.
   */
  LIMB_HP: 45,

  /** Muscle tone the arms are capped at while shambling — both the physical
   *  gain and the render blend (ADR 0006), so they genuinely dangle and swing
   *  with the gait. A windup lifts the cap and the arms visibly gather. */
  SLACK_ARMS: 0.55,

  /**
   * **A zombie killed here STAYS killed.** This was 600 — a 10 s dirt nap and a
   * rise, which made a cleared plaza refill itself and was the horde's stated
   * design (docs/horde.md). It is now past any life a corpse can have, because
   * `corpse.ts` retires the body long before this could fire. NOT dead code:
   * `deadTicks > 0` is what tells the doll this is a CORPSE rather than a
   * knockdown (a knockdown recovers and gets up, a corpse never tries), so it
   * has to be a real tick count.
   */
  RESPAWN_TICKS: 216000,

  /** Same precision contract as this world's pawn: a brain shot ends it.
   *  Until wave 6. After that a head is 2.2×, not a dump — late normals
   *  stop being one-taps unless a drop says otherwise. */
  HEADSHOT_LETHAL: true,
  LETHAL_UNTIL: 6,
  HEADSHOT_MULT: 2.2,

  /** How many of a crush may wind up at once (kit.ts's attack budget). */
  HORDE_ATTACK: 2,

  MAX_HEALTH: 100,

  // LIMB_DETACH is left at its default (off): every zombie in this kit wears a
  // .vrm, and a severed limb cannot travel on a bone welded to its parent. See
  // the flag's own docs in ../zombie-brain.ts.
})
