import { ease, smoothstep, type SimWorld } from '@schizo/engine'
import type { RigInst } from '../types'
import type { PoseCtx } from '../ctx'

/**
 * SWIM (ADR 0105) — what the RIG adds to a swimmer whose limbs are the pawn's
 * own baked clips.
 *
 * The sim holds the capsule's centre a set depth under the surface and says
 * SWIM. The pose is content's: `RigDef.poseClip` sees `mode: 'swim'` and lays
 * the authored tread and crawl over the driver's base (`pawn/swim-clips.view.ts`).
 * What content cannot do is turn the whole skeleton, because a clip's root is
 * the sim's to own — so this module does the one thing that is the rig's:
 * pitch the body from a tread toward prone as it picks up speed, and lift the
 * root a little as it lays out, because a body pivoting flat about its hips
 * would put the head the sim keeps above the water under it.
 *
 * A move module (`stock-moves.ts`) rather than a driver branch, so a game
 * without water ships without it. Every hook self-gates on its own blend,
 * which is what keeps the goldens byte-identical.
 */

// --- Tunables
/** Blend in and out (1/s). Entry is a splash, exit is a scramble. */
const SWIM_EASE = 5
/** m/s at which the body is fully prone. Under the sim's swim pace, so a
 *  swimmer is laid out and only a paddler treads. */
const SWIM_PRONE_AT = 1.6
/** Forward pitch of the whole skeleton, treading and prone (rad). Measured
 *  off the bank's own clips: the tread is authored UPRIGHT (its root pitches
 *  1°) and the crawl PRONE (85–89°), with the head lifted ~50° off the
 *  torso to look ahead — so the lean here follows the clips, a touch short of
 *  flat so the face stays out of the water. */
const SWIM_PITCH_TREAD = 0.1
const SWIM_PITCH_PRONE = 1.42
/** Root lift at full prone, in METRES on the canonical body (scaled by the
 *  body's height factor): a prone body pivoting about the capsule's centre,
 *  which the sim holds `SWIM_SINK` under the surface, would have its back
 *  under too. Measured on the rig with 0.28 m: pelvis 6 cm under, chest at
 *  the line, head 4 cm over — a head and nothing else. 0.42 puts the hips a
 *  hand over the surface and the back clear of it. */
const SWIM_LIFT = 0.42

/** Blend lifecycle: the weight and the tread→crawl layout, off the driver's
 *  own smoothed velocity. */
export function updateSwim(inst: RigInst, active: boolean, dt: number): void {
  const s = inst.swim
  s.blend = ease(s.blend, active ? 1 : 0, dt, SWIM_EASE)
  if (!active && s.blend < 1e-3) {
    s.blend = 0
    s.prone = 0
    return
  }
  const speed = Math.sqrt(inst.svx * inst.svx + inst.svz * inst.svz)
  s.prone = ease(s.prone, Math.min(1, speed / SWIM_PRONE_AT), dt, 4)
}

/**
 * The arm pass. Owning the arms (`Suppress.ARMS`) means the wield, carry and
 * touch passes stand down, and the registry insists an owner provides the
 * pass it displaced — but a swimmer's arms are the clip's, with nothing in
 * the water to reach for, so this one has no IK to do. It exists so the
 * contract holds, and says so.
 */
export function swimArms(_ctx: PoseCtx, _world: SimWorld, _inst: RigInst, _swayX: number, _bobY: number): void {}

/** The whole-skeleton pitch and the lift — the wallrun's root-tilt slot. */
export function swimRootTilt(ctx: PoseCtx, inst: RigInst): void {
  const s = inst.swim
  if (s.blend <= 0.001) return
  const w = smoothstep(s.blend)
  const pitch = (SWIM_PITCH_TREAD + (SWIM_PITCH_PRONE - SWIM_PITCH_TREAD) * s.prone) * w
  // Yaw-frame RIGHT axis: a positive angle about it tips the top BACKWARD
  // (toward +z in a −z-facing frame), so forward is the negative.
  ctx.vB.set(1, 0, 0).applyQuaternion(ctx.qB)
  ctx.qA.setFromAxisAngle(ctx.vB, -pitch)
  ctx.qB.premultiply(ctx.qA)
  ctx.vA.y += SWIM_LIFT * inst.body.height * s.prone * w
}
