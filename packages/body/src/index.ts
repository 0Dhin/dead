// @schizo/body — fy's player-character machinery as a tuning-parameterized
// library: the pawn def factory (pawnEntity), the render rig (pawnView), and
// the moves/abilities/shared/state modules so worlds can compose custom
// characters from the same machinery. The crash ragdoll is not a separate
// entity since schizo ADR 0027 — the pawn's own standing doll (doll.ts) takes the
// body over on a crash, so there is no crash double to register.
import type { InteractionPolicy, PawnOptions } from '@schizo/client'
import { DEFAULT_PAWN_TUNING, type PawnTuning } from './tuning'
import { canCarry } from './shared'

export { crowdSep, pawnEntity } from './pawn'
export { pawnView } from './view'
// Default humanoid identity — also importable env-neutrally from
// `@schizo/body/identity` (engine-only) for the world's schizo.config.ts.
export { humanoidIdentity } from './identity'
export { DEFAULT_PAWN_TUNING, resolvePawnTuning, type LocomotionFeel, type PawnTuning } from './tuning'
export * from './state'
export * from './shared'
export * from './moves'
export * from './abilities'
// The active-ragdoll machinery (schizo ADR 0026): the shared anatomy + muscles, the
// standing doll, and the sim drive pose — exported so worlds composing custom
// characters get the same physical body the stock pawn carries.
export * from './muscle'
export * from './doll'
export * from './struck'
// The block's one-shot id (ADR 0089): content dresses it on the pawn's rig.
export { ACTION_BLOCKED, octantOf } from './damage'
export * from './drive'

/** The client-side aim/cursor rules for a pawn with this tuning — the cursor
 *  probe classifies targets with exactly the numbers/predicates the pawn
 *  script acts on (see tuning GRAB_RANGE/INTERACT_RANGE + shared canCarry). */
export const pawnInteraction = (t: PawnTuning): InteractionPolicy => ({
  grabRange: t.GRAB_RANGE,
  interactRange: t.INTERACT_RANGE,
  canCarry: (hit) => canCarry(t, hit),
  assistRange: t.PICKUP_ASSIST_RANGE,
  assistDot: t.PICKUP_ASSIST_DOT,
})

/** The PawnOptions bundle for createSchizoApp: camera eye heights and the
 *  foot-plant capsule halves come from the SAME tuning the sim def uses, so
 *  the render side cannot drift from the pawn's geometry. */
export const pawnAppOptions = (t: PawnTuning = DEFAULT_PAWN_TUNING): PawnOptions => ({
  def: 'pawn',
  eyeHeight: t.EYE_HEIGHT,
  eyeHeightCrouched: t.EYE_HEIGHT_CROUCHED,
  capsuleHalf: t.CAPSULE_HALF,
  capsuleHalfCrouched: t.CAPSULE_HALF_CROUCHED,
  interaction: pawnInteraction(t),
  // schizo ADR 0027: crashes resolve on the pawn's own doll — no crash-out entity,
  // so the app must not demand one in the world's defs.
  ragdollDef: null,
})

// The get-up clips, for the anim editor (site/studio/anim). Exported as DATA
// so a tool can read the key tables and write them back; the sim reaches them
// through `behaviors.ts`, not here.
export { CLIPS, Grip, clipId, type GetupClip, type GetupKey } from './getup'
