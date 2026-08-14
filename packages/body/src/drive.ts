import { clamp, dSin } from '@schizo/engine'
import { REST, armFwd, spineRot, type Pose } from './muscle'

/**
 * The sim DRIVE POSE (schizo ADR 0026, phase R2) — what the standing doll's muscles
 * chase each tick. Deliberately COMPACT (ragdoll.md §4.2): gait oscillators +
 * air/crouch tables, a rough sketch of what the body is doing — NOT a port of
 * the client rig. It only has to be roughly right: muscle tracking smooths
 * it, and wherever exactness matters (tone ≈ 1) the DRAWN pose is the rig
 * anyway — the doll only shows through while a hit has knocked a region's
 * tone down, and what shows then is physics, not this table.
 *
 * The doll's gait phase is independent of the rig's (sim can't read render);
 * where both are mid-stride they disagree by an arbitrary phase. Accepted:
 * a leg-shot buckle mid-run reads as a stumble, which is the register we
 * want (grounded, schizo ADR 0026).
 *
 * SIM DOMAIN (det-guard scans this file): dSin only, IEEE-exact arithmetic.
 */

// --- Gait ------------------------------------------------------------------
/** m of travel per full gait cycle (the rig's walk→run band, one number). */
export const DRIVE_STRIDE = 1.9
/** Full swing by this speed (m/s) — the pawn's run. */
const RUN_REF = 7
/** Hip swing amplitude (rad) at full gait; the −0.5 hip-extension cone
 *  catches the sprint's tail, which is anatomy doing its job. */
const HIP_SWING = 0.55
/** Legs swing sideways instead when travel is lateral (strafe). */
const HIP_STRAFE = 0.4
/** Arms counter-swing at this fraction of the OPPOSITE leg's pitch. */
const ARM_COUNTER = 0.7
/** Knee flex (rad) through the recovery half of the cycle. */
const KNEE_GAIT = 0.8
/** Forward spine fold at full run; the head counters a share to hold level. */
const SPINE_LEAN = 0.12
const HEAD_COUNTER = 0.4
/** Torso counter-rotation against the stride (rad at full gait) — the twist a
 *  pitch-only spine could not make. Small: it never shows at tone 1, it shows
 *  when a hit slackens the spine and the torso unwinds. */
const SPINE_TWIST = 0.16
/** Resting elbow flex — arms are never straight sticks, awake or limp. */
const ELBOW_BASE = 0.22
/** Extra elbow flex carried by the arm's forward swing. */
const ELBOW_SWING = 0.5
/** Ankle roll through the stride: dorsiflex as the foot swings through,
 *  plantarflex over the push-off. The foot is new to the doll — before this
 *  the leg simply ended at the shin. */
const ANKLE_SWING = 0.3
const ANKLE_PUSH = 0.35
/** Standing ankle: a hair of dorsiflexion keeps the sole flat instead of
 *  letting the toe hang and catch on the floor it is resting on. */
const ANKLE_STAND = 0.05

// --- Crouch (folded toward these as crouchAmt rises) -------------------------
const CROUCH_HIP = 0.95
const CROUCH_KNEE = -1.25
const CROUCH_SPINE = 0.28

// --- Stagger (folded in as the R3 window's weight rises) ---------------------
// DIRECTIONAL since 2026-08. It used to be one canned symmetric shape: both
// arms forward and out by the same amount, for the whole 1.25–2.5 s window,
// regardless of what hit you or from where. The jolt direction existed but
// only grabForSupport's probe ever read it. That is why a stumble read as
// "waving your hands around" — two hands doing the identical thing, unrelated
// to the shove that caused it. A catch has to point somewhere.
const STAGGER_ARM = 0.5 // arms up and out, catching balance
const STAGGER_SPLAY = 0.4
/** Arm lift kept for a stumble with NO forward component: a sideways or
 *  backward shove still brings the hands up, just less (and a backward one
 *  swings them behind, which falls out of the sign). */
const STAGGER_ARM_BASE = 0.35
/** How much further the arm on the FALLING side reaches than its partner —
 *  the asymmetry that reads as a stumble rather than a pose. */
const STAGGER_LEAD_ARM = 0.4
const STAGGER_LEAD_SPLAY = 0.55
/** Torso twists INTO the fall and bends away from it — the counterweight.
 *  Only expressible since the spine became spherical. */
const STAGGER_TWIST = 0.3
const STAGGER_TILT = 0.22
/** Elbows open as the arms go out to catch. */
const STAGGER_ELBOW = 0.3
const STAGGER_KNEE = 0.3 // soft knees under the stumble
const STAGGER_SPINE = 0.08

// --- Air ---------------------------------------------------------------------
/** vy band (m/s) blending the falling shape (reach down/out) into the rising
 *  tuck (knees up) — the same read the rig's air pose makes. */
const AIR_VY_LO = -4
const AIR_VY_HI = 4

export interface DriveState {
  grounded: boolean
  /** Eased crouch 0..1 (the pawn's crouchAmt). */
  crouch: number
  /** Horizontal speed (m/s) and gait phase (rad, accumulated by the caller). */
  speed: number
  phase: number
  /** Travel direction in the body frame (fractions of speed, −1..1). */
  fwdFrac: number
  latFrac: number
  vy: number
  /** STAGGER weight 0..1 (R3): biases the grounded shape toward the
   *  balance recovery — arms out, knees soft, a hunch and a twist. The
   *  stumble MOTION comes from physics (the jolt rode in through the pelvis
   *  pin + low tone); this only aims the muscles at "catching it". */
  stagger: number
  /** WHERE the stumble is going, in the BODY frame (unit-ish, or 0 when
   *  unknown): +x is shoved to the body's right, −z toward its nose. Without
   *  this the catch is symmetric and identical for every shove — see the
   *  block comment above STAGGER_ARM. */
  staggerX: number
  staggerZ: number
}

/** The muscle targets for one tick. Fresh object per call — pose tables are
 *  tiny and the crash behaviors already allocate the same way. */
export function drivePose(s: DriveState): Pose {
  if (!s.grounded) {
    // Air: a rising body tucks (knees up, arms trailing), a falling one
    // reaches down and out for the landing.
    const t = clamp((s.vy - AIR_VY_LO) / (AIR_VY_HI - AIR_VY_LO), 0, 1)
    const hip = 0.15 + 0.4 * t
    const knee = -0.35 - 0.75 * t
    const reach = 1 - t
    return {
      shoulderL: armFwd(0.2 + 0.25 * reach, -0.08 - 0.3 * reach),
      shoulderR: armFwd(0.2 + 0.25 * reach, 0.08 + 0.3 * reach),
      // Falling reaches (elbows open toward the landing), rising tucks them in.
      elbowL: ELBOW_BASE + 0.5 * t,
      elbowR: ELBOW_BASE + 0.5 * t,
      hipL: armFwd(hip, -0.04),
      hipR: armFwd(hip, 0.04),
      spine: spineRot(0.12),
      neck: spineRot(-0.08),
      kneeL: knee,
      kneeR: knee,
      // Toes point in the air — the universal "feet off the ground" read.
      ankleL: -0.35,
      ankleR: -0.35,
    }
  }

  const gait = Math.min(s.speed / RUN_REF, 1.15)
  const cr = s.crouch
  const sg = s.stagger
  if (gait < 0.04 && cr < 0.01 && sg < 0.01) return REST

  // Legs swing along TRAVEL (body frame): pitch carries the forward share,
  // splay the lateral one — a strafe steps sideways instead of pumping
  // forward. L and R ride opposite half-cycles.
  const oscL = dSin(s.phase)
  const oscR = dSin(s.phase + 3.141592653589793)
  const pitchL = HIP_SWING * gait * oscL * s.fwdFrac
  const pitchR = HIP_SWING * gait * oscR * s.fwdFrac
  const splayL = HIP_STRAFE * gait * oscL * s.latFrac
  const splayR = HIP_STRAFE * gait * oscR * s.latFrac
  // Knee flexes while its leg is BEHIND (the recovery pickup), folds deeper
  // under the crouch; gait knee eases off as the crouch takes over.
  const kneeL = -KNEE_GAIT * gait * Math.max(0, -oscL) * (1 - 0.5 * cr) + CROUCH_KNEE * cr - STAGGER_KNEE * sg
  const kneeR = -KNEE_GAIT * gait * Math.max(0, -oscR) * (1 - 0.5 * cr) + CROUCH_KNEE * cr - STAGGER_KNEE * sg
  // Which way the stumble is going, in the body frame. sFwd +1 = shoved
  // toward the nose, sLat +1 = shoved to the body's right.
  const sFwd = -s.staggerZ
  const sLat = s.staggerX
  // Reach with the arm on the FALLING side and counterweight with the other;
  // a backward shove takes `lift` negative, which swings both arms behind —
  // the windmill, and it falls straight out of the sign.
  const lift = STAGGER_ARM * sg * (STAGGER_ARM_BASE + (1 - STAGGER_ARM_BASE) * sFwd)
  const leadL = sLat < 0 ? -sLat : 0
  const leadR = sLat > 0 ? sLat : 0
  const spine = SPINE_LEAN * gait * s.fwdFrac + CROUCH_SPINE * cr + STAGGER_SPINE * sg * sFwd
  // The torso winds AGAINST the stride (shoulders opposite hips) — the twist
  // the old pitch-only spine had no axis for — and INTO a stumble.
  const twist = SPINE_TWIST * gait * oscL * s.fwdFrac + STAGGER_TWIST * sg * sLat
  const tilt = -STAGGER_TILT * sg * sLat
  const armL = pitchR * ARM_COUNTER * (1 - sg) + lift * (1 + STAGGER_LEAD_ARM * leadL)
  const armR = pitchL * ARM_COUNTER * (1 - sg) + lift * (1 + STAGGER_LEAD_ARM * leadR)
  return {
    // Arms counter-swing the OPPOSITE leg; a stagger throws the near one wide
    // and lifts both toward the fall, over the swing.
    shoulderL: armFwd(armL, -0.06 - STAGGER_SPLAY * sg * (1 + STAGGER_LEAD_SPLAY * leadL)),
    shoulderR: armFwd(armR, 0.06 + STAGGER_SPLAY * sg * (1 + STAGGER_LEAD_SPLAY * leadR)),
    // The elbow closes as its arm swings forward and opens behind — the
    // difference between a walk and a wind-up toy — and opens to catch.
    elbowL: ELBOW_BASE + ELBOW_SWING * Math.max(0, armL) - STAGGER_ELBOW * sg,
    elbowR: ELBOW_BASE + ELBOW_SWING * Math.max(0, armR) - STAGGER_ELBOW * sg,
    hipL: armFwd(pitchL * (1 - 0.4 * cr) + CROUCH_HIP * cr, splayL - 0.03),
    hipR: armFwd(pitchR * (1 - 0.4 * cr) + CROUCH_HIP * cr, splayR + 0.03),
    spine: spineRot(spine, twist, tilt),
    // The head fights the torso to keep the eyes level — the reflex that
    // makes a stumble read as a person trying not to fall, rather than a
    // mannequin being pushed.
    neck: spineRot(-spine * HEAD_COUNTER, -twist * 0.5, -tilt * 0.6),
    kneeL,
    kneeR,
    // Each ankle rolls with its own leg: toes up as it swings through, down
    // over the push-off behind. Nil at a standstill bar the standing offset.
    ankleL: ANKLE_STAND + gait * (ANKLE_SWING * Math.max(0, oscL) - ANKLE_PUSH * Math.max(0, -oscL)),
    ankleR: ANKLE_STAND + gait * (ANKLE_SWING * Math.max(0, oscR) - ANKLE_PUSH * Math.max(0, -oscR)),
  }
}
