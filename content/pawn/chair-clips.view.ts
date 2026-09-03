import type { PoseClipCtx } from '@schizo/client/def'
import { band, type Angles } from '../clips/rig.view'

/**
 * THE PUSH — what a body does in a hand-propelled wheelchair
 * ([ADR 0095](../../docs/decisions/0095-a-wheelchair-is-not-a-small-car.md)).
 *
 * The rig hands a seated body ONE static posture and switches every other pass
 * off, which is the right answer for a truck driver: a hand on a wheel does not
 * move. It is the wrong answer for a machine somebody drives with their arms.
 * `PoseClipSource.seated` is the hook that lets this file have an opinion, and
 * `PoseClipCtx.posture` is how it knows the seat is a wheelchair rather than a
 * truck cab. Every other posture falls straight through.
 *
 * ── THE CYCLE, FROM THE LITERATURE ───────────────────────────────────────────
 *
 * Hand-rim propulsion is BI-PHASIC and the split is not even: a PUSH phase with
 * the hand on the rim taking about 30 % of the cycle, and a RECOVERY phase — 70
 * % — with the hand off it entirely. Four recovery patterns are described (arc,
 * single-loop, double-loop, semicircular); the SEMICIRCULAR one, where the hand
 * drops BELOW the rim and swings forward under it, is the efficient pattern and
 * the one that reads as a person who knows what they are doing. That is the one
 * authored here: through the push the elbow EXTENDS as the hand travels back
 * and down the rim; through the recovery it stays extended while the hand
 * swings low and forward, and only flexes late, to come up onto the top of the
 * rim for the next catch.
 *
 * ── WHAT DRIVES IT, AND WHY NOTHING IS ON THE WIRE ───────────────────────────
 *
 * The sim's stroke is a real state machine (`content/vehicles/wheelchair`) and
 * none of it reaches here — a rider is a passenger on its own anim lanes, and
 * the chair's script state has no way to a replica's renderer. It does not need
 * one. Both halves are functions of the same two published facts:
 *
 *  · `phase` — the rig's DISTANCE-driven cycle. A hand on a rim is the same
 *    problem as a foot on the ground: lock the cycle to metres travelled and it
 *    cannot slide, however the speed changes. One push per ~1.7 m, which is
 *    what a real stroke covers.
 *  · `accel` — "acceleration says what is being DONE to you" (ADR 0081). A
 *    wheelchair is only ever accelerated by a hand on a rim, so positive accel
 *    IS a stroke, and a hard negative one IS a palm clamped down on the rims.
 *    No flag could say it more truthfully than the physics already does.
 *
 * The honest limit: a long free COAST looks like a gentle stroke rather than a
 * body at rest, because `accel` there is a small negative that the amplitude
 * term reads as light work. It is a hand resting on a moving rim, which is what
 * a coasting rider's hands are doing anyway; and at the game's rolling
 * resistance (0.21 m/s², measured) a coast is a few seconds, not a state.
 */

// ── The cycle ────────────────────────────────────────────────────────────────

/**
 * Pushes per gait cycle. `phase` advances 2π per gait cycle and the pawn's
 * walk stride is ~1.35 m, so 0.6 puts one push every ~2.2 m of distance — plus
 * the constant term below, which lands the cadence at ~1.4 Hz at cruise and
 * ~0.85 Hz at a walking pace. Both are inside the measured range for hand-rim
 * propulsion (0.9–1.5 Hz).
 *
 * Exported so `site/test/chair-pose.test.ts` can sample exactly one cycle
 * rather than keeping a second copy of the number and drifting from it.
 */
export const PUSH_PER_GAIT = 0.6
/**
 * A CONSTANT floor under the cadence, in Hz — added, never blended in.
 *
 * Distance alone cannot carry the first stroke: pushing off from a standstill
 * is the most visible stroke there is and the chair has covered no ground yet,
 * so a purely distance-locked cycle would hold the arms still through exactly
 * the moment they are doing the most work. A blended-in clock term is worse
 * than useless — fading a wall clock out of a phase makes the sum run
 * BACKWARDS as the weight drops, and `idleT` is unbounded, so the arms would
 * whip. A constant is monotone by construction and costs one term.
 */
const IDLE_HZ = 0.45
/** Fraction of the cycle the hand is ON the rim. ~30 % is the measured split. */
const PUSH_END = 0.34
/** Where in the RECOVERY the hand bottoms out under the rim (the semicircle). */
const RECOVER_LOW_AT = 0.55

// ── The pose, in radians. +x on a hanging bone pitches it FORWARD, so the arm
// swings from a small positive (hand forward, on top of the rim) through zero
// (hanging) to negative (hand behind the hip, at the end of the push).

/** Catch: the hand lands on the rim just forward of top, elbow well bent. */
const CATCH_ARM = 0.16
const CATCH_ELBOW = 0.95
/** Release: the hand leaves the rim behind the hip, arm all but straight. */
const RELEASE_ARM = -0.34
const RELEASE_ELBOW = 0.06
/** The low point of the semicircular recovery — hand under the rim, arm
 *  extended, which is what distinguishes this from a hand retracing the rim. */
const RECOVER_ARM = -0.10
const RECOVER_ELBOW = 0.02
/** How far out the elbows carry. The handrims are beside the HIPS, not in
 *  front of the chest, so the arms never come inboard through the cycle. */
const ARM_OUT = 0.30
/** …and a touch further out at the catch, where the elbow is folded up. */
const CATCH_OUT = 0.07

/** Trunk flexion at the catch, extending through the push. A rider reaches
 *  forward into the stroke and comes upright out of it, and the torso is where
 *  most of the EFFORT reads from any distance. */
const CATCH_LEAN = 0.22
const RELEASE_LEAN = -0.02
/** The belly takes this share of the lean, so it hinges at the waist rather
 *  than folding at the ribs. */
const LEAN_BELLY = 0.55
/** …and the head comes back level against it, or the whole thing reads as a
 *  slump instead of a push (the carry stance's lesson, same bone). */
const HEAD_LEVEL = 0.7

/** Wrist through the push (gripping the rim) and through the recovery (open). */
const WRIST_GRIP = 0.3
const WRIST_OPEN = -0.12

// ── Effort and hands ─────────────────────────────────────────────────────────

/** Speed band the cycle fades up over: below this the chair is stopped and the
 *  hands rest on the rims where the posture put them. */
const ROLL_LO = 0.1
const ROLL_HI = 0.7
/** m/s² of felt acceleration that reads as a full-effort stroke. */
const WORK_HI = 0.55
const WORK_LO = -0.2
/** Amplitude a body at zero effort still carries — a hand riding a rim is not
 *  a frozen hand. */
const WORK_FLOOR = 0.22
/** Deceleration band that reads as PALMS ON THE RIMS rather than a coast. Well
 *  past the 0.21 m/s² of rolling resistance, so an ordinary coast never trips
 *  it and a rim grab always does. */
const BRAKE_LO = 0.6
const BRAKE_HI = 2.2
/** The braking pose: both arms down and slightly back, elbows locked, wrists
 *  clamped, body braced against the stop. */
const BRAKE_ARM = -0.06
const BRAKE_ELBOW = 0.45
const BRAKE_LEAN = -0.12

/** Yaw rate (rad/s) that reads as a full-lock turn — the point at which the
 *  inside hand has stopped pushing altogether and is riding its rim. */
const TURN_REF = 1.6
/** Torso roll into a turn, rad per rad/s. Under the rig's own walking BANK:
 *  a seated body cannot lean as far as a standing one. */
const TURN_LEAN = 0.06

const fract = (x: number): number => x - Math.floor(x)
const ease = (u: number): number => u * u * (3 - 2 * u)
const mix = (a: number, b: number, u: number): number => a + (b - a) * u

/** Blend one bone's channel TOWARD a target — an authority, like every other
 *  clip lane here, so whatever posed it underneath still reads through. */
const toward = (t: Angles, bone: string, ch: 'x' | 'z', v: number, w: number): void => {
  const cur = t[bone] ?? (t[bone] = {})
  const at = cur[ch] ?? 0
  cur[ch] = at + (v - at) * w
}

/** One arm's pose at cycle position `p` (0 = the catch). */
interface Stroke {
  arm: number
  elbow: number
  out: number
  wrist: number
  /** Trunk flexion this point in the cycle asks for. */
  lean: number
}
const strokeAt = (p: number, into: Stroke): Stroke => {
  if (p < PUSH_END) {
    // ON THE RIM: the hand travels back and down, the elbow opens out.
    const u = ease(p / PUSH_END)
    into.arm = mix(CATCH_ARM, RELEASE_ARM, u)
    into.elbow = mix(CATCH_ELBOW, RELEASE_ELBOW, u)
    into.out = mix(ARM_OUT + CATCH_OUT, ARM_OUT, u)
    into.wrist = WRIST_GRIP
    into.lean = mix(CATCH_LEAN, RELEASE_LEAN, u)
    return into
  }
  // OFF THE RIM: the semicircular return. The elbow stays extended while the
  // hand swings low and forward, and flexes only in the last of it, coming up
  // over the top of the rim for the next catch.
  const r = (p - PUSH_END) / (1 - PUSH_END)
  if (r < RECOVER_LOW_AT) {
    const u = ease(r / RECOVER_LOW_AT)
    into.arm = mix(RELEASE_ARM, RECOVER_ARM, u)
    into.elbow = mix(RELEASE_ELBOW, RECOVER_ELBOW, u)
    into.out = ARM_OUT
  } else {
    const u = ease((r - RECOVER_LOW_AT) / (1 - RECOVER_LOW_AT))
    into.arm = mix(RECOVER_ARM, CATCH_ARM, u)
    into.elbow = mix(RECOVER_ELBOW, CATCH_ELBOW, u)
    into.out = mix(ARM_OUT, ARM_OUT + CATCH_OUT, u)
  }
  into.wrist = WRIST_OPEN
  into.lean = mix(RELEASE_LEAN, CATCH_LEAN, ease(r))
  return into
}

/** Scratch, reused every call: this runs per body per posed frame, and
 *  allocating a stroke here is exactly the cost the pose path forbids. */
const scratchL: Stroke = { arm: 0, elbow: 0, out: 0, wrist: 0, lean: 0 }
const scratchR: Stroke = { arm: 0, elbow: 0, out: 0, wrist: 0, lean: 0 }

/**
 * The wheelchair push, blended over whatever `WHEELCHAIR_SIT` wrote. Called
 * from the pawn's `PoseClipSource.seated`; returns immediately for every other
 * seat in the game.
 */
export function applyChairClips(t: Angles, c: PoseClipCtx): void {
  if (c.posture !== 'wheelchair') return
  // Palms clamped on the rims — checked first, because a body hauling itself
  // to a stop is not mid-stroke and must not be blended halfway into one.
  const brake = band(-c.accel, BRAKE_LO, BRAKE_HI)
  const rolling = band(c.speed, ROLL_LO, ROLL_HI) * (1 - brake)
  if (rolling < 0.005 && brake < 0.005) return

  if (brake > 0.005) {
    for (const s of ['L', 'R'] as const) {
      toward(t, `arm${s}`, 'x', BRAKE_ARM, brake)
      toward(t, `arm${s}`, 'z', s === 'L' ? -ARM_OUT : ARM_OUT, brake)
      toward(t, `foreArm${s}`, 'x', BRAKE_ELBOW, brake)
      toward(t, `hand${s}`, 'x', WRIST_GRIP, brake)
    }
    toward(t, 'chest', 'x', BRAKE_LEAN * (1 - LEAN_BELLY), brake)
    toward(t, 'belly', 'x', BRAKE_LEAN * LEAN_BELLY, brake)
  }
  if (rolling < 0.005) return

  // How hard this body is working, from what is being done to it. The floor
  // keeps a coasting rider's hands alive on the rims rather than frozen.
  const work = WORK_FLOOR + (1 - WORK_FLOOR) * band(c.accel, WORK_LO, WORK_HI)
  // One cycle, distance-locked, with the constant cadence floor under it.
  const p = fract((c.phase * PUSH_PER_GAIT) / (Math.PI * 2) + c.idleT * IDLE_HZ)
  // A turn is the two hands doing different jobs: the INSIDE one has stopped
  // pushing and is riding its rim, the outside one is still stroking. Positive
  // `turn` is a left turn (the rig's own bank convention), so it is the left
  // hand that stands down.
  const tn = Math.max(-1, Math.min(1, c.turn / TURN_REF))
  const dutyL = 1 - Math.max(0, tn)
  const dutyR = 1 - Math.max(0, -tn)

  const l = strokeAt(p, scratchL)
  const wl = rolling * work * (0.35 + 0.65 * dutyL)
  toward(t, 'armL', 'x', l.arm, wl)
  toward(t, 'armL', 'z', -l.out, wl)
  toward(t, 'foreArmL', 'x', l.elbow, wl)
  toward(t, 'handL', 'x', l.wrist, wl)

  const r = strokeAt(p, scratchR)
  const wr = rolling * work * (0.35 + 0.65 * dutyR)
  toward(t, 'armR', 'x', r.arm, wr)
  toward(t, 'armR', 'z', r.out, wr)
  toward(t, 'foreArmR', 'x', r.elbow, wr)
  toward(t, 'handR', 'x', r.wrist, wr)

  // The trunk is shared, so it takes the stroke ONCE at the average duty —
  // otherwise a one-handed turn would lean the body twice as hard as a
  // two-handed push, which is backwards.
  const lean = l.lean * rolling * work * (0.5 + 0.5 * (dutyL + dutyR) * 0.5)
  toward(t, 'chest', 'x', lean * (1 - LEAN_BELLY), rolling)
  toward(t, 'belly', 'x', lean * LEAN_BELLY, rolling)
  toward(t, 'head', 'x', -lean * HEAD_LEVEL, rolling)
  // …and the roll into a turn, over the top of it.
  const bank = Math.max(-0.35, Math.min(0.35, c.turn * TURN_LEAN))
  toward(t, 'chest', 'z', bank, rolling)
}
