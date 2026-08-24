import { DEFAULT_PAWN_TUNING } from '@schizo/body'
import type { PoseClipCtx, PoseClipSource } from '@schizo/client/def'
import { applyClipToRig, type Angles } from '../clips/rig.view'
import { CLIPS } from '../clips/sample'

/**
 * THE PAWN'S JUMP — takeoff, air and landing, each on the honest driver.
 *
 * Three phases, three treatments, all blended OVER the procedural pose:
 *
 *  · ASCENT — `jumpStart`'s extension→tuck arc, driven by `vy`.
 *  · EARLY FALL — `jumpLoop`'s tucked hold, driven by `vy`, released as the
 *    fall speeds up so the procedural landing reach comes back.
 *  · LANDING — `jumpLand`'s absorb-and-recover, driven by the land envelope.
 *
 * The APEX is deliberately nobody's: both air clips fade to zero near vy = 0,
 * so the procedural apex tuck — which is tied to the sim's own APEX_HANG and
 * is the good part of `airTargets` — owns the hang. Fading through the
 * procedural pose is also what makes the ascent→fall handover continuous
 * without the two clips having to agree at the seam.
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
 * a flat spine and a ±7° knee; `jumpStart` from p0 needs an anticipation
 * window the instant-velocity jump does not have. What the feel pass showed is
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
// (−131°). The sim applies jump velocity instantly so the anticipation can
// never play — the arc is entered AT the extension, which is where a body that
// just left the ground actually is, and gathered into the tuck as it rises.
//
// Driven by vy mapped against the pawn's OWN jump velocity (imported — one
// definition), so "how far into the leap" is exact at launch and 1 by apex.
const ASCENT_CLIP_P0 = 0.0 // the anticipation crouch — a launch-instant flash
const ASCENT_CLIP_P1 = 0.4 // the gathered tuck the SPINE eases into while rising
/** vy below which the ascent clip fades out and hands the APEX to the
 *  procedural tuck (which carries the sim's own hang-time). */
const APEX_FADE_VY = 1.6
/**
 * The LEGS leave the clip long before the spine does. The clip's arc runs
 * crouch → extension → deep tuck (−131°), and letting the legs ride it all the
 * way meant an 80° unfold across the apex handoff, then a refold for the fall
 * tuck — the leg pump. So the legs play only the PUSH-OFF (crouch-flash →
 * extension, the first ~0.2 s) and hand to the procedural curve, which is
 * continuous through apex and fall by construction. The crouch flash at the
 * launch instant is also the anticipation beat: the body gathers for a blink
 * before the kick reads, which is what sells effort without a sim wind-up.
 */
const LEG_FULL_VY = 4.2 // legs fully clip-driven above this…
const LEG_OFF_VY = 2.4 // …and fully procedural below it — released pre-tuck

// ── THE EARLY FALL ─────────────────────────────────────────────────────────
// `jumpLoop`, measured: a tucked HOLD (knee −98..−112°, spine flat at −33°) —
// useless as a loop, right as a falling pose. Held through the early drop,
// then RELEASED as the fall speeds up: past FALL_RELEASE the procedural
// falling reach (legs down, arms out for the landing) takes back over —
// which is also before SOFT_VY, so the reach is fully back by the time a
// landing could register.
const FALL_HOLD_P = 0.3 // mid-hold, the steadiest frames of the clip
// LEGS SIT THE FALL OUT entirely: the hold's knees (−110°) measured barely
// apart from the procedural reach (−0.5 vs −0.45 rad live), yet ramping them
// in and out added two more micro-folds to the pump. The fall keeps the
// clip's spine curl only.
// The ramp-in starts CLEAR of the apex hang: the sim relaxes gravity near the
// apex (APEX_HANG), so the body lingers at small |vy| — a tuck ramping in from
// zero was already a third visible during the hang, which is exactly the beat
// the procedural apex tuck owns. Found by the apex-silence test.
const FALL_IN_START_VY = 0.9 // |vy| where the fall tuck begins…
const FALL_IN_VY = 2.2 // …and where it is fully in
const FALL_RELEASE_VY = 3.4 // …starts releasing…
const FALL_GONE_VY = 5.2 // …and is fully handed back to the reach
const AIR_AUTHORITY = 0.7 // the procedural air pose reads through underneath

// ── the arms, softened rather than driven ──────────────────────────────────
// The procedural throw sweeps the arms to −74° behind at launch (airTargets:
// −0.55 − 0.8a), which read as too far back. That curve is golden-pinned
// framework, so it is TEMPERED here instead: each air frame lerps the arms a
// fixed fraction toward a mild raise. Scaling a monotone curve toward a
// constant keeps it monotone, so this cannot re-introduce the flap the clip
// arms caused — the arms still make exactly one throw-and-settle.
const ARM_SOFTEN = 0.4 // how much of the procedural swing is given up
const ARM_AIR_X = -0.45 // …toward this: just forward of a hang, arms ready

// ── what the air clips may and may not own ─────────────────────────────────
// ARMS: never. Measured, clip arms produced FOUR direction reversals across
// one jump — every phase handoff (launch → apex → fall → reach) swung them
// 0.3–0.4 rad against the procedural air arms, which reads as flapping. The
// procedural arm curve is monotone in vy and cannot reverse, so it owns the
// arms outright.
//
// LEGS: fade with ground speed. A RUNNING jump keeps the stride leap —
// `airTargets` splits the legs along the travel direction (a strafe jump reads
// as a sideways vault), and a symmetric clip over that mushes it into
// pantomime. Full legs for a standing hop, gone by a sprint.
//
// SPINE: at every speed. The takeoff gather and the falling curl are
// direction-agnostic, so they are precisely the part of the authored effort a
// running jump can take without losing its directional read — which is also
// what "improve the forward jump" comes down to, since the bank holds no real
// run-leap clip (`ninjaJump*` is a somersault tuck at −160° knee, `airDive` a
// near-static hold).
const AIR_FULL_SPEED = 1.5
const AIR_ZERO_SPEED = 3.5

const JUMP_VY = DEFAULT_PAWN_TUNING.JUMP_VELOCITY

/** 0..1 smoothstep between two edges — the same easing every band here uses. */
const band = (v: number, lo: number, hi: number): number => {
  if (v <= lo) return 0
  if (v >= hi) return 1
  const u = (v - lo) / (hi - lo)
  return u * u * (3 - 2 * u)
}

/** The two air phases. Split out of `apply` so the landing stays readable. */
function applyAir(t: Angles, c: PoseClipCtx): void {
  const legGate = 1 - band(c.speed, AIR_FULL_SPEED, AIR_ZERO_SPEED)
  if (c.vy > 0) {
    // Rising: the crouch-flash → extension push-off for the legs, the longer
    // gather for the spine, everything fading for the apex.
    const rise = Math.min(1, 1 - c.vy / JUMP_VY)
    const p = ASCENT_CLIP_P0 + rise * (ASCENT_CLIP_P1 - ASCENT_CLIP_P0)
    const w = AIR_AUTHORITY * band(c.vy, 0, APEX_FADE_VY)
    const legW = legGate * band(c.vy, LEG_OFF_VY, LEG_FULL_VY)
    applyClipToRig(t, CLIPS.jumpStart!, p, w, { armW: 0, legW })
  } else {
    // Falling: the spine keeps the curl; the legs stay procedural throughout.
    const fall = -c.vy
    const w = AIR_AUTHORITY * band(fall, FALL_IN_START_VY, FALL_IN_VY) *
      (1 - band(fall, FALL_RELEASE_VY, FALL_GONE_VY))
    applyClipToRig(t, CLIPS.jumpLoop!, FALL_HOLD_P, w, { armW: 0, legW: 0 })
  }
  // The arm temper, every air frame regardless of clip weight — see ARM_SOFTEN.
  for (const bone of ['armL', 'armR'] as const) {
    const e = t[bone]
    if (e?.x !== undefined) e.x = e.x * (1 - ARM_SOFTEN) + ARM_AIR_X * ARM_SOFTEN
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

export const pawnPoseClip: PoseClipSource = {
  // No `stride`: the pawn's clips do not own locomotion, and a reaction must
  // not hijack the distance the gait covers per cycle. The rig keeps its
  // procedural stride — this absence is the whole reason `stride` is optional.

  apply(t, c: PoseClipCtx) {
    // The air clips own their two phases; the hover owns itself entirely.
    if (c.mode === 'hover') return
    if (c.mode === 'air') return applyAir(t, c)

    // On the ground: the landing, riding its own envelope.
    // Not landing at all: never landed (landT starts at 99) or too light to
    // read — a curb step stays the procedural absorb's.
    if (c.landSev <= 0.02) return
    const total = COMPRESS_S + RECOVER_S
    if (c.landT >= total) return

    // The piecewise time warp: game time → clip time.
    let p: number
    let fade = 1
    if (c.landT < COMPRESS_S) {
      p = (c.landT / COMPRESS_S) * P_DEEP
    } else {
      const r = (c.landT - COMPRESS_S) / RECOVER_S
      p = P_DEEP + r * (P_END - P_DEEP)
      if (r > 1 - FADE_TAIL) {
        const u = (r - (1 - FADE_TAIL)) / FADE_TAIL
        fade = 1 - u * u * (3 - 2 * u) // smoothstep out
      }
    }

    const authority = AUTHORITY_MAX * (AUTHORITY_MIN_FRAC + (1 - AUTHORITY_MIN_FRAC) * c.landSev)
    applyClipToRig(t, CLIPS.jumpLand!, p, authority * fade)
  },
}
