import { smoothstep } from '@schizo/engine'
import {
  ACCEL_LEAN, ACCEL_LEAN_MAX, AIM_BLADE, AIM_BLADE_BELLY, AIM_BLADE_CHEST,
  AIM_HEAD_YAW, AIM_TORSO_PITCH, AIM_TORSO_PITCH_DOWN,
  BRACE_CROUCH_RELAX, BRACE_HIT_FOLD, BRACE_LOOK,
  BRACE_TORSO_BACK, CROUCH_AIM_UNBLADE, CROUCH_AIM_UNFOLD, CROUCH_ARMED_UNBLADE,
  CROUCH_BLADE, CROUCH_CHEST_BLADE, CROUCH_FOLD, CROUCH_FOLD_CHEST,
  CROUCH_HEAD_COUNTER, CROUCH_HEAD_UP, CROUCH_HIGH_ARM, CROUCH_HIGH_ELBOW,
  CROUCH_HIGH_SPLAY, CROUCH_LEAN, CROUCH_LOW_ARM, CROUCH_LOW_ELBOW,
  CROUCH_LOW_SIDE, CROUCH_LOW_SPLAY, CROUCH_LOW_SWING, CROUCH_PELVIS_BLADE,
  CROUCH_PELVIS_LEAN, CROUCH_SWAY, FLINCH_CHEST, FLINCH_HEAD, FLINCH_HEAD_TURN,
  FLINCH_HEAD_ZONE, FLINCH_LEAN, FLINCH_LEG_DIP, FLINCH_TWIST,
  GLANCE_CHEST, GLANCE_DOWN, GLANCE_YAW,
  LAND_LEAN_HARD, LAND_PELVIS_PITCH,
  POINT_BELLY, POINT_BLADE, POINT_HEAD, POINT_LEAN,
  RECOIL_CHEST, RECOIL_HEAD, TOUCH_BELLY_SHARE, TOUCH_BLADE, TOUCH_GLANCE,
  TOUCH_HIP_ROLL, TOUCH_LEAN_AWAY, TOUCH_LOOK, TURN_LEAD, TURN_LEAD_MAX,
  type Euler3,
} from './tuning'
import type { FlinchState, RigInst } from './types'

/**
 * The always-on body-language overlays: pure FK writers layered into the
 * targets `t` AFTER the state branch, in the driver's fixed order (order =
 * layering). Each is gated at the CALL SITE in rig.ts — the gates encode the
 * cross-state exclusions (what folds under crouch, what a hang owns, …) and
 * belong where the ordering is visible. Their probe/IK siblings (wallTouch /
 * wallBrace / plantArms hand passes) stay on the driver.
 */

/**
 * Crouch (the Uncharted prowl): the torso folds AND blades so one shoulder
 * leads and drops back; the low-side arm hangs long with the hand trailing
 * near the ground (a gait swing traces it), the other tucks up by the chest;
 * the head stays up and level to lead with the eyes. The legs come from the
 * foot IK reaching the dropped pelvis (bobY). All derived — no netcode.
 */
export function crouchOverlay(t: Record<string, Partial<Euler3>>, inst: RigInst, cr: number, swingN: number): void {
  const add = (k: string, dx: number, dy = 0, dz = 0): void => {
    const e = t[k] ?? (t[k] = {})
    e.x = (e.x ?? 0) + dx * cr
    if (dy !== 0) e.y = (e.y ?? 0) + dy * cr
    if (dz !== 0) e.z = (e.z ?? 0) + dz * cr
  }
  // Blend an arm target toward a crouch pose — OVERRIDES the gait swing
  // (a strong asymmetric hang shouldn't fight the counter-swing).
  const armTo = (k: string, x: number, z: number): void => {
    const e = t[k] ?? (t[k] = {})
    e.x = (e.x ?? 0) * (1 - cr) + x * cr
    e.z = (e.z ?? 0) * (1 - cr) + z * cr
  }
  const lowL = CROUCH_LOW_SIDE === 'L'
  const high = lowL ? 'R' : 'L'
  const splay = lowL ? -1 : 1 // low arm splays OUT (L: -z); high tucks IN (shares the sign)
  const blade = lowL ? 1 : -1 // twist so the LOW shoulder (and hip) rotate back
  // A raised gun relaxes the prowl twist/roll (wieldBlend is last frame's,
  // fine) and aiming relaxes it further + lifts the torso — otherwise the
  // yaw-frame gun anchors fight the bladed shoulder and the aim-stance blade
  // double-stacks. bladeScale → 0 when aiming, foldScale eases the fold up.
  const bladeScale = 1 - Math.min(1, inst.wieldBlend * CROUCH_ARMED_UNBLADE + inst.aimBlend * CROUCH_AIM_UNBLADE)
  const foldScale = 1 - inst.aimBlend * CROUCH_AIM_UNFOLD
  // Blade twist DISTRIBUTED down the spine so the hips share it: the pelvis
  // yaw feeds the leg IK below (mPelvis is built from these eased angles),
  // planting a committed, turned stance instead of square hips under a
  // bladed torso. Shares sum to the total; belly gets the remainder.
  const totalYaw = CROUCH_BLADE * blade * bladeScale
  const pelvisYaw = totalYaw * CROUCH_PELVIS_BLADE
  const chestYaw = totalYaw * CROUCH_CHEST_BLADE
  const bellyYaw = totalYaw - pelvisYaw - chestYaw
  // Roll settles the weight onto the low/trailing side: the pelvis drops
  // that hip, the chest dips that shoulder toward the low hand.
  const pelvisRoll = CROUCH_PELVIS_LEAN * blade * bladeScale
  const chestRoll = CROUCH_LEAN * blade * bladeScale
  const sway = Math.sin(inst.phase) * CROUCH_SWAY * swingN // prowl weight-shift (nil at idle)
  add('pelvis', 0, pelvisYaw, pelvisRoll + sway)
  add('belly', -CROUCH_FOLD * foldScale, bellyYaw)
  add('chest', -CROUCH_FOLD_CHEST * foldScale, chestYaw, chestRoll)
  // Head levels off the WHOLE twist/roll (not just the chest) to stay square.
  add('head', CROUCH_HEAD_UP * foldScale,
    -totalYaw * CROUCH_HEAD_COUNTER,
    -(pelvisRoll + chestRoll) * CROUCH_HEAD_COUNTER)
  // Low arm: long, near-vertical, splayed out; the hand trails fore/aft
  // with the gait so it grazes the ground on the beat.
  armTo(`arm${CROUCH_LOW_SIDE}`,
    CROUCH_LOW_ARM + Math.sin(inst.phase) * CROUCH_LOW_SWING,
    splay * CROUCH_LOW_SPLAY)
  armTo(`foreArm${CROUCH_LOW_SIDE}`, CROUCH_LOW_ELBOW, 0)
  // High arm: tucked up by the chest — coiled and ready.
  armTo(`arm${high}`, CROUCH_HIGH_ARM, splay * CROUCH_HIGH_SPLAY)
  armTo(`foreArm${high}`, CROUCH_HIGH_ELBOW, 0)
}

/**
 * Momentum & turning (grounded locomotion): lean the torso INTO acceleration
 * and rock it BACK on a stop; the head leads the turn. Derived from the felt
 * acceleration + yaw rate — nothing streamed. Folds down under the crouch
 * prowl (which owns the torso lean/twist). The stop SETTLE (knee absorb)
 * rides bobY so the foot IK bends the knees for it.
 */
export function momentumOverlay(
  t: Record<string, Partial<Euler3>>, inst: RigInst, cr: number, fwdFrac: number, latFrac: number,
): void {
  const mw = 1 - cr * 0.6
  const accLean = Math.max(-ACCEL_LEAN_MAX, Math.min(ACCEL_LEAN_MAX, inst.accel * ACCEL_LEAN)) * mw
  // Forward lean is negative x on the upright bones; roll INTO lateral accel
  // is negative z (toward the travel side). Nil at steady speed (accel ~0).
  const mb = t.belly ?? (t.belly = {})
  mb.x = (mb.x ?? 0) - accLean * fwdFrac * 0.5
  mb.z = (mb.z ?? 0) - accLean * latFrac * 0.4
  const mc = t.chest ?? (t.chest = {})
  mc.x = (mc.x ?? 0) - accLean * fwdFrac * 0.6 - 0.06 * inst.settle * mw // settle hunches forward
  mc.z = (mc.z ?? 0) - accLean * latFrac * 0.5
  // Head leads the turn (looks into it), clamped.
  const turn = Math.max(-TURN_LEAD_MAX, Math.min(TURN_LEAD_MAX, inst.yawRate * TURN_LEAD)) * mw
  const mh = t.head ?? (t.head = {})
  mh.y = (mh.y ?? 0) + turn
}

/**
 * Hard-landing absorb: on a heavy touchdown the whole torso FOLDS to eat the
 * impact — the pelvis hinges forward at the hip (the leg IK bends to keep the
 * feet planted), the spine curls down, the head stays up so the eyes hold the
 * horizon. Depth ×severity, riding the same envelope as the pelvis dip.
 */
export function hardLandOverlay(t: Record<string, Partial<Euler3>>, hardLand: number): void {
  const mp = t.pelvis ?? (t.pelvis = {})
  mp.x = (mp.x ?? 0) - LAND_PELVIS_PITCH * hardLand
  const hb = t.belly ?? (t.belly = {})
  hb.x = (hb.x ?? 0) - LAND_LEAN_HARD * 0.5 * hardLand
  const hc = t.chest ?? (t.chest = {})
  hc.x = (hc.x ?? 0) - LAND_LEAN_HARD * hardLand
  const hh = t.head ?? (t.head = {})
  hh.x = (hh.x ?? 0) + LAND_LEAN_HARD * 0.4 * hardLand
}

/**
 * Recoil, the part of it above the shoulders: the head rides BACK on the kick
 * and the chest tips a little with it (+x tips upright bones back). The arms
 * take the rest of it in the wield IK, on their own faster curve.
 *
 * `recoilK` is the HEAD envelope (`RECOIL_HEAD_ENV`), already weapon-scaled —
 * it lags the arms by about an eighth of a second and never crosses rest, which
 * is what a head does after a shot as against what a firing arm does.
 */
export function recoilOverlay(t: Record<string, Partial<Euler3>>, recoilK: number): void {
  const rc = t.chest ?? (t.chest = {})
  rc.x = (rc.x ?? 0) + RECOIL_CHEST * recoilK
  const rh = t.head ?? (t.head = {})
  rh.x = (rh.x ?? 0) + RECOIL_HEAD * recoilK
}

// From-direction components per octant (0 = ahead, clockwise): forward and
// rightward shares of where the hit came from, in the body frame.
const OCT_FWD = [1, 0.7071, 0, -0.7071, -1, -0.7071, 0, 0.7071]
const OCT_RIGHT = [0, 0.7071, 1, 0.7071, 0, -0.7071, -1, -0.7071]

/**
 * Directional hit reaction: the body jerks AWAY from where
 * the hit came from — torso pitches off a front/back hit (+x tips upright
 * bones back), rolls away from a side hit (sign notes on momentumOverlay),
 * the hit-side shoulder twists back, and the head both rides the jerk and
 * GLANCES toward the source (nil for a hit from dead behind). Zones: a head
 * hit snaps the head hardest and halves the torso; a leg hit hinges the
 * pelvis (the foot IK bends the knees — reads as a buckle) with the torso
 * damped. One decaying weight k, every replica identical off the action id.
 */
export function flinchOverlay(t: Record<string, Partial<Euler3>>, fl: FlinchState, k: number): void {
  const fwd = OCT_FWD[fl.oct] ?? 1
  const right = OCT_RIGHT[fl.oct] ?? 0
  const headZone = fl.zone === 0
  const legZone = fl.zone === 2
  const torso = (headZone ? 0.5 : legZone ? 0.55 : 1) * k
  const fb = t.belly ?? (t.belly = {})
  fb.x = (fb.x ?? 0) + FLINCH_CHEST * 0.5 * fwd * torso
  const fc = t.chest ?? (t.chest = {})
  fc.x = (fc.x ?? 0) + FLINCH_CHEST * fwd * torso
  fc.z = (fc.z ?? 0) + FLINCH_LEAN * right * torso
  fc.y = (fc.y ?? 0) - FLINCH_TWIST * right * torso
  const fh = t.head ?? (t.head = {})
  const headK = (headZone ? FLINCH_HEAD_ZONE : 1) * k
  fh.x = (fh.x ?? 0) + FLINCH_HEAD * fwd * headK
  fh.z = (fh.z ?? 0) + FLINCH_LEAN * 0.6 * right * headK
  fh.y = (fh.y ?? 0) - FLINCH_HEAD_TURN * right * k
  if (legZone) {
    const fp = t.pelvis ?? (t.pelvis = {})
    fp.x = (fp.x ?? 0) - FLINCH_LEG_DIP * k
    fp.z = (fp.z ?? 0) - FLINCH_LEAN * 0.5 * right * k
  }
}

/**
 * Threat glance (schizo ADR 0026 R4, doll rigs only): after the physical jerk, the
 * head turns toward where the hit came from — the "who did that?" beat the
 * FK flinch carries a share of in its head-turn, on a longer envelope
 * that peaks once the doll blend is already releasing. A hit from dead
 * behind yields no yaw (OCT_RIGHT is 0 there — you can't glance 180°); a
 * LEG hit looks DOWN at the wound instead. Same derived lane as the flinch.
 */
export function threatGlanceOverlay(t: Record<string, Partial<Euler3>>, fl: FlinchState, k: number): void {
  const right = OCT_RIGHT[fl.oct] ?? 0
  const gh = t.head ?? (t.head = {})
  const gc = t.chest ?? (t.chest = {})
  if (fl.zone === 2) {
    gh.x = (gh.x ?? 0) - GLANCE_DOWN * k
    gc.x = (gc.x ?? 0) - GLANCE_DOWN * 0.3 * k
    return
  }
  gh.y = (gh.y ?? 0) - GLANCE_YAW * right * k
  gc.y = (gc.y ?? 0) - GLANCE_CHEST * right * k
}

/** Aim pitch (replicated): the head leads, the chest follows — characters
 *  visibly look where their player looks (+x tips an upward bone BACK,
 *  so looking up is positive here). The driver gates: air poses own the
 *  head; a hanging head stays on the player's look. */
export function aimPitchOverlay(t: Record<string, Partial<Euler3>>, aimPitch: number): void {
  const ah = t.head ?? (t.head = {})
  ah.x = (ah.x ?? 0) + aimPitch * 0.45
  const ac = t.chest ?? (t.chest = {})
  ac.x = (ac.x ?? 0) + aimPitch * 0.12
}

/**
 * Aim stance (wielded weapon raised): the body blades — a two-segment twist
 * turns the torso into the stance, the head counters to stay square on the
 * target, and the torso pitches with steep aims so the arm socket rides toward
 * the aim line instead of the arm hinging alone.
 *
 * `blade` is the weapon's to name (`WieldMount.blade`), because its SIGN is a
 * different stance rather than a different amount: positive opens the FIRING
 * shoulder toward the target (a pistol pushed out square), negative leads with
 * the SUPPORT shoulder, which is the only way an off hand reaches a long gun's
 * forend — see WieldMount. The head counter is a fraction of whatever the
 * blade is, so it follows the sign for free.
 *
 * `weld` is the cheek: a mounted long gun's comb is well below the standing eye
 * line, and a shooter closes that by tipping the head down and rolling it onto
 * the stock, not by floating the rifle up under the eye.
 */
export function aimStanceOverlay(
  t: Record<string, Partial<Euler3>>, aw: number, aimPitch: number,
  blade = AIM_BLADE, weldPitch = 0, weldRoll = 0,
): void {
  // Scaled off the default stance rather than re-split from the total, so the
  // unoverridden case multiplies by an exact 1 and the goldens cannot drift in
  // the fourth decimal (G1 — the same care `morph.ts` takes at identity).
  const s = blade / AIM_BLADE
  const ab = t.belly ?? (t.belly = {})
  ab.y = (ab.y ?? 0) + AIM_BLADE_BELLY * s * aw
  const ac = t.chest ?? (t.chest = {})
  ac.y = (ac.y ?? 0) + AIM_BLADE_CHEST * s * aw
  // Asymmetric on purpose: leaning into a downward aim is what the bank's
  // aim-down clip does and its aim-up clip does not (AIM_TORSO_PITCH_DOWN).
  ac.x = (ac.x ?? 0) + aimPitch * (aimPitch < 0 ? AIM_TORSO_PITCH_DOWN : AIM_TORSO_PITCH) * aw
  const ah = t.head ?? (t.head = {})
  ah.y = (ah.y ?? 0) - AIM_HEAD_YAW * s * aw
  // Cheek weld. Signs: +x tips an upright bone BACK and +z tips it LEFT, so a
  // head coming DOWN onto a stock on the RIGHT is negative in both.
  if (weldPitch !== 0) ah.x = (ah.x ?? 0) - weldPitch * aw
  if (weldRoll !== 0) ah.z = (ah.z ?? 0) - weldRoll * aw
}

/**
 * POINT-SHOOTING stance: the body commits to a weapon it cannot sight down.
 *
 * The chest tips FORWARD into the gun (−x tips an upright bone forward), the
 * head comes down over the barrel, and a small blade squares the shoulders to
 * the target. Deliberately a third of the aimed stance in every term — the
 * whole read is "this is the compromise pose", and a body that gathered as hard
 * as it does for the sights would say the opposite.
 *
 * The ARMS are untouched. They are IK'd to the weapon and the weapon is already
 * where the gun's own script put it; what was missing was everything else.
 */
export function pointStanceOverlay(
  t: Record<string, Partial<Euler3>>, w: number, aimBlade?: number,
): void {
  // The weapon's aimed blade decides only the SIGN — a long gun leads with its
  // support shoulder and a pistol with its firing one, and a point-shoot leans
  // the same way it would aim. The AMOUNT is this overlay's own and much
  // smaller: squaring up is most of what firing from the hip is.
  const blade = POINT_BLADE * (aimBlade !== undefined && aimBlade < 0 ? -1 : 1)
  const ac = t.chest ?? (t.chest = {})
  ac.x = (ac.x ?? 0) - POINT_LEAN * w
  ac.y = (ac.y ?? 0) + blade * (1 - POINT_BELLY) * w
  const ab = t.belly ?? (t.belly = {})
  ab.x = (ab.x ?? 0) - POINT_LEAN * POINT_BELLY * w
  ab.y = (ab.y ?? 0) + blade * POINT_BELLY * w
  const ah = t.head ?? (t.head = {})
  // Down over the barrel, and countering the blade so the eyes stay on the
  // target — the same reflex `aimStanceOverlay` gives the sighted pose.
  ah.x = (ah.x ?? 0) - POINT_HEAD * w
  ah.y = (ah.y ?? 0) - blade * 0.8 * w
}

/**
 * Wall avoidance body language: the WHOLE body skirts a nearby wall, not
 * the hand alone — the torso leans and blades AWAY, the hips roll weight
 * onto the far leg, and the head keeps a wary eye on the wall (a stronger
 * glance the moment it's noticed). Proximity-driven (touch.avoid), so it
 * reads even while the hands are busy. Sign note: +z tips an upright bone
 * LEFT and +y turns it LEFT, so a wall on the RIGHT (s = +1) is avoided by
 * rolling LEFT (+z) and looking toward it (−y). The near shoulder rides the
 * chest, so the yaw blade carries it back — no separate shoulder bone.
 */
export function wallAvoidOverlay(t: Record<string, Partial<Euler3>>, inst: RigInst): void {
  const av = smoothstep(inst.touch.avoid)
  const s = inst.touch.side === 'R' ? 1 : -1
  // Torso: roll away (lean) + yaw the near shoulder back (blade), split so
  // the belly takes a share and the bend distributes up the spine.
  const ac = t.chest ?? (t.chest = {})
  ac.z = (ac.z ?? 0) + TOUCH_LEAN_AWAY * s * av
  ac.y = (ac.y ?? 0) - TOUCH_BLADE * s * av
  const ab = t.belly ?? (t.belly = {})
  ab.z = (ab.z ?? 0) + TOUCH_LEAN_AWAY * TOUCH_BELLY_SHARE * s * av
  ab.y = (ab.y ?? 0) - TOUCH_BLADE * TOUCH_BELLY_SHARE * s * av
  // Hips roll weight onto the FAR leg (the skirt); the foot-plant IK reads
  // this pelvis roll and the legs settle under it.
  const ap = t.pelvis ?? (t.pelvis = {})
  ap.z = (ap.z ?? 0) + TOUCH_HIP_ROLL * s * av
  // Head: a sustained wary look toward the wall, plus a stronger transient
  // glance the moment the wall is first noticed.
  const glance = inst.touch.glance > 0 ? Math.sin((1 - inst.touch.glance / 0.8) * Math.PI) : 0
  const ah = t.head ?? (t.head = {})
  ah.y = (ah.y ?? 0) - (TOUCH_LOOK * av + TOUCH_GLANCE * glance) * s
}

/**
 * Wall-brace body language: bracing a wall dead ahead — the chest pulls
 * UP/back OFF the wall (+x tips an upright bone back) and the head tucks
 * toward the wall / the planting hands. A running SLAM folds the chest
 * FORWARD (−x) then recovers, the head countering to hold the horizon.
 */
export function wallBraceOverlay(t: Record<string, Partial<Euler3>>, inst: RigInst, cr: number): void {
  // Relax the pull-up under the crouch so a crouched brace stays folded
  // (hands to the lowered wall) instead of standing up off it.
  const bw = smoothstep(inst.brace.blend) * (1 - cr * BRACE_CROUCH_RELAX)
  const ac = t.chest ?? (t.chest = {})
  ac.x = (ac.x ?? 0) + BRACE_TORSO_BACK * bw
  const ab = t.belly ?? (t.belly = {})
  ab.x = (ab.x ?? 0) + BRACE_TORSO_BACK * 0.4 * bw
  const ah = t.head ?? (t.head = {})
  ah.x = (ah.x ?? 0) - BRACE_LOOK * bw
  if (inst.brace.hit > 0.01) {
    const hf = inst.brace.hit
    ac.x = (ac.x ?? 0) - BRACE_HIT_FOLD * hf
    ah.x = (ah.x ?? 0) + BRACE_HIT_FOLD * 0.5 * hf
  }
}
