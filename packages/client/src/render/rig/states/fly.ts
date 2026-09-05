import { AnimState, ease, smoothstep, type EntityInst } from '@schizo/engine'
import type { RigInst } from '../types'
import type { PoseCtx } from '../ctx'

/**
 * FLIGHT (ADR 0106) — what the RIG adds to a body being carried by a pack.
 *
 * The pose is content's: `RigDef.poseClip` sees `mode: 'hover'` and lays the
 * pawn's baked hover and flight over the driver's hover stance
 * (`pawn/gait-clips.view.ts`). What content cannot do is turn the whole
 * skeleton, because a clip's root is the sim's to own — so this module does
 * the one thing that is the rig's, exactly as the swim does: pitch the body
 * into its travel as it picks up speed, and roll it into a turn.
 *
 * The pitch is what makes the pack READ. The thrusters are drawn off the
 * chest, so a body tipped forward tips its exhaust back, and the flame says
 * the thing that is pushing you forward is the thing on your back. Before this
 * the flier hung upright at cruise and the fire pointed straight down.
 *
 * ── AND IT LEANS INTO THE TRAVEL, NOT INTO THE FACING (ADR 0111) ──────────
 *
 * The pawn flies where it LOOKS — thrust steering is look-relative and the
 * body's yaw is the player's — so travel and facing are independent, and a
 * jetpack going sideways or backwards is a body facing one way while being
 * dragged another. A lean taken off scalar speed leans forward for all four
 * directions, and three of them are wrong. So the travel is decomposed in the
 * body's own frame and the lean is TWO axes: pitch by the forward fraction
 * (SIGNED, so a backward burn arches back) and roll by the lateral one, over
 * the bank a turn already gives. That is the gait's own idiom — it has banded
 * its lean and its swing on `fwdFrac`/`latFrac` since it was written — applied
 * one state over, and it costs no clip the bank does not have.
 *
 * Every hook self-gates on its own blend, which is what keeps the goldens
 * where they are for a body that never flies.
 */

// --- Flight feel. Private to this move (ADR 0005): nothing else reads one.
/** Weight ease (1/s): in over a beat rather than on the frame the engine
 *  lights, out slower — a cut throttle does not snap the body upright. */
export const FLY_EASE_IN = 6
export const FLY_EASE_OUT = 4
/** Whole-skeleton pitch into the travel at full cruise (rad, ~31°). The ask
 *  was "bend forward slightly", and this is the pitch at which the exhaust
 *  reads as driving the body without the body reading as a diver. */
export const FLY_PITCH_MAX = 0.55
/** m/s at which the lean is full. The pack's own level cruise is 8.2
 *  (`THRUST_STEER` against `THRUST_DRAG`, measured), so a committed cruise is
 *  committed a little before the machine runs out of push. */
export const FLY_PITCH_SPEED = 7
/** …and the ROLL into a sideways drift at that speed (rad, ~26°). Under the
 *  pitch: a body thrust sideways banks like a plane, and a bank as deep as a
 *  forward dive would put the pack's exhaust out sideways under a hip. */
export const FLY_ROLL_MAX = 0.45
/** …and under which a flier is holding station and hangs upright. */
export const FLY_PITCH_STILL = 0.8
/** Extra pitch per m/s² of FELT horizontal acceleration, clamped: a surge
 *  dips the nose and a release flares it back. Small — the surge is already
 *  in content's inertia layer; this is the whole body agreeing with it. */
export const FLY_PITCH_ACCEL = 0.012
export const FLY_PITCH_ACCEL_MAX = 0.18
/** 1/s the pitch tracks its target — the body is heavy, the machine is not. */
export const FLY_PITCH_EASE = 5
/** Fraction of the pitch given up with a weapon in hand. The wield IK reaches
 *  a level gun from the pitched chest, and past this much pitch the reach
 *  reads as a stretch rather than a hold. */
export const FLY_ARMED = 0.35
/** Roll into a turn (rad per rad/s of yaw rate), clamped, eased. Rig sign:
 *  a positive yaw rate is a turn to the LEFT. */
export const FLY_BANK = 0.16
export const FLY_BANK_MAX = 0.35
export const FLY_BANK_EASE = 6

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v)

/** Blend lifecycle, the eased pitch and the eased bank — off the driver's own
 *  smoothed velocity, felt acceleration and yaw rate. */
export function updateFly(inst: RigInst, ent: EntityInst, dt: number): void {
  const f = inst.fly
  const active = ent.animState === AnimState.FLY
  f.blend = ease(f.blend, active ? 1 : 0, dt, active ? FLY_EASE_IN : FLY_EASE_OUT)
  if (!active && f.blend < 1e-3) {
    f.blend = 0
    f.pitch = 0
    f.roll = 0
    return
  }
  const speed = Math.sqrt(inst.svx * inst.svx + inst.svz * inst.svz)
  const cruise = smoothstep(clamp((speed - FLY_PITCH_STILL) / (FLY_PITCH_SPEED - FLY_PITCH_STILL), 0, 1))
  // WHICH WAY, in the body's own frame. The driver derives the same pair for
  // its gait; this reads the facing it published (`RigInst.faceX/faceZ`),
  // because a move's update runs before the root frame is composed.
  let fwdFrac = 1
  let latFrac = 0
  if (speed > 0.01) {
    fwdFrac = (inst.faceX * inst.svx + inst.faceZ * inst.svz) / speed
    latFrac = (-inst.faceZ * inst.svx + inst.faceX * inst.svz) / speed
  }
  // The surge is a change in the SCALAR speed, so it says how hard and not
  // which way; pointing it along the travel is what keeps a backward burn
  // arching back rather than nodding forward.
  const surge = clamp(inst.accel * FLY_PITCH_ACCEL, -FLY_PITCH_ACCEL_MAX, FLY_PITCH_ACCEL_MAX) * fwdFrac
  const armed = 1 - FLY_ARMED * inst.wieldBlend
  f.pitch = ease(f.pitch, (cruise * FLY_PITCH_MAX * fwdFrac + surge) * armed, dt, FLY_PITCH_EASE)
  // The bank is the turn's PLUS the drift's: a body pushed sideways tips that
  // way whether or not it is also turning. Rig roll sign: +z rolls LEFT, and
  // a drift to the RIGHT (+latFrac) banks right, so the drift term is
  // subtracted.
  const bank = clamp(inst.yawRate * FLY_BANK, -FLY_BANK_MAX, FLY_BANK_MAX)
  f.roll = ease(f.roll, bank - cruise * FLY_ROLL_MAX * latFrac * armed, dt, FLY_BANK_EASE)
}

/** The whole-skeleton pitch and bank — the wallrun's root-tilt slot. Mutates
 *  `ctx.qB` in place immediately before the driver's `mRoot.compose`. */
export function flyRootTilt(ctx: PoseCtx, inst: RigInst): void {
  const f = inst.fly
  if (f.blend <= 0.001) return
  const w = smoothstep(f.blend)
  // Both axes off the yaw-only root, BEFORE either turn is applied: the bank
  // is about the direction of travel, not about a pitched body's own nose.
  ctx.vB.set(1, 0, 0).applyQuaternion(ctx.qB) // yaw-frame right
  ctx.vG.set(0, 0, -1).applyQuaternion(ctx.qB) // facing = travel (flight is look-relative)
  // A positive angle about the right axis tips the top BACKWARD; forward is
  // the negative (the swim's convention).
  ctx.qA.setFromAxisAngle(ctx.vB, -f.pitch * w)
  ctx.qB.premultiply(ctx.qA)
  // A positive angle about the travel axis tips the top toward the RIGHT
  // (the wallrun's measurement); a left turn banks left, so the negative.
  ctx.qA.setFromAxisAngle(ctx.vG, -f.roll * w)
  ctx.qB.premultiply(ctx.qA)
}
