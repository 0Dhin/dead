// TEST FIXTURE — the engine's OWN pawn, deliberately independent of
// @schizo/body: engine tests need *a* possessable biped to exercise seats,
// wield pairs and anim lanes, not the shipped character (whose churn would
// otherwise break engine tests). Do not sync it with packages/body.
//
// The player pawn as a self-contained module (schizo ADR 0010): the slim def lives in
// player.ts, its constants in tuning.ts, flat state in state.ts, cross-cutting
// helpers in shared.ts, and the traversal states / ability tail in moves/ and
// abilities/. This barrel is the public surface — promoting player.ts to a
// directory is transparent because `./player` resolves here (schizo ADR 0010), so the
// registry and the client keep importing the same names.
export { default } from './player'
export {
  CAPSULE_HALF,
  CAPSULE_HALF_CROUCHED,
  CAPSULE_HEIGHT,
  CROUCH_HEIGHT,
  EYE_HEIGHT,
  EYE_HEIGHT_CROUCHED,
  GRAB_RANGE,
  HANG_DROP,
  INTERACT_RANGE,
  VAULT_TICKS,
} from './tuning'
export { canCarry } from './shared'
