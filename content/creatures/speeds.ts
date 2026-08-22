/**
 * THE SPEED TABLE — one row per zombie, read by BOTH halves.
 *
 * A CATEGORY MODULE for the same reason `corpse.ts` is one: the sim brains
 * need these as `SHAMBLE_SPEED`-style tunings, and the view needs the same
 * numbers as the rig's gait anchors (`RigDef.gait`) — a zombie's chase speed
 * is the speed its body should READ as a run. Duplicating them is how the
 * two halves drift: retune a lurch and the gait anchor silently stays behind,
 * so the body runs at a speed its pose no longer believes in.
 *
 * Spread a row into `makeZombie(cfg)`; pass the same row to `zombieView` as
 * `skin.speeds`. The view derives `{ walk: SHAMBLE, run: LURCH }` from it —
 * shamble is the cruise (walk pose), lurch the chase (run pose). The lunge
 * lands past `run`, which is what buys the sprint punch on the windup.
 */

export interface ZombieSpeedRow {
  SHAMBLE_SPEED: number
  LURCH_SPEED: number
  SEARCH_SPEED: number
  LUNGE_SPEED: number
}

export const ZOMBIE_SPEEDS = {
  /** The ordinary one — the tuning every other zombie is measured against. */
  zombie: {
    SHAMBLE_SPEED: 1.1, // m/s aimless — still a shuffle, but it covers ground
    LURCH_SPEED: 3.4, // m/s with eyes on you — you outrun it jogging, not walking
    SEARCH_SPEED: 2.1, // m/s closing from smell range
    LUNGE_SPEED: 4.2, // m/s during the windup
  },
  /** Brick. Slow walk, soaks a magazine — its lurch is a determined march. */
  'zombie-tank': {
    SHAMBLE_SPEED: 0.45,
    LURCH_SPEED: 1.4, // half a normal's chase — backpedal beats it
    SEARCH_SPEED: 0.7,
    LUNGE_SPEED: 1.9,
  },
  /** Glass rocket. Near RUN_SPEED 7 so they catch a jogging pawn. */
  'zombie-tiny': {
    SHAMBLE_SPEED: 2.4,
    LURCH_SPEED: 6.0,
    SEARCH_SPEED: 4.0,
    LUNGE_SPEED: 7.2,
  },
  /** Sponge. Faster than a normal, slower than a tiny — toughness is the identity. */
  'zombie-super': {
    SHAMBLE_SPEED: 1.0,
    LURCH_SPEED: 3.2,
    SEARCH_SPEED: 2.0,
    LUNGE_SPEED: 3.4,
  },
} as const satisfies Record<string, ZombieSpeedRow>

export type ZombieSpeeds = typeof ZOMBIE_SPEEDS
