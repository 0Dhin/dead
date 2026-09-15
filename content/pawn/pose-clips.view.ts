import { DEFAULT_PAWN_TUNING } from '@schizo/body'
import type { PoseClipCtx, PoseClipSource } from '@schizo/client/def'
import { applyClipToRig, band, type Angles } from '../clips/rig.view'
import { applyGroundClips, applyHoverClip } from './gait-clips.view'
import { applyDrawBeat, applyReloadClip } from './gun-clips.view'
import { MeleeFlags as MF } from '../weapons/melee'
import { applyCarryStance, applyGuardStance, applyLeadTrim, applyPoseTrim, applySwingClip } from './melee-clips.view'
import { CLIPS } from '../clips/sample'
import { applyChairClips } from './chair-clips.view'
import { applySwimClips } from './swim-clips.view'
import { applyAirBeats, applyLead, applyPivot, applySkid, applyWallBeats } from './beats.view'
import { makeScooterIdle, relaxedScooterArms } from './scooter-idle.view'
import { shotBook } from '../world/camera.view'

const scooterIdle = makeScooterIdle()

/**
 * THE PAWN'S JUMP — takeoff, air and landing, each on the honest driver.
 *
 * Four phases, each on its own driver, all blended OVER the procedural pose:
 *
 *  · WIND — `jumpStart`'s p0 gather, on the ground, during the sim's
 *    JUMP_WIND_TICKS (ADR 0083).
 *  · ASCENT — the kick→tuck arc, driven by `vy`.
 *  · FALL — `jumpLoop`'s tucked hold, crossfaded in across the apex.
 *  · LANDING — `jumpLand`'s absorb-and-recover, driven by the land envelope.
 *
 * The LEGS ride the same two clips at their own authority for the whole
 * flight (ADR 0082 — the stride-leap scissor is overridden, not blended
 * with); the ARMS keep the procedural monotone motion, tempered toward the
 * clips' measured destination below.
 *
 * ── WHY THE TORSO IS NOT HANDED OVER WITH THEM ────────────────────────────
 *
 * It was, until 2026-08-24, and that is what "the upper body tilts forward and
 * back while jumping" was. Both air clips CURL the torso forward (chest −0.29
 * to −0.37 rad) while the procedural air pose leans it BACK (+0.14 at a running
 * jump, where the stride leap owns it). So every fade of clip authority swung
 * the torso across that gap, and there were four of them in one jump — in at
 * launch, out at the apex, in for the fall, out again as the fall sped up.
 * Measured on a running jump: the back line went 13.5° forward → 7.8° BACK →
 * 11.5° forward inside 0.45 s of airtime, and a fall from height rocked back
 * again mid-drop for no physical reason.
 *
 * This is the ARMS lesson (below) on the other bone group, and it has the same
 * answer: ONE owner for the whole flight. The torso is the clips' from launch
 * to touchdown — takeoff gather crossfading into the falling hold, the two
 * poses being 0.08 rad apart at the seam — and the procedural curve reads
 * through underneath at 1 − AIR_AUTHORITY the whole way, apex included.
 *
 * The REACTION pattern from the recipe (docs/animation.md): a landing rides its
 * own physical envelope — not a stride, not a wall clock, not a trigger. The
 * rig hands over `landT` (seconds since touchdown) and `landSev` (0..1 across
 * its SOFT→HARD ramp), and this file states the pacing as its own policy.
 *
 * ── HOW THE AIR CLIPS EARNED THEIR WAY BACK ───────────────────────────────
 *
 * Both were REJECTED at first measurement, and the rejection was right for
 * what was measured: replacing `airTargets` wholesale. `jumpLoop` as a loop is
 * a flat spine and a ±7° knee; `jumpStart` from p0 needed an anticipation
 * window the then-instant jump did not have (ADR 0083 later built exactly
 * that window, on the ground). What the feel pass showed is
 * that each has ONE good stretch used surgically: `jumpStart`'s
 * extension→tuck arc IS the leap effort the procedural launch lacked, and
 * `jumpLoop`'s hold is not a loop but a perfectly good falling pose. The apex
 * and the fast-fall reach stay procedural because those parts of `airTargets`
 * are genuinely better.
 *
 * ── THE LANDING TIME WARP ─────────────────────────────────────────────────
 *
 * The clip bottoms its absorb around a third of the way in, which at its
 * authored 1.25 s is ~0.3 s of compress — five times slower than the game's
 * landing, and played at face value it reads as mud. So the clip contributes
 * its SHAPE and the game keeps its TIMING: `landT` is mapped piecewise onto
 * clip time, compress in COMPRESS_S, recovery across RECOVER_S. The numbers
 * mirror the rig's own envelope feel (its 0.06 s / 0.4 s absorb) — stated here
 * as the pawn's pacing rather than imported, the same way the zombie states
 * its bands.
 *
 * ── WHAT IT DOES NOT FIGHT ────────────────────────────────────────────────
 *
 * Blended OVER the procedural pose, so the existing absorb (knee dip, arm
 * catch) is replaced by the authored shape only to the clip's authority, and
 * everything downstream keeps working. The WIELD arm passes run after the
 * pose-clip seam, so a held weapon's arm is re-claimed by its mount and IK —
 * an armed pawn plays the landing legs-and-body, a free-handed one gets the
 * full arm swing, with no gating needed here. The severe-landing hand plant
 * (`LAND_HAND_SEV`) also runs later and wins the hand, as it should.
 */

// ── THE ASCENT ─────────────────────────────────────────────────────────────
// `jumpStart`, measured: p0 is the anticipation crouch (knee −108°, arms swung
// back +32°), p≈0.1 the FULL EXTENSION (knee −66°), p≈0.35 the gathered tuck
// (−131°). The anticipation plays ON THE GROUND now — the sim winds a jump up
// for JUMP_WIND_TICKS before liftoff (ADR 0083) and `applyWind` below draws
// the gather there — so the airborne arc enters at the KICK: extended legs at
// the instant of liftoff, which is what a body that was just launched by its
// own legs looks like. Entering at p0 here would crouch a second time, in the
// air, which was the whole reported defect ("pumping our legs wrong").
//
// Driven by vy mapped against the pawn's OWN jump velocity (imported — one
// definition), so "how far into the leap" is exact at launch and 1 by apex —
// and exact only for a LEAP, which is the whole of what `applyAir` has to be
// careful about (ADR 0085). A launch that beats a jump ran off the front of this
// map into the gather; a fall never made a launch at all. Both are gated at the
// top of `applyAir`, and `site/test/pawn-air.test.ts` pins the pair.
const ASCENT_CLIP_P0 = 0.09 // the kick — full extension, fresh off the ground
const ASCENT_CLIP_P1 = 0.4 // the gathered tuck the SPINE eases into while rising

// ── THE WIND-UP (ADR 0083) ─────────────────────────────────────────────────
/**
 * The push-off gather, drawn where it happens: on the ground, during the
 * sim's JUMP_WIND_TICKS. The clip's p0 IS the authored anticipation — knee
 * folded, arms swung back — and the rig's own crouch fold (the sim borrows
 * the CROUCH flag for the wind) sinks the hips with the feet still planted.
 *
 * `legW: 0` because of that: the fold + foot IK make the legs' half of the
 * gather with the feet ON the floor, where the clip's absolute leg angles
 * would drag them through it. The clip contributes what the fold cannot —
 * the spine curl, the head, and the arm swing-back that loads the throw.
 *
 * The rig only reaches ~half of this in the 4-tick window, by design: the
 * wind is a beat, not a pose to arrive at, and the launch interrupts it mid
 * -gather exactly the way a real push-off never quite finishes its crouch.
 */
const WIND_AUTHORITY = 0.85
/** Half-width (m/s) of the vy band the torso crossfades from the takeoff
 *  gather into the falling hold over — centred on the apex, ~8 frames of the
 *  hang. The width barely matters and that is the point: the two poses it
 *  crossfades are 0.08 rad apart, so anywhere in this band reads the same. It
 *  is the AUTHORITY that must not dip (see the header), not the pose. */
const APEX_CROSS_VY = 1.2
// The crouch flash at the launch instant is the anticipation beat: the sim
// applies jump velocity instantly, so the body gathers for a blink AFTER
// leaving the ground — which still sells the effort, because the eye reads
// the sequence, not the physics. It is also the whole of the takeoff intro,
// so it plays at every speed now that the legs do (ADR 0082).

// ── THE FALL ───────────────────────────────────────────────────────────────
// `jumpLoop`, measured: a tucked HOLD (knee −98..−112°, spine flat at −33°) —
// useless as a loop, right as a falling pose. The torso takes it from the apex
// crossfade all the way to touchdown.
const FALL_HOLD_P = 0.3 // mid-hold, the steadiest frames of the clip
// The fall's legs are the hold's too (ADR 0082): knees at ~−110°, a genuine
// tuck the ascent's gather eases into across the apex with no reversal. The
// brace below is what unfolds them — once, into the landing reach.
//
// …which is also why the fall no longer RELEASES as the drop speeds up. That
// release was written to hand the landing reach — legs down, arms out — back
// before a landing could register, and it is a good reason about bones this
// call does not touch: `legW: 0`, `armW: 0`. All it could actually release was
// the torso, and releasing the torso is a 20° rock backward in mid-air (from
// the fall's forward curl to the procedural lean-back) with nothing physical
// under it. The procedural reach it was protecting arrives on its own.
const AIR_AUTHORITY = 0.7 // the procedural air pose reads through underneath

// ── THE LONG FALL ──────────────────────────────────────────────────────────
/**
 * `airDive` — the body of a fall that has been going on a while.
 *
 * MEASURED, and the measurement is why this exists. `airTargets` saturates its
 * fall weight at `vy = −6`, which arrives half a second into any drop, and
 * nothing moves after that: a 60 m fall draws ONE pose for 170 straight frames.
 * The pose it holds is the jump's throw — arms 43° BEHIND the body and 24° out,
 * elbows bent 29°, legs 11° FORWARD, head 30° down — which is right for the
 * beat after a leap and wrong for everything past it.
 *
 * The dive is the opposite shape: arms level and 38° OUT, elbows straight, legs
 * trailing 22° back, head up. That is what a body falling through air does, and
 * it is what makes a long descent read as a fall rather than as a dropped
 * mannequin.
 *
 * DRIVEN BY vy, the honest measure of "how long has this been going on" — it
 * keeps growing long after `airTargets` stopped listening. The band starts well
 * past a hop: at −8 you have fallen about 3 m, at −16 about 13, so a jump off a
 * crate never reaches it and a drop off the platform settles into it.
 */
const DIVE_IN_VY = 8 // |vy| where the dive starts to take the body…
const DIVE_FULL_VY = 16 // …and where it owns as much of it as it ever will
/** Short of 1 for the usual reason: the procedural air pose underneath carries
 *  the directional stride leap and the bank, and this is a posture over it. */
const DIVE_AUTHORITY = 0.75

// ── A FALL IS NOT A LEAP (ADR 0078) ────────────────────────────────────────
/**
 * The bands above are written for the descent of a JUMP and are right for one:
 * a leap has a stride split along travel, so the dive comes in slowly and
 * leaves a quarter of the body to the procedural pose underneath.
 *
 * A fall has no leap behind it — a jetpack cutting out, a foot off a ledge, a
 * body dropped in. There is no stride to preserve, and leaving one showing IS
 * the reported defect: the legs split along travel, and a sideways fall read
 * as a mid-air vault.
 *
 * ── AND THE FIX IS LEGS ONLY ──
 *
 * The first cut raised the shared dive's authority outright, and
 * `site/test/pawn-landing.test.ts` refused it: 7.5° of torso travel through a
 * drop against a 4° budget. The test is right, and it is the one this file
 * exists to satisfy — more spine handed to a clip swings it further when the
 * brace hands back near the ground, which is the mid-air rock the header
 * spends forty lines on.
 *
 * It was also the wrong fix. Nothing was wrong with the torso. So the shared
 * dive keeps its band AND its authority byte-for-byte, and a declared fall
 * adds a SECOND pass that takes only the legs — early, and near-total, so the
 * stride leap underneath is overwritten rather than blended with.
 */
const FALL_DIVE_IN_VY = 0.5 // …the moment you are actually going down
const FALL_DIVE_FULL_VY = 6 // …and settled well before a jump would even start
/** Not 1: the last few percent lets the bank still read, and a clip at full
 *  authority is a mannequin. */
const FALL_DIVE_LEG_AUTHORITY = 0.95

/**
 * …and the BRACE that takes it back as the ground arrives.
 *
 * A dive held into the floor is worse than no dive at all: the pose belongs to
 * the part of a fall with air underneath it. So it hands back to `airTargets`'
 * landing reach — legs down, arms out — on `groundDist`, the probe the rig
 * casts while airborne.
 *
 * Stated in SECONDS to impact rather than in metres, because that is what a
 * body anticipating a landing is actually reacting to: `dist / |vy|`. At 28 m/s
 * a 4 m warning is 0.14 s and far too late; at 6 m/s the same 4 m is 0.66 s and
 * early enough to look deliberate. One number in time is right at both.
 */
const BRACE_S = 0.45 // seconds to impact where the dive starts giving way…
const BRACE_DONE_S = 0.18 // …and where the landing reach has it back outright

// ── the arms, tempered toward the CLIPS' OWN answer ────────────────────────
// The procedural throw sweeps the arms far behind (x −1.35 at launch) with
// almost no spread (z ∓0.12) — a diver's arms on a body that is tucking. The
// AUTHORED hold disagrees, measured off the baked table: jumpLoop@0.3 puts
// the arms at x ≈ 0 — neither behind nor forward — spread wide (z −1.24/+1.31)
// with bent elbows (forearms 0.34/0.61), and jumpStart's tuck agrees. That is
// the balancing spread a body in the air actually makes.
//
// Playing the clip arms directly is still banned (measured: four direction
// reversals across one flight — the flap). So the MEASURED HOLD is encoded as
// temper CONSTANTS instead: each air frame lerps every arm channel a fixed
// fraction toward it. Scaling a monotone procedural curve toward a constant
// keeps it monotone, so the no-flap guarantee survives while the destination
// is the clip's.
const ARM_SOFTEN = 0.65 // how much of the procedural swing is given up
const ARM_AIR_X = -0.05 // the hold's ~0: arms at the sides, not swept behind
/** Spread, sign per side. A shade under the clip's 1.25 so the procedural
 *  fall-widening still reads through as motion. */
const ARM_AIR_Z = 1.05
const FOREARM_AIR_X = 0.5 // the hold's bent elbow, between its 0.34 and 0.61

// ── what the air clips may and may not own ─────────────────────────────────
// ARMS: never DIRECTLY. Measured, clip arms produced FOUR direction reversals
// across one jump — every phase handoff swung them 0.3–0.4 rad against the
// procedural air arms, which reads as flapping. The procedural curve is
// monotone in vy and cannot reverse, so it owns the MOTION — and the temper
// below points that motion at the clips' own DESTINATION, measured off the
// hold (arms neutral, spread wide, elbows bent) and encoded as constants.
//
// LEGS: the clips', at EVERY speed (ADR 0082). This inverts the original
// policy, which faded clip legs out with ground speed so a running jump kept
// `airTargets`' stride leap — legs split along travel, arms scissored. That
// split was rejected on sight ("we don't like moving our legs like that at
// all"), and the pantomime the old note feared from a symmetric tuck turned
// out to be the lesser evil by a distance. The legs now ride one authored arc
// for the whole flight — crouch-flash → extension → tuck (jumpStart, the
// spine's own phase) → the fall hold (jumpLoop) — and are RELEASED into the
// procedural landing reach by the same brace the dive uses, so they come down
// before the ground does. Short of full authority so ~a tenth of the split
// still reads through: the directional flavour without the scissor. (The
// crouch-flash later moved to the GROUND — ADR 0083's wind-up — so the
// airborne arc enters at the kick; see ASCENT_CLIP_P0.)
//
// This also retires the old leg pump concern at its root: the pump was the
// apex HANDOFF (clip legs → procedural curve → fall refold, three reversals).
// With the clip owning the legs continuously there is no mid-air handoff —
// the tuck eases ~25° into the hold across the apex and unfolds ONCE, into
// the landing reach.
//
// SPINE: at every speed, unchanged — the takeoff gather and the falling curl
// are direction-agnostic. The bank holds no real run-leap clip (`ninjaJump*`
// is a somersault tuck at −160° knee), so the directional read is the spine
// lean plus the surviving fraction of the split.
const JUMP_LEG_AUTHORITY = 0.9

const JUMP_VY = DEFAULT_PAWN_TUNING.JUMP_VELOCITY

/** The flight, as ONE crossfade. Split out of `apply` so the landing stays
 *  readable. */
function applyAir(t: Angles, c: PoseClipCtx): void {
  // Where the torso is between the two clips: 0 on the way up, 1 once the fall
  // is under way, crossing over the apex.
  // A DECLARED FALL is 1 outright, rising or not (ADR 0085): the ascent below
  // is a LEAP's, and a fall has no leap behind it. A jetpack cut is the case
  // that made it matter — the one fall still going UP when it begins, coasting
  // on thrust already spent, where a takeoff draws a push-off that never
  // happened. The argument this file already makes about a fall's DESCENT (the
  // FALL_DIVE legs), made about its ascent.
  const toFall = c.mode === 'fall' ? 1 : band(-c.vy, -APEX_CROSS_VY, APEX_CROSS_VY)
  // The ascent's own time: 0 at launch (the crouch flash), P1 by the apex.
  // Past the apex `vy` is negative and this clamps to 1, so the gather simply
  // HOLDS at P1 while it hands over — it never plays backwards.
  //
  // FLOORED AT 0, the structural half of the gate above (ADR 0085). Everything
  // below ASCENT_CLIP_P0 is GROUND gather (ADR 0083 put it there), and JUMP_VY
  // is the only launch speed this map is honest at: anything leaving the ground
  // FASTER lands on a negative p, which the sampler clamps INTO that gather —
  // the legs re-crouch in mid-air and kick out of it, which is the double pump
  // (the jetpack cuts at up to 11 m/s against a jump's 5.6). The floor closes
  // it for every launcher, not just the one that found it.
  const rise = Math.min(1, Math.max(0, 1 - c.vy / JUMP_VY))
  const p = ASCENT_CLIP_P0 + rise * (ASCENT_CLIP_P1 - ASCENT_CLIP_P0)
  const wRise = AIR_AUTHORITY * (1 - toFall)
  applyClipToRig(t, CLIPS.jumpStart!, p, wRise, { armW: 0, legW: 0 })
  // …and the falling hold over the top of it. The weight is COMPENSATED for
  // the blend that just happened: two sequential lerps at w₁ then w₂ leave the
  // procedural pose reading through at (1−w₁)(1−w₂), so w₂ is solved to hold
  // that product at exactly 1 − AIR_AUTHORITY. Without it the total authority
  // sags mid-crossfade (0.58 at the middle, against 0.7 either side) and the
  // apex grows a small version of the same rock this file exists to remove.
  const wFall = (AIR_AUTHORITY * toFall) / (1 - wRise)
  applyClipToRig(t, CLIPS.jumpLoop!, FALL_HOLD_P, wFall, { armW: 0, legW: 0 })
  // THE LEGS (ADR 0082): the same two clips, as their own passes at their own
  // authority — the FALL leg-pass pattern, and for the same reason: the two
  // answers differ in one bone group. Same phase and the same crossfade as the
  // spine, so the whole body gathers and falls together; `brace` releases them
  // into the procedural landing reach as the ground arrives, the one unfold of
  // the flight. This is what overrides the stride-leap scissor at speed.
  const fall = -c.vy
  const impact = c.groundDist / Math.max(fall, 0.001)
  const brace = band(impact, BRACE_DONE_S, BRACE_S)
  const legRise = JUMP_LEG_AUTHORITY * brace * (1 - toFall)
  if (legRise > 0.001) applyClipToRig(t, CLIPS.jumpStart!, p, legRise, { armW: 0, spineW: 0, headW: 0 })
  const legFall = (JUMP_LEG_AUTHORITY * brace * toFall) / (1 - legRise)
  if (legFall > 0.001) applyClipToRig(t, CLIPS.jumpLoop!, FALL_HOLD_P, legFall, { armW: 0, spineW: 0, headW: 0 })
  // …and past a hop, the WHOLE body settles into the dive — arms and all. It
  // gives way again as the ground arrives, so the landing reach is back before
  // the reach is needed.
  // A declared FALL takes the dive immediately and almost whole; a leap's
  // descent keeps the slow band (ADR 0078).
  // The SHARED dive — torso, arms, head — on its original band and authority,
  // untouched by ADR 0078. Every number a leap's descent draws is the number it
  // drew before, which is what keeps `pawn-landing`'s torso budget honest.
  const dive = band(fall, DIVE_IN_VY, DIVE_FULL_VY) * brace
  if (dive > 0.001) applyClipToRig(t, CLIPS.airDive!, 0.5, DIVE_AUTHORITY * dive)
  // …and the LEGS again, harder and much earlier, but ONLY on a declared fall.
  //
  // A second layered pass rather than parameters threaded through the first,
  // because the two answers differ in exactly one bone group and on exactly one
  // axis — and because it makes the guarantee above structural: the shared call
  // is not reachable from anything this addendum added.
  if (c.mode === 'fall') {
    const legDive = band(fall, FALL_DIVE_IN_VY, FALL_DIVE_FULL_VY) * brace
    if (legDive > 0.001) {
      applyClipToRig(t, CLIPS.airDive!, 0.5, FALL_DIVE_LEG_AUTHORITY * legDive, {
        armW: 0,
        spineW: 0,
        headW: 0,
      })
    }
  }
  // The arm temper, every air frame regardless of clip weight — see ARM_SOFTEN.
  for (const side of ['L', 'R'] as const) {
    const arm = t[`arm${side}`]
    if (arm?.x !== undefined) {
      arm.x = arm.x * (1 - ARM_SOFTEN) + ARM_AIR_X * ARM_SOFTEN
      const zOut = side === 'L' ? -ARM_AIR_Z : ARM_AIR_Z
      arm.z = (arm.z ?? 0) * (1 - ARM_SOFTEN) + zOut * ARM_SOFTEN
    }
    const fore = t[`foreArm${side}`]
    if (fore?.x !== undefined) fore.x = fore.x * (1 - ARM_SOFTEN) + FOREARM_AIR_X * ARM_SOFTEN
  }
}

/** Where the clip's own motion actually lives, measured off the baked table:
 *  deepest knee at ~p 0.15, recovered and flat by ~p 0.7. The tail is a hold
 *  worth nothing, so the map never plays it. */
const P_DEEP = 0.15
const P_END = 0.7

/** The pawn's landing pacing: snap to deepest, then a weighted recover. These
 *  mirror the rig's own envelope (0.06 s compress, 0.4 s recover) — the two
 *  systems should breathe together, and if the rig's feel is retuned this is
 *  the pair to retune with it. */
const COMPRESS_S = 0.06
const RECOVER_S = 0.4

/** How much of the pose the clip takes at full severity. Short of 1 so the
 *  procedural catch underneath still reads through, like every overlay. */
const AUTHORITY_MAX = 0.85
/** …and at severity 0 (a step off a curb barely registers). The floor keeps a
 *  soft touchdown from snapping a visible pose change on every hop. */
const AUTHORITY_MIN_FRAC = 0.35

/** The last stretch of the recovery eases the clip out instead of stopping it,
 *  so the pose hands back to the gait rather than releasing on a step. */
const FADE_TAIL = 0.3

/**
 * How much of the pose the landing takes this frame, 0 when it is not playing:
 * severity-scaled, and eased out across the tail so the pose hands back to the
 * gait rather than releasing on a step.
 */
function landWeight(c: PoseClipCtx): number {
  // Not landing at all: never landed (landT starts at 99) or too light to read
  // — a curb step stays the procedural absorb's.
  if (c.landSev <= 0.02) return 0
  const total = COMPRESS_S + RECOVER_S
  if (c.landT >= total) return 0
  let fade = 1
  if (c.landT >= COMPRESS_S) {
    const r = (c.landT - COMPRESS_S) / RECOVER_S
    if (r > 1 - FADE_TAIL) fade = 1 - band(r, 1 - FADE_TAIL, 1)
  }
  return AUTHORITY_MAX * (AUTHORITY_MIN_FRAC + (1 - AUTHORITY_MIN_FRAC) * c.landSev) * fade
}

/** The piecewise time warp: game time → clip time. */
function landClipTime(c: PoseClipCtx): number {
  if (c.landT < COMPRESS_S) return (c.landT / COMPRESS_S) * P_DEEP
  const r = (c.landT - COMPRESS_S) / RECOVER_S
  return P_DEEP + r * (P_END - P_DEEP)
}

/**
 * THE HURT POSTURE — how much of the torso the tired stance takes at full
 * stagger.
 *
 * `VRM|Tired` is an idle stance, and what earns it here is the fold: measured
 * against the neutral `idleLoop` it carries **17° more spine pitch and 14° more
 * head drop**, held flat across its whole 1.67 s while it breathes ±1.4°. So it
 * is a POSTURE with a little life in it, which is exactly what a body that has
 * just been clubbed is doing while it walks the hit off.
 *
 * 0.55 rather than 1: at full authority the absolute blend would take the run's
 * own lean with it, and the fold has to read as something laid over the gait
 * rather than instead of it. ~9° of extra fold at the peak — plainly visible on
 * the shoulder camera, not a crouch.
 */
const TIRED_AUTHORITY = 0.55

/**
 * …and the WHOLE POINT of using this lane rather than the action lane.
 *
 * The snare after a zombie swipe runs 89 ticks (1.48 s) at 0.55× speed with no
 * sprint, and it was signalled by the impact alone: the drawn eye jumps 137 mm
 * on the frame the hit lands and is back inside its 5.9 mm standing wander by
 * t+60, with a third of the window still to run (ADR 0062). A one-shot cannot
 * cover a window — it plays and ends. A posture weighted by the window's own
 * replicated flag covers it exactly, and stops exactly when the legs get their
 * speed back.
 *
 * LEGS AND ARMS SIT IT OUT. The legs are carrying the slowed locomotion, which
 * is the mechanic itself and must keep reading; the arms are holding a weapon
 * (a seated gun swings with any authored arm — ADR 0024). The spine and head
 * are the whole of what a hunch is anyway.
 */
export const pawnPoseClip: PoseClipSource = {
  // No `stride`, and now for two reasons rather than one: a REACTION must not
  // hijack the distance the gait covers per cycle, and the pawn's locomotion
  // clips deliberately do not own it either (`gait-clips.view.ts` has the
  // measurements). The rig keeps its procedural stride — this absence is the
  // whole reason `stride` is optional.

  apply(t, c: PoseClipCtx) {
    if (shotBook.title && c.mode === 'ground') {
      const idle = CLIPS.idleLoop!
      applyClipToRig(t, idle, ((c.idleT * .7) / idle.duration) % 1, 1, { headW: 0 })
      relaxedScooterArms(t, c)
      return
    }
    const scooterResting = scooterIdle.resting(c)
    // The swim owns its whole body (ADR 0105): a swimmer is airborne to the
    // probe and slow enough to hover, and is neither.
    if (c.mode === 'swim') return applySwimClips(t, c)
    // The air clips own their two phases; the hover owns its own stance.
    if (c.mode === 'hover') return applyHoverClip(t, c)
    // A fall runs the same painter as a leap's descent — the ascent half is
    // simply never reached (`toRise` is a function of a positive vy) and the
    // dive constants above swap. One code path, two sets of numbers, rather
    // than a second painter that would drift from this one.
    if (c.mode === 'air' || c.mode === 'fall') {
      applyAir(t, c)
      // …and the BEATS at the edges of the air: a kick off a wall, a peel off
      // one, a pack that has just cut (`beats.view.ts`). Added over the
      // flight, so the ascent and the dive keep reading through them.
      applyAirBeats(t, c)
      return
    }

    // THE WIND-UP (ADR 0083): the gather over the stance, in the landing's
    // place — a winding body cannot also be landing (a buffered bunny-hop
    // press starts the wind while `landT` is still hot, and drawing both
    // gathers at once doubled the crouch).
    const winding = c.mode === 'wind'
    if (winding) {
      applyGroundClips(t, c, 0)
      applyClipToRig(t, CLIPS.jumpStart!, 0, WIND_AUTHORITY, { legW: 0 })
      return
    }

    // THE RELOAD, and it goes on regardless of what the legs are doing — a
    // magazine change is an upper-body act (the clip's chest moves 0.2° and its
    // legs under 1°, measured), so it layers over a walk, a crouch or a stand
    // without any of them having to stand down for it. Applied LAST of the
    // ground lanes for the same reason, below.
    const reloading = c.reload > 0.01

    // On the ground, in layers: the STANCE the body is holding first — walk,
    // run, crouch, or the standing posture — then the landing REACTION over the
    // top of it, because a reaction is a thing that happens to a pose rather
    // than a pose of its own.
    //
    // The landing's weight is worked out FIRST so the stance can stand down for
    // it. Two authored layers lerping one chest compound rather than blend: at
    // full authority each, the generated pose underneath was left reading at 6%
    // — and the procedural absorb is exactly what a landing wants underneath it.
    const landing = landWeight(c)
    applyGroundClips(t, c, landing)
    if (scooterResting) relaxedScooterArms(t, c)
    // THE BEATS AND THE FIRED REACTIONS (`beats.view.ts`, ADR 0108/0109):
    // a wall's catch — the rig tells content a body on a wall is on the
    // ground (ADR 0091), so it lands on this lane — then the skid and the
    // pivot on their own clocks, then the head leading a turn. All added over
    // the stance, before the hurt posture and the landing, which are the
    // sharper reactions and have to read through.
    applyWallBeats(t, c)
    applySkid(t, c)
    applyPivot(t, c)
    applyLead(t, c)
    applyDrawBeat(t, c)
    // THE HURT POSTURE, over the stance and under the landing. Sampled on the
    // WALL CLOCK, not the stagger's own elapsed time: the clip closes its loop
    // to 0.1° (measured — tighter than `idleLoop`'s 0.2–0.4°), so it can be
    // entered at any phase and left at any phase without a seam, and the
    // breathing keeps running rather than restarting on every hit. The ease is
    // the renderer's (`PoseClipCtx.stagger`), so there is nothing to clock here.
    //
    // UNDER the landing because a landing is the sharper, shorter reaction and
    // has to read through: `applyClipToRig` blends TOWARD its pose, so the
    // landing lerps out of whatever fold this left rather than adding to it,
    // and a body clubbed mid-air still absorbs its touchdown properly.
    if (c.stagger > 0.001) {
      applyClipToRig(t, CLIPS.tired!, (c.idleT / CLIPS.tired!.duration) % 1, TIRED_AUTHORITY * c.stagger, {
        legW: 0,
        armW: 0,
      })
    }
    if (landing > 0.001) applyClipToRig(t, CLIPS.jumpLand!, landClipTime(c), landing)
    // …and the reload over the top of all of it. Last because it is the only
    // lane here with no second owner: the stance and the landing are both
    // blending against a generated pose that still has to read through, and the
    // reload's arms are blending against nothing at all (the wield IK has let
    // go of them for the duration — `gun-clips.view.ts`).
    if (reloading) applyReloadClip(t, c)
    // …and the SWING over even that (ADR 0074). Last of all, because it is the
    // one lane that takes the body rather than borrowing from it: a reload is
    // the window where a weapon's owners let go, and a swing is the window
    // where they take the torso, the legs and the free arm together. Nothing
    // under it wants those while an axe is coming down.
    //
    // The two cannot both be up — a weapon that is swinging is not reloading —
    // so the order between them is a formality rather than a blend decision.
    // …and, UNDER the swing, the stance a body holds a swung weapon in at all
    // other times (`PoseClipCtx.melee`). Below the swing because a window
    // outranks a state: while the axe is coming down the stance has nothing to
    // say, and `applyCarryStance` yields to it rather than blending against it.
    // GUARDING outranks carrying — a body cannot be casually holding an axe
    // and braced behind it at once — and both yield to the swing above them.
    if (c.melee > 0.01) {
      if ((c.stance & MF.GUARD) !== 0) applyGuardStance(t, c)
      else applyCarryStance(t, c)
    }
    if (c.swing > 0.01) applySwingClip(t, c)
    // …and the authored trim last, over whichever lane ran — it is an offset
    // on the result, not a competitor to it. Empty by default (see POSE_TRIM).
    applyPoseTrim(t, c)
  },
  afterIk(t, c) {
    applyLeadTrim(t, c)
  },
  /**
   * The SEAT lane. A seat claims the pose and switches every pass above out,
   * which is correct for a truck cab and wrong for a machine you drive with
   * your arms — see `chair-clips.view.ts`. This dispatches on the posture tag,
   * so every seat this pawn ever sits in that is not a wheelchair falls
   * straight through and is its static posture, exactly as before.
   */
  seated(t, c) {
    if (c.posture === 'scooter') {
      for (const name of Object.keys(t)) t[name] = { x: 0, y: 0, z: 0 }
      // The contact adapter owns the riding arms. Underneath it keep a live
      // relaxed idle, so releasing a grip returns to idle rather than a saved
      // pre-mount walk/weapon pose or the generic seated arm bend.
      scooterIdle.seated(c)
      relaxedScooterArms(t, c)
      t.belly = { x: -.08 }; t.chest = { x: -.06 }
      t.thighL = { x: -.08, z: -.06 }; t.thighR = { x: .08, z: .06 }
      t.shinL = { x: -.14 }; t.shinR = { x: -.14 }
      return
    }
    applyChairClips(t, c)
  },
}
