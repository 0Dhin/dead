import { AnimFlags, AnimState } from '@schizo/engine'
import type { PoseClipCtx } from '@schizo/client/def'
import { band, type Angles } from '../clips/rig.view'
import { applyCutBeat, beat } from './gait-clips.view'

/**
 * THE PAWN'S BEATS — what happens AT an edge, and the two things a body does
 * at speed that no weight can describe.
 *
 * Everything in `gait-clips.view.ts` is a STANCE and everything in
 * `pose-clips.view.ts` is a REACTION with a physical envelope. These are
 * neither: they are quarter-second events at a change of state — a wall
 * caught, a wall kicked off, a wall let go of, a pack that has just cut —
 * and two fired reactions the rig clocks the way it clocks a landing: the
 * SKID of a body pulling up from a sprint, and the PIVOT of one cutting hard
 * at speed (ADR 0108).
 *
 * All of it is ADDED to whatever pose is already there, on a sine envelope.
 * A beat is a thing that happens TO a body, not a pose of its own; added, it
 * composes over the walk, the air, the wield and the landing without any of
 * them standing down, and it is over before anything could argue with it.
 *
 * Rig sign conventions, because every number here is one: on the upright
 * bones (belly, chest, head) +x is BACK and +y is a turn LEFT and +z a roll
 * LEFT; on the hanging bones (thighs, arms) +x is FORWARD; a shin is bent by
 * a negative x; an arm splays OUT on −z (left) / +z (right).
 */

/** An offset added to a bone's target. */
const tip = (t: Angles, bone: string, x: number, y = 0, z = 0): void => {
  if (x === 0 && y === 0 && z === 0) return // an untouched bone stays untouched — its owner may be counting on that
  const e = t[bone] ?? (t[bone] = {})
  if (x !== 0) e.x = (e.x ?? 0) + x
  if (y !== 0) e.y = (e.y ?? 0) + y
  if (z !== 0) e.z = (e.z ?? 0) + z
}

/** In over `inn`, held for `hold`, out over `out` (smoothstepped both ends). */
const envelope = (clock: number, inn: number, hold: number, out: number): number => {
  if (clock < 0) return 0
  if (clock < inn) return band(clock, 0, inn)
  if (clock < inn + hold) return 1
  return 1 - band(clock, inn + hold, inn + hold + out)
}

const onWall = (s: number): boolean => s === AnimState.WALLRUN || s === AnimState.WALLCLIMB

// ── THE WALL CATCH (ADR 0109) ──────────────────────────────────────────────
/** Seconds the catch reads for, and how hard. A run along a wall throws the
 *  OUTER arm up and wide for balance while the inner leg tucks onto the face;
 *  a run UP one throws both arms up the wall. */
const CATCH_S = 0.22
const CATCH_ARM = 0.45
const CATCH_ARM_OUT = 0.5
const CATCH_TUCK = 0.35
const CATCH_DIP = 0.08

// ── THE KICK ───────────────────────────────────────────────────────────────
/** Off a sideways run: the wall-side leg has just pushed and is straight
 *  behind, the other knee drives up, both arms throw toward the exit and the
 *  chest turns away from the wall. Off a climb: a backwards leap — the body
 *  tucks and arches, arms up, head back. */
const KICK_S = 0.3
const KICK_PUSH = 0.35
const KICK_DRIVE = 0.5
const KICK_ARM = 0.5
const KICK_TWIST = 0.25
const KICK_TUCK = 0.7
const KICK_ARCH = 0.25

// ── THE PEEL ───────────────────────────────────────────────────────────────
/** Letting go of a wall: arms up and wide, the back arches, the legs
 *  straighten and trail — a body falling backwards off the thing it was on. */
const PEEL_S = 0.35
const PEEL_ARM = 0.7
const PEEL_ARM_OUT = 0.4
const PEEL_ARCH = 0.2

/** The catch, on the ground lane: the rig tells content a body on a wall is
 *  on the ground (ADR 0091), so this is where a wall's first beat lands. */
export function applyWallBeats(t: Angles, c: PoseClipCtx): void {
  if (!onWall(c.state)) return
  const e = beat(c.stateT, CATCH_S)
  if (e <= 0.001) return
  const free = 1 - c.wield
  tip(t, 'belly', -CATCH_DIP * 0.4 * e)
  tip(t, 'chest', -CATCH_DIP * 0.6 * e)
  if (c.state === AnimState.WALLCLIMB) {
    tip(t, 'chest', 0.1 * e)
    tip(t, 'head', 0.1 * e)
    tip(t, 'armL', -CATCH_ARM * e * free, 0, -CATCH_ARM_OUT * 0.4 * e * free)
    tip(t, 'armR', -CATCH_ARM * e * free, 0, CATCH_ARM_OUT * 0.4 * e * free)
    return
  }
  const left = (c.flags & AnimFlags.WALLRUN_L) !== 0
  const outer = left ? 'R' : 'L'
  const inner = left ? 'L' : 'R'
  tip(t, `arm${outer}`, -CATCH_ARM * e * free, 0, (outer === 'L' ? -1 : 1) * CATCH_ARM_OUT * e * free)
  tip(t, `thigh${inner}`, CATCH_TUCK * e)
  tip(t, `shin${inner}`, -CATCH_TUCK * 1.1 * e)
}

/** The kick, the peel and the cut, on the air lanes: a leap whose previous
 *  state was a wall is a kick; a fall whose previous state was a wall is a
 *  peel; a fall whose previous state was flight is a cut. */
export function applyAirBeats(t: Angles, c: PoseClipCtx): void {
  const free = 1 - c.wield
  if (c.mode === 'air' && onWall(c.prevState)) {
    const e = beat(c.stateT, KICK_S)
    if (e <= 0.001) return
    if (c.prevState === AnimState.WALLCLIMB) {
      for (const side of ['L', 'R'] as const) {
        tip(t, `thigh${side}`, KICK_TUCK * e)
        tip(t, `shin${side}`, -KICK_TUCK * 1.3 * e)
        tip(t, `arm${side}`, -KICK_ARM * 1.2 * e * free, 0, (side === 'L' ? -1 : 1) * 0.3 * e * free)
      }
      tip(t, 'belly', KICK_ARCH * 0.4 * e)
      tip(t, 'chest', KICK_ARCH * 0.6 * e)
      tip(t, 'head', KICK_ARCH * 1.2 * e)
      return
    }
    const left = (c.prevFlags & AnimFlags.WALLRUN_L) !== 0
    const wall = left ? 'L' : 'R'
    const other = left ? 'R' : 'L'
    tip(t, `thigh${wall}`, -KICK_PUSH * e)
    tip(t, `shin${wall}`, KICK_PUSH * e)
    tip(t, `thigh${other}`, KICK_DRIVE * e)
    tip(t, `shin${other}`, -KICK_DRIVE * 0.8 * e)
    tip(t, 'armL', -KICK_ARM * e * free)
    tip(t, 'armR', -KICK_ARM * e * free)
    // Away from the wall: off a LEFT wall the body turns RIGHT (−y).
    const away = left ? -1 : 1
    tip(t, 'chest', 0, KICK_TWIST * away * e)
    tip(t, 'head', 0, KICK_TWIST * 1.5 * away * e)
    return
  }
  if (c.mode === 'fall') {
    if (onWall(c.prevState)) {
      const e = beat(c.stateT, PEEL_S)
      if (e <= 0.001) return
      for (const side of ['L', 'R'] as const) {
        tip(t, `arm${side}`, -PEEL_ARM * e * free, 0, (side === 'L' ? -1 : 1) * PEEL_ARM_OUT * e * free)
        tip(t, `thigh${side}`, -0.15 * e)
      }
      tip(t, 'belly', PEEL_ARCH * 0.4 * e)
      tip(t, 'chest', PEEL_ARCH * 0.6 * e)
      tip(t, 'head', PEEL_ARCH * 0.75 * e)
      return
    }
    applyCutBeat(t, c)
  }
}

// ── THE SKID (ADR 0108) ────────────────────────────────────────────────────
/**
 * A body pulling up from a sprint plants a foot ahead and leans BACK over it,
 * arms coming forward and up to brake, hips dropping (the rig's own settle
 * dips the pelvis and the leg IK bends to reach). Held for a beat, then it
 * recovers — and the recovery overshoots forward a little, the way a body
 * that has just thrown its weight back comes off the plant.
 *
 * The lean is the torso's whether or not there is a gun: the momentum overlay
 * already rocks an armed body back, and a sprint stop with a rifle is a stop.
 * The ARMS are the wield's, as always.
 *
 * Asymmetric by `skidDir` — which foot the gait had out front at the plant:
 * the chest turns a little toward the planted foot and that side's arm leads.
 */
const SKID_IN = 0.05
const SKID_HOLD = 0.2
const SKID_OUT = 0.45
/** How much of the skid a stop from a jog gets, against a full sprint's. */
const SKID_FLOOR = 0.4
const SKID_LEAN = 0.34
const SKID_HEAD = 0.22
const SKID_ARM_FWD = 0.55
const SKID_ARM_OUT = 0.3
const SKID_ELBOW = 0.4
const SKID_TWIST = 0.14
/** The forward overshoot as the body comes off the plant (rad), on the tail. */
const SKID_RECOVER = 0.07

export function applySkid(t: Angles, c: PoseClipCtx): void {
  if (c.skidSev <= 0.02) return
  const env = envelope(c.skidT, SKID_IN, SKID_HOLD, SKID_OUT)
  const tail = c.skidT > SKID_IN + SKID_HOLD ? beat(c.skidT - SKID_IN - SKID_HOLD, SKID_OUT * 1.4) : 0
  if (env <= 0.001 && tail <= 0.001) return
  const w = env * (SKID_FLOOR + (1 - SKID_FLOOR) * c.skidSev)
  const free = 1 - c.wield
  const dir = c.skidDir
  tip(t, 'belly', SKID_LEAN * 0.4 * w - SKID_RECOVER * 0.4 * tail)
  tip(t, 'chest', SKID_LEAN * 0.6 * w - SKID_RECOVER * 0.6 * tail, SKID_TWIST * dir * w)
  // The eyes stay level against the lean.
  tip(t, 'head', -SKID_HEAD * w)
  for (const side of ['L', 'R'] as const) {
    const lead = (side === 'L' ? 1 : -1) === dir ? 1.2 : 0.8
    tip(t, `arm${side}`, SKID_ARM_FWD * lead * w * free, 0, (side === 'L' ? -1 : 1) * SKID_ARM_OUT * w * free)
    tip(t, `foreArm${side}`, SKID_ELBOW * w * free)
  }
}

// ── THE PIVOT (ADR 0108) ───────────────────────────────────────────────────
/**
 * A turn taken at a sprint is a plant and a push, not a lean. The body rolls
 * hard INTO the new direction, the head snaps to it, the inside arm swings
 * across the body and the outside one back — and the rig drops the hips for
 * the plant. Over the bank the gait already carries, which is the lean; this
 * is the beat.
 */
const PIVOT_IN = 0.06
const PIVOT_HOLD = 0.18
const PIVOT_OUT = 0.4
const PIVOT_FLOOR = 0.45
const PIVOT_ROLL = 0.3
const PIVOT_HEAD = 0.5
const PIVOT_ARM_IN = 0.6
const PIVOT_ARM_ACROSS = 0.3
const PIVOT_ARM_OUT = 0.4

export function applyPivot(t: Angles, c: PoseClipCtx): void {
  if (c.pivotSev <= 0.02) return
  const env = envelope(c.pivotT, PIVOT_IN, PIVOT_HOLD, PIVOT_OUT)
  if (env <= 0.001) return
  const w = env * (PIVOT_FLOOR + (1 - PIVOT_FLOOR) * c.pivotSev)
  const free = 1 - c.wield
  const dir = c.pivotDir // +1 = the turn is to the LEFT
  tip(t, 'pelvis', 0, 0, PIVOT_ROLL * 0.3 * dir * w)
  tip(t, 'belly', 0, 0, PIVOT_ROLL * 0.4 * dir * w)
  tip(t, 'chest', 0, PIVOT_HEAD * 0.3 * dir * w * free, PIVOT_ROLL * 0.6 * dir * w)
  tip(t, 'head', 0, PIVOT_HEAD * dir * w * free, -PIVOT_ROLL * 0.4 * dir * w)
  const inside = dir > 0 ? 'L' : 'R'
  const outside = dir > 0 ? 'R' : 'L'
  // The inside arm swings forward and ACROSS (inward is +z on the left arm,
  // −z on the right); the outside arm swings back and out.
  tip(t, `arm${inside}`, PIVOT_ARM_IN * w * free, 0, (inside === 'L' ? 1 : -1) * PIVOT_ARM_ACROSS * w * free)
  tip(t, `arm${outside}`, -PIVOT_ARM_OUT * w * free, 0, (outside === 'L' ? -1 : 1) * PIVOT_ARM_OUT * w * free)
  tip(t, `foreArm${inside}`, 0.3 * w * free)
}

// ── THE LEAD ───────────────────────────────────────────────────────────────
/**
 * A body going somewhere new looks there before it gets there. The rig's
 * momentum overlay turns the head by the FACING's rate, and that is blind to
 * a turn taken by travel — strafing round a corner measures 0.00 on it. This
 * reads the lead (live heading off the smoothed path), which sees the curve
 * the instant it begins. Gated by the gun: an aiming body looks down its
 * sights, whatever its feet are doing.
 */
const LEAD_GAIN = 0.35
const LEAD_MAX = 0.4
const LEAD_CHEST = 0.25

export function applyLead(t: Angles, c: PoseClipCtx): void {
  if (c.state !== AnimState.NORMAL) return
  const moving = band(c.speed, 1, 3) * (1 - c.wield)
  if (moving <= 0.01) return
  const yaw = Math.max(-LEAD_MAX, Math.min(LEAD_MAX, c.lead * LEAD_GAIN)) * moving
  if (Math.abs(yaw) < 0.001) return
  tip(t, 'head', 0, yaw)
  tip(t, 'chest', 0, yaw * LEAD_CHEST)
}
