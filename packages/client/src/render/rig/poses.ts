import { smoothstep } from '@schizo/engine'
import {
  APEX_ARM,
  APEX_CURL,
  APEX_TUCK,
  APEX_VEL,
  ARM_SPLAY,
  ARM_SWING,
  BACK_GLANCE,
  BACK_SWING,
  ELBOW_BASE,
  ELBOW_RUN,
  FOOT_LEVEL,
  HEAD_STABLE,
  HEEL_UP,
  KNEE_PHASE,
  KNEE_SWING,
  LAUNCH_COIL,
  LAUNCH_LEAD,
  LAUNCH_POSE,
  PELVIS_ROLL,
  PELVIS_YAW,
  SPRINT_ARM,
  SPRINT_LEAN,
  STRAFE_LEAN,
  TOE_OFF,
  TORSO_COUNTER,
  STANCE_EASE,
  STANCE_HOLD,
  STANCE_ROLL,
  STANCE_SHIFT,
  type Euler3,
  type GaitTuning,
} from './tuning'
import { GAIT_PLAIN, type GaitSig, type RigInst } from './types'

/** How much of its swing and knee bend a favoured leg gives up at full limp.
 *  0.45 is a clear hitch that still reads as walking; past ~0.6 the leg stops
 *  clearing the ground and the foot IK starts fighting it. */
const LIMP_DEPTH = 0.45

/**
 * The whole-body FK pose generators — one per grounded/air locomotion state.
 * Each writes per-bone euler TARGETS into `t` (the driver eases toward them);
 * pure functions of velocity, phase, and a little instance memory. A new
 * locomotion pose is a new function here (or a new GaitTuning for the gait).
 */

/** Airborne: three-phase jump → stride leap along travel → launch burst. */
export function airTargets(
  t: Record<string, Partial<Euler3>>,
  inst: RigInst,
  vy: number,
  speed: number,
  fwdFrac: number,
  latFrac: number,
  launchF: number,
  bank: number,
): void {
  // Three-phase jump: launch extension → apex tuck → falling reach,
  // blended continuously by vertical velocity.
  const rise = Math.max(-1, Math.min(1, vy / 6))
  const a = Math.max(0, rise) // ascending weight
  const f = Math.max(0, -rise) // falling weight
  t.pelvis = {}
  t.thighL = { x: 0.7 - 1.05 * a - 0.5 * f }
  t.thighR = { x: 0.45 - 0.8 * a - 0.35 * f }
  t.shinL = { x: -1.05 + 0.9 * a + 0.7 * f }
  t.shinR = { x: -0.75 + 0.65 * a + 0.4 * f }
  t.footL = { x: 0.25 - 0.6 * a - 0.5 * f }
  t.footR = { x: 0.25 - 0.6 * a - 0.5 * f }
  t.armL = { x: -0.55 - 0.8 * a - 0.4 * f, z: -(0.12 + 0.3 * f) }
  t.armR = { x: -0.55 - 0.8 * a - 0.4 * f, z: 0.12 + 0.3 * f }
  t.foreArmL = { x: 0.5 - 0.3 * a }
  t.foreArmR = { x: 0.5 - 0.3 * a }
  t.belly = { x: 0.04 + 0.05 * f - 0.06 * a }
  t.chest = { x: 0.05 + 0.08 * f - 0.08 * a, z: bank }
  t.head = { x: -0.06 - 0.06 * f }
  // Hold a clearer, tucked APEX silhouette (the sim grants the hang-time via
  // APEX_HANG): knees pull up, arms compose down from the throw, a slight
  // forward gather. Fades in near |vy|=0; stride-leap blends it out for a
  // moving jump (it already has its own airborne shape).
  const apexW = Math.max(0, 1 - Math.abs(vy) / APEX_VEL)
  if (apexW > 0.01) {
    const add = (k: string, d: number): void => { const e = t[k]; if (e) e.x = (e.x ?? 0) + d }
    add('thighL', APEX_TUCK * apexW); add('thighR', APEX_TUCK * apexW)
    add('shinL', -APEX_TUCK * apexW); add('shinR', -APEX_TUCK * apexW)
    add('armL', APEX_ARM * apexW); add('armR', APEX_ARM * apexW)
    add('belly', APEX_CURL * apexW); add('chest', APEX_CURL * apexW)
  }
  // Running jump: blend the symmetric tuck toward a STRIDE LEAP — and
  // pose it ALONG THE TRAVEL DIRECTION, not the facing: legs split by
  // pitch × forward-fraction and roll × lateral-fraction, so a strafe
  // jump reads as a sideways vault instead of a forward-leap pantomime.
  const strideW = Math.min(1, speed / 4.5)
  if (strideW > 0.02) {
    const jf = fwdFrac
    const jl = latFrac
    const lead = inst.leadLeft ? 'L' : 'R'
    const trail = inst.leadLeft ? 'R' : 'L'
    const put = (k: string, x: number, z?: number): void => {
      const e = t[k] ?? (t[k] = {})
      e.x = (e.x ?? 0) * (1 - strideW) + x * strideW
      if (z !== undefined) e.z = (e.z ?? 0) * (1 - strideW) + z * strideW
    }
    const leadAmp = 0.95 - 0.55 * f
    const trailAmp = -0.6 + 0.5 * f
    const zOut = 0.12 + 0.35 * Math.abs(jl) // arms out for lateral balance
    put(`thigh${lead}`, leadAmp * jf, leadAmp * jl * 0.8)
    put(`shin${lead}`, -0.55 + 0.2 * f)
    put(`foot${lead}`, 0.05 - 0.3 * f)
    put(`thigh${trail}`, trailAmp * jf, trailAmp * jl * 0.8)
    put(`shin${trail}`, -0.3 - 0.25 * f)
    put(`foot${trail}`, -0.35 + 0.3 * f)
    put(`arm${trail}`, (0.55 - 0.35 * f) * jf, trail === 'L' ? -zOut : zOut)
    put(`arm${lead}`, (-0.95 + 0.5 * f) * jf, lead === 'L' ? -zOut : zOut)
    put(`foreArm${trail}`, 0.65)
    put(`foreArm${lead}`, 0.3)
    put('belly', 0.1 * jf, -0.12 * jl) // lean INTO the travel direction
    put('chest', 0.14 * jf, -0.22 * jl)
    put('head', -0.05 * jf, 0.1 * jl) // slight counter to stay composed
  }
  if (launchF > 0.02) {
    // Coil → spring: u is 1 at liftoff → 0 as the burst ends. First a quick
    // GATHER (LAUNCH_COIL — knees up, arms cocked), then SPRING to the extension
    // (LAUNCH_POSE — hips/knees/ankles extended, arms thrown up). A moving launch
    // keeps some stride in it, so soften the override.
    const u = launchF
    const soften = 1 - strideW * 0.55
    const coilRaw = Math.max(0, (u - 0.72) / 0.28) // 1 at liftoff → 0 by u=0.72
    const springU = Math.min(1, u / 0.72) // fades the extension out at the very end
    const coilW = coilRaw * soften
    const extendW = (1 - coilRaw) * springU * soften
    const blend = (pose: Record<string, number>, w: number): void => {
      if (w < 0.001) return
      for (const k of Object.keys(pose)) {
        const e = t[k] ?? (t[k] = {})
        e.x = (e.x ?? 0) * (1 - w) + pose[k] * w
      }
    }
    blend(LAUNCH_COIL, coilW)
    blend(LAUNCH_POSE, extendW)
    // Anti-twinning: the lead leg drives a hair more than the trail on the spring.
    if (extendW > 0.02) {
      const lead = inst.leadLeft ? 'L' : 'R'
      const trail = inst.leadLeft ? 'R' : 'L'
      const el = t[`thigh${lead}`]; if (el) el.x = (el.x ?? 0) - LAUNCH_LEAD * extendW
      const et = t[`thigh${trail}`]; if (et) et.x = (et.x ?? 0) + LAUNCH_LEAD * 0.5 * extendW
    }
  }
}

/** The gait cycle. One machine for every grounded stance — the tuning
 *  decides how it moves (crouch-walk is a parameter set, not a new path). */
export function gaitTargets(
  t: Record<string, Partial<Euler3>>,
  tune: GaitTuning,
  phase: number,
  swing: number,
  swingN: number,
  fwdFrac: number,
  latFrac: number,
  runFrac: number,
  sprintFrac: number,
  landF: number,
  bank: number,
  sig: GaitSig = GAIT_PLAIN,
): void {
  const p = phase
  const sL = Math.sin(p)
  // THE LIMP (`RigDef.signature`): one leg swings and bends less than the
  // other, which reads as favouring it. Applied as a scale on the amplitudes
  // this function already computes rather than as a second pose — the gait
  // stays one machine. Exactly 1/1 at `GAIT_PLAIN`, so the goldens' pawn takes
  // the arithmetic and lands on the same floats.
  const w = sig.limp < 0 ? -sig.limp : sig.limp
  const weakL = sig.limp > 0 ? 1 - w * LIMP_DEPTH : 1
  const weakR = sig.limp < 0 ? 1 - w * LIMP_DEPTH : 1
  // Backpedaling reads CAREFUL: shorter steps (careful < 1) and a glance back.
  const backW = fwdFrac < 0 ? -fwdFrac : 0
  const careful = 1 - (1 - BACK_SWING) * backW
  const pitchAmp = swing * fwdFrac * careful // signed: backpedal reverses the swing
  const rollAmp = swing * latFrac * 0.55 // strafe swings legs sideways
  const kneeL = tune.kneeBase + KNEE_SWING * swing * careful * weakL * Math.max(0, Math.sin(p + KNEE_PHASE)) + landF * 0.5
  const kneeR = tune.kneeBase + KNEE_SWING * swing * careful * weakR * Math.max(0, Math.sin(p + Math.PI + KNEE_PHASE)) + landF * 0.5
  t.thighL = { x: sL * pitchAmp * weakL + landF * 0.25, z: sL * rollAmp }
  t.thighR = { x: -sL * pitchAmp * weakR + landF * 0.25, z: -sL * rollAmp }
  t.shinL = { x: -kneeL }
  t.shinR = { x: -kneeR }
  // Feet stay roughly level, with toe-off and heel-strike accents.
  t.footL = {
    x: -(sL * pitchAmp * weakL - kneeL) * FOOT_LEVEL
      - TOE_OFF * swingN * Math.max(0, -Math.sin(p + 0.5))
      + HEEL_UP * swingN * Math.max(0, Math.sin(p - 2.6)),
  }
  t.footR = {
    x: -(-sL * pitchAmp * weakR - kneeR) * FOOT_LEVEL
      - TOE_OFF * swingN * Math.max(0, -Math.sin(p + Math.PI + 0.5))
      + HEEL_UP * swingN * Math.max(0, Math.sin(p + Math.PI - 2.6)),
  }
  // Arms counter same-side legs; elbows carry higher as the run builds; a sprint
  // drives them harder; they cross a hair toward the body as they swing forward;
  // landing swings them forward to catch the balance.
  const armAmp = swing * ARM_SWING * Math.abs(fwdFrac) * careful * (1 + sprintFrac * SPRINT_ARM)
  const carry = ELBOW_BASE + ELBOW_RUN * runFrac
  t.armL = { x: -sL * armAmp + landF * 0.5, z: -ARM_SPLAY + Math.max(0, -sL) * armAmp * 0.12 }
  t.armR = { x: sL * armAmp + landF * 0.5, z: ARM_SPLAY - Math.max(0, sL) * armAmp * 0.12 }
  t.foreArmL = { x: carry + Math.max(0, -sL * armAmp) * 0.5 }
  t.foreArmR = { x: carry + Math.max(0, sL * armAmp) * 0.5 }
  // Pelvis leads, spine shares the lean, shoulders counter, head calm.
  // The torso leads the travel: forward lean (negative x on upright bones)
  // grows with speed + sprint; it also leans INTO a strafe; the head counters
  // back toward level and glances back while retreating.
  const pelvisYaw = -sL * PELVIS_YAW * swingN * fwdFrac
  t.pelvis = { y: pelvisYaw, z: sL * PELVIS_ROLL * swingN }
  const lean = (tune.leanBase + runFrac * tune.leanRun + sprintFrac * SPRINT_LEAN + landF * 0.2) * fwdFrac
  const strafeLean = STRAFE_LEAN * latFrac * swingN // roll into the side-step (right = -z)
  t.belly = { x: -lean * 0.45, y: -pelvisYaw * 0.4, z: -strafeLean * 0.4 }
  t.chest = { x: -lean * 0.55, y: -pelvisYaw * TORSO_COUNTER, z: bank - sL * 0.02 - strafeLean }
  t.head = {
    x: lean * HEAD_STABLE,
    y: pelvisYaw * TORSO_COUNTER * HEAD_STABLE + BACK_GLANCE * backW,
    z: -bank * 0.5,
  }
}

/** Idle: an alert, weight-slightly-forward ready stance with layered breathing,
 *  weight shifts, glances, micro-fidgets — plus occasional larger idle BREAKS
 *  (a bigger weight-shift, a look-around, a shoulder settle) so it reads alive
 *  rather than looping. The break clock lives on the driver (inst.idleBreak). */
export function idleTargets(
  t: Record<string, Partial<Euler3>>,
  inst: RigInst,
  landF: number,
  /** How far the body has settled onto its stance since it stopped, 0..1
   *  (`RigInst.stanceIn`). Scales the weight shift and nothing else. */
  stanceW = 1,
): { swayX: number; breathSquash: number; stance: number } {
  // WEIGHT SHIFTS over one foot and back — the pelvis translates laterally
  // at the root and the planted-leg IK follows: real contrapposto.
  //
  // The shift HOLDS (see STANCE_HOLD). It used to be `sin(idle · 0.35)`, a body
  // gliding from hip to hip forever without ever standing on either — which is
  // the one thing a person standing still never does. Measured over 30 s, the
  // whole body moved inside a 7° envelope and the feet travelled 0.9 cm.
  //
  // A pure function of the idle clock, so it needs no state of its own and two
  // bodies that spawned at different moments are out of step for free — the
  // same property `idleT` already buys the zombie's idle.
  const breathe = Math.sin(inst.idle * 1.1)
  const period = STANCE_HOLD + STANCE_EASE
  const cycles = inst.idle / period
  const turn = cycles - Math.floor(cycles)
  // −1 or +1: which hip carries the weight this cycle.
  const stance = Math.floor(cycles) % 2 === 0 ? 1 : -1
  // …eased across the transfer, then held for the rest of the cycle.
  const settling = smoothstep((turn * period) / STANCE_EASE)
  // …and SQUARED UP to aim. A body lining up a shot plants its stance; it does
  // not lounge on one hip. That is also the difference between a drawn pose and
  // a correct one here: the eye the sights line up against is the CAPSULE's
  // (`EYE_HEIGHT` off a centre that never sways), while the weapon rides the
  // drawn chest, which the pelvis carries. Measured, a 5.5 cm ride under an
  // aimed pistol put the gun 0.119 m from the eye against a 0.1 budget — the
  // sights drifting off the line as the body leaned.
  //
  // The ease runs from the OTHER HIP, not from centre. `settling` restarts at 0
  // each cycle while `stance` flips, so `stance * settling` snapped the pelvis
  // from fully shifted to centre in a single frame and then eased out to the
  // far side — a 5.5 cm jump every 7.6 s, which measured as a 317°/s spike in
  // the thigh the leg IK solved around it. Reported as "the transition is harsh
  // and all of a sudden", and blamed on the idle clips, which were innocent.
  const sway = stance * (2 * settling - 1) * (1 - inst.aimBlend) * stanceW
  const fidget = Math.sin(inst.idle * 0.171 + 2.1)
  // Idle break: a 0→1→0 envelope over the break clock; the kind picks the move.
  const bp = inst.idleBreak.t >= 0 ? Math.sin(inst.idleBreak.t * Math.PI) : 0
  const shift = inst.idleBreak.kind === 0 ? bp : 0 // deeper weight shift + look down
  const look = inst.idleBreak.kind === 1 ? bp : 0 // scan the horizon
  const settle = inst.idleBreak.kind === 2 ? bp : 0 // shoulders roll/settle
  t.pelvis = { z: -STANCE_ROLL * sway - 0.06 * shift } // hips drop toward the weighted side
  t.thighL = { x: landF * 0.3 }
  t.thighR = { x: landF * 0.3 }
  t.shinL = { x: -0.05 - landF * 0.6 }
  t.shinR = { x: -0.05 - landF * 0.6 }
  t.footL = { x: landF * 0.3 }
  t.footR = { x: landF * 0.3 }
  // Ready posture: a touch of forward weight, breathing a shade more visible.
  t.belly = { x: 0.01 * breathe - landF * 0.1 - 0.018, z: 0.014 * sway }
  t.chest = { x: 0.014 * breathe - landF * 0.12 - 0.02 - 0.05 * settle, z: 0.02 * sway }
  t.head = {
    // Two-frequency wander reads as glancing around, not metronoming; a break
    // scans wider or drops the gaze to the shifting weight.
    y: 0.06 * Math.sin(inst.idle * 0.33) + 0.05 * fidget + 0.3 * look - 0.12 * shift,
    x: 0.015 * Math.sin(inst.idle * 0.47 + 1) + 0.08 * shift,
    z: 0.012 * sway,
  }
  t.armL = { x: 0.02 * breathe + landF * 0.5, z: -ARM_SPLAY - 0.02 * sway }
  t.armR = { x: 0.02 * breathe + landF * 0.5, z: ARM_SPLAY - 0.02 * sway }
  t.foreArmL = { x: ELBOW_BASE * 0.6 + landF * 0.3 + 0.02 * fidget + 0.06 * settle }
  t.foreArmR = { x: ELBOW_BASE * 0.6 + landF * 0.3 - 0.02 * fidget + 0.06 * settle }
  return {
    // The lateral ride is a body RADIUS (ADR 0007), so a wide body stands wide.
    swayX: STANCE_SHIFT * inst.body.radius * sway + 0.03 * shift,
    breathSquash: 1 + 0.014 * breathe,
    // SETTLED on this hip, not merely heading for it — 0 through the transfer.
    // The foot IK reads this to offer the freed foot an adjustment, and the
    // offer has to arrive once the pelvis has actually ARRIVED: fired at the
    // start of the ease instead, the step target is still under the old hip and
    // the foot re-places itself 0.9 cm, which is a re-plant nobody can see.
    stance: settling > 0.99 && stanceW > 0.95 ? stance : 0,
  }
}
