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
/**
 * Root lift at full prone, in METRES on the canonical body (scaled by the
 *  body's height factor): a prone body pivoting about the capsule's centre —
 *  which the sim holds `SWIM_SINK` under the surface — would have its back
 *  under too.
 *
 * THIS AND `SWIM_SINK` ARE A PAIR, and moving one alone is what put a swimmer
 * on top of the water and then under it. Both were set off drawn BONE heights
 * against the waterline, read in the mere at 0.62 sink (`boneWorldOf`):
 *
 *   treading (unchanged, and right)  pelvis −0.55, chest −0.21, shoulders
 *                                    −0.02, neck +0.02, head +0.09
 *   prone at 0.42                    the whole body −0.16 … −0.21: flat, but
 *                                    submerged — a swimmer under the surface
 *   prone at 0.53                    chest −0.06, head −0.05, pelvis −0.10:
 *                                    the back breaks the water, the hips ride
 *                                    just under, the head reads
 */
const SWIM_LIFT = 0.53
/**
 * THE SURFACE'S OWN MOVEMENT. A body held at an exact depth by a spring reads
 * as a prop on a shelf — a real swimmer rises and settles with the stroke and
 * the water. Two beats, neither of which the sim should carry (they are look,
 * and the sim's height is what the camera and the collider ride):
 *
 *   BOB   a slow rise and fall, strongest treading — a body keeping its head
 *         up moves more than one laid out.
 *   ROLL  the crawl's own roll about the swimming axis. A front crawl rolls
 *         30-45° each stroke; a body that does not roll reads as a plank
 *         being towed. Half rate of the bob, because a roll is one per STROKE
 *         and the bob is one per breath, and phase-shifted so the two are
 *         never at their extremes together.
 */
const SWIM_BOB = 0.045
const SWIM_BOB_HZ = 0.55
const SWIM_ROLL = 0.34
const SWIM_ROLL_HZ = 0.42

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
  // Its own clock rather than `inst.idle`, which resets on a state change —
  // a swimmer who breaks stroke should not have the water jump under them.
  s.bob += dt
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
  // The crawl's roll, about the yaw frame's FORWARD axis — the axis the body
  // was just laid along, so this is roll for a swimmer and lean for a treader,
  // which is why it is weighted by `prone`.
  const roll = Math.sin(s.bob * SWIM_ROLL_HZ * Math.PI * 2) * SWIM_ROLL * s.prone * w
  if (roll !== 0) {
    ctx.vB.set(0, 0, 1).applyQuaternion(ctx.qB)
    ctx.qA.setFromAxisAngle(ctx.vB, roll)
    ctx.qB.premultiply(ctx.qA)
  }
  ctx.vA.y += SWIM_LIFT * inst.body.height * s.prone * w
  // …and the water under all of it. Strongest treading, where a body is
  // fighting to stay up rather than lying on the surface.
  ctx.vA.y += Math.sin(s.bob * SWIM_BOB_HZ * Math.PI * 2) * SWIM_BOB * inst.body.height * (1 - 0.55 * s.prone) * w
}
