/**
 * `@schizo/client/anim` — Layer 1 of the animation system: the
 * morphology-agnostic primitives that profiles and custom rig drivers
 * compose. Nothing here knows any creature; the built-in humanoid (fy's
 * biped, `pose: 'biped'`) is the reference consumer, custom drivers
 * (`pose: 'custom'`, see CustomRigCtx in ./def) are the extension point —
 * a quadruped is these pieces + a driver in the creature's own
 * `anim/*.view.ts` files, never a framework change.
 *
 * Layering (the plan's three layers):
 *   L1 (here)      — IK, gait math, springs, pose tables, the FK toolkit.
 *   L2 (profiles)  — a creature-kind's states/overlays/tuning. The humanoid
 *                    profile currently lives inside the biped driver
 *                    (rig.ts) pending its extraction; custom drivers ARE
 *                    hand-rolled L2.
 *   L3 (bindings)  — a view's `rig`/`avatar` fields.
 */

// Two-bone IK (legs, arms — any 2-link chain) + the euler blend helper.
export { blendAngle, solveTwoBone } from './render/rig/ik'
// Foot-plant locomotion IK (biped-tuned today; per-leg by construction).
export { footPlant, type CapsuleDims } from './render/rig/foot-ik'
// The shared FK scratch + pose toolkit (bone-local compose, ground probes,
// chest frames, arm reaches) — one instance per driver, passed by reference.
export { PoseCtx } from './render/rig/ctx'
// FK locomotion generators (gait/air/idle) — biped bone names, but the
// phase/duty-cycle math inside is the reference for any gait.
export { airTargets, gaitTargets, idleTargets } from './render/rig/poses'
// Always-on body-language writers.
export {
  aimPitchOverlay,
  aimStanceOverlay,
  crouchOverlay,
  hardLandOverlay,
  momentumOverlay,
  recoilOverlay,
  wallAvoidOverlay,
  wallBraceOverlay,
} from './render/rig/overlays'
// Pose tables + tuning helpers.
export { applyPose, mixTuning, type Euler3, type HandPose, type PoseTable } from './render/rig/tuning'
export type { RigInst } from './render/rig/types'

/**
 * Critically-damped-ish spring for secondary motion (tails, ears, antennae,
 * dangling gear). Semi-implicit Euler with a capped step so a throttled tab
 * can't explode it (the camera-juice lesson).
 */
export class Spring {
  value = 0
  vel = 0
  constructor(
    /** Angular frequency (rad/s) — stiffness. */
    private freq = 12,
    /** Damping ratio (1 = critical; <1 overshoots — livelier). */
    private zeta = 0.6,
  ) {}
  update(target: number, dt: number): number {
    const sdt = Math.min(dt, 0.05)
    this.vel += (-this.freq * this.freq * (this.value - target) - 2 * this.zeta * this.freq * this.vel) * sdt
    this.value += this.vel * sdt
    if (!Number.isFinite(this.value + this.vel)) {
      this.value = target
      this.vel = 0
    }
    return this.value
  }
}
