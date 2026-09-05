import type { SimWorld } from '@schizo/engine'
import type { PoseCtx } from './ctx'
import type { BodyRec, EntityInst } from '@schizo/engine'
import type { Euler3 } from './tuning'
import type { RigInst } from './types'

/** The FK target bag the driver fills and the write-out eases toward. */
type Targets = Record<string, Partial<Euler3>>

/**
 * MOVEMENT STATES, as a registry the driver dispatches through instead of a
 * chain of `ent.animState === …` checks.
 *
 * The driver used to name every state 37 times: in the blend lifecycle, in the
 * FK dispatch, in the arm passes, and — the expensive part — in about a dozen
 * scattered exclusion predicates (`!climbing`, `!vaulting`, `|| wallrunning`).
 * Its own recipe listed "five deliberate insertions in `pose()`" for a new
 * state, the last being "sweep the entanglement gates".
 *
 * Two things follow from that shape, and both are bad for a kit:
 *
 *   1. A game cannot DROP a state it does not want. A top-down shooter carries
 *      wallrun, vault and mantle because `rig.ts` mentions them by name in
 *      conditions other states read.
 *   2. Adding one means editing the most golden-pinned file in the repo.
 *
 * So a move DECLARES what it switches off, and the driver composes. The
 * exclusion aggregates the driver still needs (`climbing`, and friends) are
 * derived from those declarations rather than from a list of state names, and
 * the twelve predicates become one lookup.
 *
 * This is not a new idea here — it is the existing one, finished. `rig.ts`
 * already had a comment on `climbing` saying it is "THE single gate the
 * overlay, action, plant, and reach exclusions below consult … so a new
 * climbing-class state is added here once, not in ~8 scattered predicates".
 * That was the right instinct expressed as a local variable; this is the same
 * instinct expressed as data.
 *
 * WHAT IS NOT HERE, AND THE POINT OF THAT: the stock modules themselves. They
 * live in `stock-moves.ts`, which this file does not import — so `rig.ts`,
 * which does import this file, never pulls `states/hang|vault|wallrun` into
 * the graph. A game whose views declare `moves: []` does not BUNDLE the
 * traversal it is not using. That is the difference between "you can turn it
 * off" and "you do not ship it", and only the second one is what a slim kit
 * means.
 *
 * ALSO NOT HERE: seated, hovering, airborne and ragdoll. The first three
 * are physical conditions, not authored states — the body is in the air
 * whether or not the game has a vault. RAGDOLL is the doll blend and every
 * game with a physics body has one. They stay in the driver because they are
 * not droppable, and a registry that also held them would imply they were.
 */

/** What a move switches off while it owns the body. */
export const Suppress = {
  /** Owns the POSE: overlays, hand-plant, actions and the airborne reach all
   *  sit out. This is the old `climbing` aggregate, named. */
  BODY: 1,
  /** Owns the ARMS — the wield/carry/touch passes wait their turn. */
  ARMS: 2,
  /** Not a hover, however slowly it is falling. */
  HOVER: 4,
} as const

/** What a move keeps that its suppressions would otherwise imply it loses. */
export const Keep = {
  /** The head stays on the player's look (a hang does; a vault does not). */
  AIM: 1,
  /** The gait bob keeps running even though the body is airborne (wallrun). */
  BOB: 2,
  /**
   * The standing-doll blend keeps running even though the move owns the pose.
   *
   * `Suppress.BODY` reads the tone lanes as fully toned, which is right for a
   * move that is a rig-driven SEQUENCE — a mantle, a vault — where a doll
   * trailing behind the pose would fight it. A HANG is not that: the arms are
   * IK'd onto a real lip and the legs are simply hanging, so the honest thing
   * for them to follow is gravity (ADR 0063).
   *
   * Whole-module, and it does not need to be finer: the SIM decides which
   * parts are physical by what it does to the tone, and a lane left at 1 has a
   * blend weight of exactly 0. A hang drops only its leg lanes; a mantle takes
   * them straight back.
   */
  DOLL: 4,
} as const

export interface MoveModule {
  readonly name: string
  /** Every `AnimState` this module owns. Hang owns two (HANG and MANTLE). */
  readonly states: readonly number[]
  readonly suppresses: number
  readonly keeps: number
  /** Targets COMPOSE over the locomotion gait rather than replacing it — the
   *  wallrun keeps pumping a real run inside its root tilt. */
  readonly overGait?: boolean
  /** Blend lifecycle. Runs EVERY frame, active or not, because blends have to
   *  decay after exit; the module reads `active` to know which way to ease. */
  update?(inst: RigInst, ent: EntityInst, dt: number, ctx: PoseCtx, active: boolean): void
  /** FK writer — owns the pose while active. */
  targets?(t: Targets, inst: RigInst, ent: EntityInst): void
  /**
   * The speed the GAIT should run at while this move is active, when it is
   * not the horizontal one. The driver advances phase, sizes the swing and
   * grades run/sprint off horizontal speed, which is right for every body on
   * the ground and for a run along a wall — and wrong for a run UP one, where
   * the horizontal speed is nil and the legs would freeze mid-stride. Absent
   * means horizontal, so no existing move changes by a bit.
   */
  gaitSpeed?(inst: RigInst, vx: number, vy: number, vz: number): number
  /** Arm pass — the ONE hook dispatched only for the ACTIVE move, because it
   *  competes with wield/carry for the same bones and two modules reaching for
   *  an arm at once is not a decay, it is a fight. */
  arms?(ctx: PoseCtx, world: SimWorld, inst: RigInst, swayX: number, bobY: number): void
  /** Whole-skeleton root tilt, applied at write-out. Like `update`, this runs
   *  EVERY frame — the module self-gates on its own blend so the tilt decays
   *  out after the state ends. Dispatching it only while active leaves the
   *  body tipped, which is exactly the byte-level golden drift this refactor
   *  produced on its first run. */
  rootTilt?(ctx: PoseCtx, inst: RigInst): void
  /** A free-hand overlay that runs AFTER wield/carry have taken their arms.
   *  Every frame, self-gated, for the same reason as `rootTilt`. Both free-hand
   *  flags are passed and the module picks — which hand a wallrun uses is
   *  wallrun's business, not the driver's. */
  freeArm?(
    ctx: PoseCtx, world: SimWorld, inst: RigInst, rec: BodyRec,
    freeL: boolean, freeR: boolean, vx: number, vz: number,
    swayX: number, bobY: number, dt: number,
  ): void
}

/**
 * The per-frame lookup: which module owns this tick, plus the aggregates the
 * driver used to compute from state names.
 */
export interface MoveFrame {
  /** The module whose state is active, if any. */
  active: MoveModule | undefined
  /** A move owns the pose — the old `climbing`. */
  ownsBody: boolean
  ownsArms: boolean
  blocksHover: boolean
  keepsAim: boolean
  keepsBob: boolean
  keepsDoll: boolean
}

const NONE: MoveFrame = {
  active: undefined,
  ownsBody: false,
  ownsArms: false,
  blocksHover: false,
  keepsAim: false,
  keepsBob: false,
  keepsDoll: false,
}

/** The driver's default: a rig that declares nothing has no moves. */
export const NO_MOVES: readonly MoveModule[] = []

export function moveFrame(moves: readonly MoveModule[], animState: number): MoveFrame {
  for (const m of moves) {
    if (!m.states.includes(animState)) continue
    return {
      active: m,
      ownsBody: (m.suppresses & Suppress.BODY) !== 0,
      ownsArms: (m.suppresses & Suppress.ARMS) !== 0,
      blocksHover: (m.suppresses & Suppress.HOVER) !== 0,
      keepsAim: (m.keeps & Keep.AIM) !== 0,
      keepsBob: (m.keeps & Keep.BOB) !== 0,
      keepsDoll: (m.keeps & Keep.DOLL) !== 0,
    }
  }
  return NONE
}
