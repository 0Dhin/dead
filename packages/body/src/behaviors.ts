import { DT, BASE_MASS, clamp, dSin, qAxisAngle, smoothstep, vNorm, type Ctx, type V3 } from '@schizo/engine'
import { mirrorPose, SUPINE_TO_SEATED, SEATED_TO_STAND, PRONE_TO_KNEES, KNEES_TO_STAND, GETUP_ROOM, GETUP_WALL_PAD, groundFrame,
  CLIPS, SIDE_TO_SEATED, applyPins, centreOfMass, classify, clipId, poseLerp,
  readPose, routeFor, sampleGetup, uprightAssist, type GetupClip,
} from './getup'
import { ELBOW_K, NECK_K, SHOULDER_K, applyPose as applyMuscles, armFwd, bend, spineRot, tones3, track, type Pose } from './muscle'

/**
 * Ragdoll behaviors (schizo ADR 0026 R1 → schizo ADR 0027) — the Euphoria-shaped layer
 * that turns a crashed body from a sack of joints into one that ACTS:
 * catch-fall on the way down, protect the head through the tumble, clutch
 * the wound, writhe, and push itself back up in stages. Written at R1 for
 * the crash-double entity; since R5 (schizo ADR 0027) it drives the PAWN'S OWN
 * standing doll in ragdoll mode — same skeleton, same joint names, zero
 * changes needed beyond the ground-relative hoist. Each behavior is a few
 * lines of tone + muscle-target policy; physics does the acting, so the
 * output differs every crash while staying bit-deterministic (ctx.rng seeds
 * the variation, dSin drives the oscillators, and the replay canary polices
 * all of it).
 *
 * SIM DOMAIN (det-guard scans this file): IEEE-exact arithmetic, dSin/dCos,
 * ctx.rng — no Math.sin, no wall clock.
 *
 * Muscle model: per-joint solver motors (MotorCap.trackRotation for the
 * spherical shoulders/hips/spine/neck, targetAngle for the revolute elbows/
 * knees/ankles),
 * every gain scaled by a per-region TONE in 0..1. Tone is the whole
 * dramatic register — bracing is high tone, dying is a drain to zero.
 */

// ---------------------------------------------------------------------------
// Tuning — the feel table. The muscle gains + damping live in muscle.ts
// (shared with the standing doll, R2); what's here is crash-behavior policy.
// ---------------------------------------------------------------------------
/** Impact prediction: how far ahead (m) along the velocity we look for the
 *  surface we're about to hit, and the speed (m/s) below which nobody
 *  braces (a gentle drop reads better limp). */
const BRACE_LOOKAHEAD = 3.0
const BRACE_MIN_SPEED = 4.0
/** Speed (m/s) under which the tumble counts as settled enough to recover.
 *  Squared compare in code. Matches the old ragdoll's settle feel. */
const SETTLE_SPEED = 1.1
/** Ticks of quiet before the body starts getting up, + rng jitter so a
 *  crowd of ragdolls never stands in lockstep. */
/** Ticks of pure limpness at the start of a flight before the composure
 *  eases in, and how long the ease takes. */
const AIR_LOOSE_TICKS = 22
const AIR_COMPOSE_IN = 20
/** Ticks of firm arm drive at the START of a settle — the one window where
 *  a skyward-parked limb can still be brought down (see the arrive line). */
const SETTLE_ARM_BEAT = 16
const SETTLE_BEAT = 34
const SETTLE_BEAT_JITTER = 30
/** Near-still ticks that count as "landed on something the floor probe can't
 *  see" (0.4 s). Comfortably past the momentary stillness at the apex of a
 *  throw, comfortably short of the 10 s failsafe it replaces. */
const AIR_STILL_TICKS = 25
/** Pelvis height above the floor that counts as stood (standing is 0.96). */
const STAND_DONE = 0.82
/** The get-up's floor probe. The behavior's own grounded test uses a SHORT
 *  ray (a body is airborne if there is no floor within half a body length);
 *  the push needs to see the floor from standing height, which is past that.
 *  Two probes, two questions — sharing one made the body "airborne" the
 *  moment it stood up. */
const STAND_PROBE = 1.4
/* The HOIST is gone. It was a 102 %-of-body-weight near-hover applied
 * straight up at the pelvis for the whole get-up, and it existed because the
 * feet were never under the body and the legs could not push at all. The
 * root pin in getup.ts replaces it: a quarter of body weight, guiding the
 * pelvis along the get-up's actual path — up, back over the feet, then up —
 * instead of levitating a horizontal body. */
/** DEATH: ticks over which the muscles drain to nothing (the Euphoria dying
 *  register — never a switch), and how long the wound arm keeps pressing
 *  before it too lets go. */
const DEATH_DRAIN = 55
const CLUTCH_HOLD = 100
/** …and how much of that drain a HEADSHOT keeps ([ADR 0033](../../../docs/decisions/0033-a-headshot-death-may-not-go-to-zero-tone.md)).
 *
 *  A headshot is "let go, not acted" — no press, and a limper drain than a
 *  body death. It used to be a literal 0, and that was the bug: zero tone
 *  makes `track` take world.ts's `relax` path (stiffness 1e-9, damping 0), so
 *  every joint goes FREE on the death tick. A doll carrying forward momentum
 *  into a free 13-box chain with hard angular limits pops on ground contact —
 *  one solver step turning a 2 m/s forearm into 60-250 m/s and throwing the
 *  corpse metres into the air. Measured on the shipped zombie, 8 seeds:
 *  headshots launched 7/8 (worst 160.9 m/s, a part 3.20 m up half a second
 *  after landing); chest and leg deaths 0/8.
 *
 *  0.5 is the first value that is fully clean (0/8, worst 6.5 m/s — a chest
 *  death's own number). This is NOT a dial to shade: 0.25 is back to 6/8 and
 *  179 m/s, and a fast ramp to zero measured WORSE than no fix at all
 *  (318 m/s). The read survives because the press is what a body death's
 *  gesture actually IS, and `wound === 0` still skips it. */
const HEADSHOT_DRAIN = 0.5
/**
 * THE FLOOR THE DEATH DRAIN NEVER GOES BELOW — one per half of the body
 * ([ADR 0118](../../../docs/decisions/0118-a-corpse-may-not-be-teleported-into-a-free-root.md)).
 *
 * ADR 0033 fixed the headshot's tone at the drain's START and left its END
 * alone: `1 − phaseTicks/DEATH_DRAIN` reaches a LITERAL zero at tick 55, and
 * on that tick EVERY death — headshot or body — hands all twelve joints to
 * `world.ts`'s `relax` path (stiffness 1e-9, damping 0) at once. That is
 * ADR 0033's free chain arriving a second late instead of on the death tick.
 * Reproduced headless on the shipped pawn, eight seeds of eight: a headshot
 * corpse idling at 1.3 m/s threw an arm at **54.2 m/s on tick 67**, and left
 * running reached 202.6 m/s with a part **5.83 m off the ground**. A chest
 * death escapes only by accident — its wound press runs to CLUTCH_HOLD 100,
 * so three joints are still actuated when the drain zeroes, and the body has
 * settled by the time they let go.
 *
 * **The arms take a tenth and the core a third, and the split is measured.**
 * A single floor cannot do both jobs: the ARMS are chasing SPRAWL, which is
 * a pose to be REACHED on the way down (`armFwd(0.55, …)`), so a muscle
 * still holding it on the ground points a supine arm at the sky — the exact
 * complaint the sprawl work fixed, and a flat 0.2 floor put it back
 * (`corpse-pose.test.ts` measures 0.54 sky against its 0.4 bound). The
 * core's own targets are small angles that cost nothing to keep holding.
 *
 * Worst part speed over five seconds and `corpse-pose`'s sky number:
 *
 * | core · arms | worst | sky |
 * |---|---|---|
 * | 0 · 0 (the bug) | 202.6 m/s | 0.21 |
 * | 0.1 · 0.1 | 13.2 | 0.21 |
 * | 0.2 · 0.2 | 4.6 | **0.54** |
 * | 0.2 · 0.1 | 9.5 | 0.19 |
 * | **0.3 · 0.1** | **4.6** | **0.21** |
 * | 0.3 · 0.12 | 4.6 | **0.56** |
 * | 0.4 · 0.1 | **50.7** | **0.51** |
 *
 * The last two rows are the warning label: this is NOT a monotone dial, for
 * the same reason ADR 0033's table was not. An intermediate hold is the
 * worst of both — too weak to reach the pose, too strong to let gravity
 * flatten it. Move either number and re-measure BOTH columns;
 * `site/test/corpse-launch.test.ts` and `corpse-pose.test.ts` are the pair.
 */
const DEAD_FLOOR_CORE = 0.3
const DEAD_FLOOR_ARMS = 0.1
/** The UPRIGHT skip's chest requirement: folded deeper than this forward, the
 *  body is not "already up" whatever its head axis says, and the full route
 *  runs (see the route decision). */
const SKIP_CHEST = 0.25
/** …and the SYMMETRIC bound: chest pitched back past this is a body lying
 *  back against something, not one already up — the sit-up organizes it.
 *  (Found the same way as the forward case: a wall-side backward slump
 *  classified UPRIGHT, skipped the entry, and the seated rise re-ran.) */
const SKIP_CHEST_BACK = 0.55
/** …and past THIS deep a fold, the facing is prone and the press-up is the
 *  organizing entry; between the two, the side sit serves. */
const FOLD_PRONE = 0.5
/** The roll (docs/getup.md §4.3): |chest| that counts as committed
 *  face-down, how upright is upright enough to skip rolling at all, and the
 *  tick budget before we give up and get up from wherever we are. */

/** The authored sequence: its length, the fraction of it spent easing in from
 *  the pose the body was actually in, and how long we will wait past the end
 *  for the body to satisfy the upright test before handing back anyway. */
const GETUP_BLEND_IN = 0.12
const GETUP_HOLD = 60
/** The exit test: up-vector, pelvis height, and how much residual spin still
 *  counts as "not standing yet". */
const STAND_UPRIGHT = 0.9
const STAND_SPIN = 2.2
/** Muscle gain multiplier while getting up. The default gains track a walking
 *  pose; a get-up is the body straining, and the difference shows most at the
 *  elbow, which otherwise sits at its flexion limit through the whole press. */
const GETUP_GAIN = 3
/** Per-body speed jitter on the sequence (±). */
const GETUP_RATE_JITTER = 0.15
/** ENTRY speed-up at canonical size — see the haste line for why the rise
 *  is exempt. */
const GETUP_HASTE = 0.15
/** Move-stick magnitude that reads as "I want up" while lying down. */
const RISE_INTENT = 0.25
/** Ticks spent at key 0 before progress starts — the compose beat. */
const GETUP_COMPOSE = 22
/** Fraction of the interrupt bar the RAW speed must also clear — separates a
 *  shove (real velocity) from a blockage (deviation at zero velocity). */
const SHOVE_SPEED_FLOOR = 0.55
/** A jolt this big (m/s of pelvis speed) during a get-up puts the body back
 *  down. Getting shot halfway to your feet has to interrupt, or the sequence
 *  plays through the hit and the body walks off unbothered. */
const GETUP_INTERRUPT = 3.2
/** Writhe: the settled body's low oscillation — amplitude (rad) and rate. */
const WRITHE_AMP = 0.14
const WRITHE_RATE = 0.11

// Behavior phases. Numbers (not strings) — this rides script state into
// saves/welcomes, and the wire likes small ints.
export const Phase = {
  AIRBORNE: 0,
  TUMBLE: 1,
  SETTLED: 2,
  ENTRY: 3, // get-up: the transition into a canonical intermediate
  RISE: 4, // get-up: the rise from it (getup.ts — three entries, two exits)
  DEAD: 5,
} as const

export interface BehaviorState {
  phase: number
  phaseTicks: number
  /** rng-seeded once: per-body oscillator offset + settle-beat jitter. */
  writhePhase: number
  settleBeat: number
  /** SETTLED with the beat served and a POSSESSOR who has not asked to rise —
   *  lying down by choice. The failsafe must not "rescue" a deliberate rest
   *  (ragdollTick reads this), and the writhe keeps playing. */
  resting: boolean
  seeded: boolean
  /** Consecutive near-still ticks while the floor probe still says AIRBORNE —
   *  the draped-over-a-crate escape (see AIR_STILL_TICKS). */
  still: number
  /** The clip playing right now, and the exit it will hand off to — both as
   *  ids into getup.ts's CLIPS, because this rides script state onto the
   *  wire and a reference will not serialise. Latched together at the end of
   *  the settle beat, so a body wobbling across the classifier's boundary
   *  cannot change its mind halfway through standing up. */
  clip: number
  exit: number
  /** Progress 0..1 through the get-up sequence, and the pose it started
   *  from — the sequence is interpolated INTO from wherever the body
   *  actually is, which is what stops each stage snapping. */
  gp: number
  from: Pose | null
  /** The floor point the body is standing up ONTO, latched when the sequence
   *  starts. Every pin is placed relative to it. */
  anchor: V3 | null
  /** The pin's last two commanded pelvis targets — their difference is the
   *  COMMANDED velocity, which the mid-rise interrupt subtracts so it
   *  measures deviation from the path rather than raw speed. Raw speed could
   *  not tell a rise from a shove at 1.8× (margin 1.02×, ragdoll.md §11) and
   *  forbade making any rise snappier. */
  tgt: V3 | null
  tgtPrev: V3 | null
  /** The mid-rise interrupt saw one over-bar tick; a second in a row confirms
   *  (see the ENTRY/RISE guard — wall pops are single-tick). */
  hot: boolean
  /** Forward/backward CLEARANCE (m) along the get-up frame, probed once at
   *  the anchor latch. Every reach the clips make along the frame is clamped
   *  into [−clearB, clearF] — getting up beside a wall, a person plants the
   *  hands nearer and takes the shorter step; they do not punch the wall
   *  (measured: unclamped, the wall-adjacent rise ran 2.2× the open-field
   *  peak with 3 rocking reversals — the pins fighting the contacts). */
  clearF: number
  clearB: number
  /** Whether the clip plays mirrored. For a SIDE landing this is not a
   *  choice — it names which side the body is lying on. For the others it is
   *  variation, coin-flipped per body from the rng seed (which knee comes
   *  under first: the push-off-side axis shipped games vary on), alongside a
   *  ±15 % rate jitter, so two bodies getting up beside each other are
   *  visibly not the same body. */
  mirror: boolean
  rate: number
}

export const behaviorState = (): BehaviorState => ({
  phase: Phase.AIRBORNE,
  phaseTicks: 0,
  writhePhase: 0,
  settleBeat: SETTLE_BEAT,
  resting: false,
  seeded: false,
  still: 0,
  clip: 0,
  exit: 0,
  gp: 0,
  from: null,
  anchor: null,
  tgt: null,
  tgtPrev: null,
  hot: false,
  clearF: 99,
  clearB: 99,
  mirror: false,
  rate: 1,
})

/** Whole-body muscle write for one tick, in the crash vocabulary (one core /
 *  arms / legs tone). Targets are relative rotations from the standing rest
 *  pose (arms hanging, legs straight — the def's joint frames). */
// `size` is the doll's muscle-gain scale for THIS body (ADR 0007): gains are
// acceleration-based and the acceleration needed to hold a limb against
// gravity falls as 1/height, so a big body's crash muscles must soften or it
// tumbles like a puppet on strings. Threaded from `t.DOLL_MUSCLE_SCALE`, which
// already carries the correction — exactly 1 for the canonical body.
const applyPose = (ctx: Ctx, p: Pose, core: number, arms: number, legs: number, size = 1): void =>
  applyMuscles(ctx, p, tones3(core, arms, legs), { gainScale: size })

// Pose tables below use muscle.ts's rotation vocabulary: about +x swings a
// hanging limb FORWARD (-z), about z it splays sideways.

// Every shoulder target below stays inside |rv| ≲ 1.5 rad, the range where
// Rapier's three per-axis motors still compose faithfully (see qToRotVec).
// That is affordable now only because the arm has an ELBOW: the fold that
// used to be faked by over-pitching the shoulder — and settled 46° off the
// commanded pose for its trouble — is made at the joint that actually folds.

/**
 * The SPRAWL a body dies and settles into — REST's replacement while lying.
 *
 * REST means "arms hanging", and on a LYING body that literal target points
 * the arms at the sky: the fall's still-working muscles put them there and
 * the settled regime freezes them (the watch report: "arms sticking straight
 * up"). This is the cinematic alternative: arms LOW and asymmetrically wide
 * (supine they lie out on the ground, prone they frame the head), one knee
 * bent, the head fallen to one side, a touch of spine twist — the sprawl
 * every film corpse and every shipped ragdoll settles toward. Mirrored by
 * the body's own coin so a row of the fallen does not match.
 */
const SPRAWL: Pose = {
  shoulderL: armFwd(0.55, -1.15),
  shoulderR: armFwd(0.3, 0.5),
  elbowL: 0.35,
  elbowR: 0.9,
  hipL: qAxisAngle([1, 0, 0], 0.2),
  hipR: qAxisAngle([1, 0, 0], 0.45),
  spine: spineRot(0.06, 0.16),
  neck: spineRot(0.04, 0.5),
  kneeL: -0.25,
  kneeR: -1.05,
  ankleL: -0.35,
  ankleR: -0.2,
}

/** Free-fall composure: arms out and slightly forward (the instinctive
 *  mid-air spread), knees soft, toes pointed. Held at LOW tone — this bounds
 *  the flail, it does not choreograph the tumble. */
const AIR_SPREAD: Pose = {
  shoulderL: armFwd(0.85, -0.75),
  shoulderR: armFwd(0.85, 0.75),
  elbowL: 0.45,
  elbowR: 0.45,
  hipL: qAxisAngle([1, 0, 0], 0.5),
  hipR: qAxisAngle([1, 0, 0], 0.5),
  spine: spineRot(0.15),
  neck: spineRot(-0.15),
  kneeL: -0.7,
  kneeR: -0.7,
  ankleL: -0.35,
  ankleR: -0.35,
}

/** Arms thrown toward the impact: forward-down, slightly splayed, elbows soft
 *  so they can absorb — the catch-fall silhouette. Head tucks away from the
 *  hit, knees come up, toes point. */
const BRACE: Pose = {
  shoulderL: armFwd(1.15, -0.35),
  shoulderR: armFwd(1.15, 0.35),
  elbowL: 0.55,
  elbowR: 0.55,
  hipL: qAxisAngle([1, 0, 0], 0.85),
  hipR: qAxisAngle([1, 0, 0], 0.85),
  spine: spineRot(0.35),
  neck: spineRot(-0.55), // chin down, away from the hit
  kneeL: -1.1,
  kneeR: -1.1,
  ankleL: -0.4,
  ankleR: -0.4,
}

/** Hands to the head, elbows tucked in, body curled: the tumble's protect
 *  posture — and now a real one. The shoulder lifts to 1.3 and the ELBOW
 *  closes to 2.3, which puts the hands at the head; the old single-segment
 *  arm had to ask the shoulder for 2.35 rad and never got there. */
const PROTECT: Pose = {
  shoulderL: armFwd(1.3, -0.45),
  shoulderR: armFwd(1.3, 0.45),
  elbowL: 2.3,
  elbowR: 2.3,
  hipL: qAxisAngle([1, 0, 0], 1.2),
  hipR: qAxisAngle([1, 0, 0], 1.2),
  // Curling now also twists a little — a curled body is never square.
  spine: spineRot(0.5, 0.18),
  neck: spineRot(-0.6, -0.15),
  kneeL: -1.7,
  kneeR: -1.7,
  ankleL: -0.5,
  ankleR: -0.5,
}





/** Clear everything latched for one clip. Called between the entry and the
 *  rise, and on an interrupt. */
function resetClip(st: BehaviorState): void {
  st.from = null
  st.anchor = null
  st.gp = 0
}

/**
 * Advance and apply one clip for one tick. Returns the floor height under the
 * anchor, which the caller needs for its stood test.
 *
 * Two things are latched on the first tick and never recomputed: the pose the
 * body was ACTUALLY in (so the clip is interpolated into rather than snapped
 * to) and the anchor every pin hangs off.
 */
function playClip(ctx: Ctx, st: BehaviorState, clip: GetupClip, size: number, len: number): number {
  if (st.from === null) st.from = readPose(ctx)
  // Compose before moving. The first beat holds at key 0 and simply drives
  // the body into it, because a body arrives in whatever tangle it fell in.
  // Only the entry needs this; the rise starts from a pose it was just put
  // in. Measured at the time: without it, landings finished 8° further from
  // vertical.
  const compose = st.phase === Phase.ENTRY ? GETUP_COMPOSE : 0
  // The clip's DURATION scales as √len (ADR 0007). This is the one duration in
  // the pawn that scales, and it has to: the rise is a path in metres, the pin
  // that carries the body along it is capped at an acceleration sized against
  // gravity, and gravity does not scale — so a body of 1.8× has 1.8× the
  // distance to cover at the same acceleration. Under a fixed tick count it
  // simply cannot arrive: measured, a 1.8×/1.6× body never stood up at all and
  // recovered only through the 600-tick failsafe.
  //
  // √ is the law rather than a fudge — under constant acceleration d = ½at²,
  // so t ∝ √d. It is free HERE, unlike the vault, because no render constant
  // is pinned to the get-up's length (the rig reads the get-up's POSE, never
  // its clock).
  // The ENTRY runs hastened (the watch report: standing up wants pace) — it
  // is the organizing half, and pace there reads as intent. The RISE keeps
  // its tuned dynamics: hastening it was measured to DRAG the planted feet
  // (skate 0.2 → 0.9 at 1.35×), and skating is the thing the eye catches
  // first (§7). 1/len keeps the haste off big bodies, whose peak rise speed
  // already crowds their own interrupt bar.
  const haste = st.phase === Phase.ENTRY ? 1 + GETUP_HASTE / len : 1
  if (st.phaseTicks > compose) st.gp = Math.min(1, st.gp + (st.rate * haste) / (clip.ticks * Math.sqrt(len)))
  const s0 = sampleGetup(clip, st.gp, st.mirror, len)
  // Blend in over the first beat so nothing steps.
  const blend = Math.min(1, st.gp / GETUP_BLEND_IN)
  const pose = blend >= 1 ? s0.pose : poseLerp(st.from, s0.pose, smoothstep(blend))
  // A body getting up is TRYING, and the standing doll's default gains are
  // tuned for tracking a walk, not for hauling a body off the floor.
  applyMuscles(ctx, pose, s0.tones, { gainScale: GETUP_GAIN * size })

  // The ANCHOR. Which point it is, is the clip's call and a real difference
  // in the motion: `feet` for the routes where the feet stay put and the hips
  // travel over them, `pelvis` for the routes where the body folds around its
  // own hips and draws the feet in. See applyPins.
  let ax: number
  let az: number
  let ay: number
  if (clip.anchor === 'feet') {
    const fl = ctx.part('footL').position()
    const fr = ctx.part('footR').position()
    ax = (fl[0] + fr[0]) * 0.5
    az = (fl[2] + fr[2]) * 0.5
    ay = (fl[1] + fr[1]) * 0.5
  } else {
    const pp = ctx.part('pelvis').position()
    ax = pp[0]
    az = pp[2]
    ay = pp[1]
  }
  const probe = ctx.raycast([ax, ay + 0.3, az], [0, -1, 0], STAND_PROBE + 0.3, { excludeSensors: true })
  const floorY = probe !== null ? ay + 0.3 - probe.distance : ay - 0.05
  if (st.anchor === null) {
    st.anchor = [ax, floorY, az]
    // Room to work with, both ways along the frame (walls only — |ny| high
    // means floor/ceiling and the rise does not travel there). Probed at
    // knee-to-chest height where the reaching hands and stepping feet live.
    const { fwd } = groundFrame(ctx)
    const probeAt: V3 = [ax, floorY + 0.45 * len, az]
    const pf = ctx.raycast(probeAt, fwd, GETUP_ROOM * len, { excludeSensors: true })
    const pb = ctx.raycast(probeAt, [-fwd[0], -fwd[1], -fwd[2]], GETUP_ROOM * len, { excludeSensors: true })
    st.clearF = pf !== null && Math.abs(pf.normal[1]) < 0.5 ? Math.max(0, pf.distance - GETUP_WALL_PAD * len) : 99
    st.clearB = pb !== null && Math.abs(pb.normal[1]) < 0.5 ? Math.max(0, pb.distance - GETUP_WALL_PAD * len) : 99
  }
  const mass = centreOfMass(ctx).m
  const tgt = applyPins(ctx, s0, st.anchor, floorY, mass, len, st.clearF, st.clearB)
  st.tgtPrev = st.tgt
  st.tgt = tgt
  // Moment of inertia goes as mass × length² and the assist commands a torque,
  // so it scales by mass × len² against the canonical trunk. The mass is
  // MEASURED off this body's own parts, so it needs no morph to be threaded.
  uprightAssist(ctx, s0.upright, (mass / BASE_MASS) * len * len)
  return floorY
}

/**
 * Drive the crash double for one tick. Returns true when a completed get-up
 * says the body is ready to hand back to the pawn (the caller unseats).
 * `deadTicks` > 0 marks a death swap; `wound` is the killing zone
 * (0 head / 1 chest / 2 legs, -1 none — damage.ts's vocabulary).
 */
/**
 * One tick of the crash behaviour stack.
 *
 * `size` is the muscle-GAIN scale for this body and `len` its LENGTH scale
 * (ADR 0007) — they are not each other's inverse, because `size` also carries
 * the world's own register dial. Both default to the canonical body.
 */
/**
 * The near hand presses a wound: head → high reach, chest → mid, legs → low.
 * One arm only. Reach is split shoulder/elbow — the only way a hand actually
 * arrives (a single-segment reach asked the shoulder for 2.5 rad and stopped
 * short). `side` mirrors with the zone so a left-leg wound is not clutched
 * right-handed (it read as a shrug). ONE definition, two callers: the death
 * clutch and the shot-while-down press — the same gesture, alive or dying,
 * and these numbers are the LYING-DOWN tuning (the standing clutch in doll.ts
 * needed its own — measured, gravity changes the reach).
 */
function pressWound(ctx: Ctx, zone: number, hold: number): void {
  const hi = zone === 0 ? 1.25 : zone === 1 ? 1.0 : 0.55
  const fold = zone === 0 ? 2.2 : zone === 1 ? 1.5 : 0.5
  const side = zone === 2 ? 'L' : 'R'
  const splay = side === 'L' ? -0.4 : 0.4
  track(ctx, `shoulder${side}`, armFwd(hi, splay), SHOULDER_K, 0.8 * hold)
  bend(ctx, `elbow${side}`, fold, ELBOW_K, 0.8 * hold)
  // The head turns toward the wound as well as dipping — the spherical
  // neck can do that.
  track(ctx, 'neck', spineRot(zone === 0 ? -0.5 : 0.2, -0.35 * (side === 'L' ? -1 : 1)), NECK_K, 0.6 * hold)
}

export function ragdollBehavior(
  ctx: Ctx, st: BehaviorState, deadTicks: number, wound: number, size = 1, len = 1,
  /** A wound taken WHILE down (shot on the ground): zone + a 1→0 hold
   *  fraction. −1/0 = none. The settled body presses it — the same reach the
   *  death clutch runs, alive. */
  hurt: { zone: number; hold: number } = { zone: -1, hold: 0 },
): boolean {
  if (!st.seeded) {
    st.seeded = true
    st.writhePhase = ctx.rng() * 6.28318
    st.settleBeat = SETTLE_BEAT + Math.floor(ctx.rng() * SETTLE_BEAT_JITTER)
    st.rate = 1 + (ctx.rng() - 0.5) * 2 * GETUP_RATE_JITTER
  }
  st.phaseTicks++
  const pelvis = ctx.part('pelvis')
  const vel = pelvis.velocity()
  const speed2 = vel[0] * vel[0] + vel[1] * vel[1] + vel[2] * vel[2]
  const pos = pelvis.position()
  // Grounded probe: is there floor within a body-length under the pelvis?
  const ground = ctx.raycast(pos, [0, -1, 0], 0.55, { excludeSensors: true })
  const airborne = ground === null

  const enter = (p: number): void => {
    if (st.phase !== p) {
      st.phase = p
      st.phaseTicks = 0
      st.hot = false // a filtered spike must not arm the NEXT phase's interrupt
    }
  }

  // --- DEATH owns everything once marked: muscles drain, the wound arm
  // presses, and the existing deadTicks timer (in ragdoll.ts) does the rest.
  if (deadTicks > 0) {
    enter(Phase.DEAD)
    // The ramp is ADR 0033's, unchanged — what is new is that it lands on a
    // floor instead of on zero, and that the arms' floor is lower than the
    // rest of the body's. Both constants carry the measurement.
    const ramp =
      clamp(1 - st.phaseTicks / DEATH_DRAIN, 0, 1) * (wound === 0 ? HEADSHOT_DRAIN : 1)
    const drain = Math.max(ramp, DEAD_FLOOR_CORE)
    const drainArms = Math.max(ramp, DEAD_FLOOR_ARMS)
    const sprawl = dSin(st.writhePhase) < 0 ? mirrorPose(SPRAWL) : SPRAWL
    applyMuscles(ctx, sprawl, tones3(drain * 0.4, drainArms * 0.35, drain * 0.3), { gainScale: size })
    // A HEADSHOT is let go, not acted: no press, and half the drain (the
    // GTA read, and the anatomical one — HEADSHOT_DRAIN says why it is half
    // rather than none). Body wounds keep the whole mortal beat: the full
    // drain above plus the press below.
    if (wound !== 0 && wound >= 0 && st.phaseTicks < CLUTCH_HOLD) {
      pressWound(ctx, wound, clamp(1 - st.phaseTicks / CLUTCH_HOLD, 0, 1))
    }
    return false
  }

  switch (st.phase) {
    case Phase.AIRBORNE: {
      // Catch-fall: look where we're going; if a surface is coming and we're
      // moving fast enough to care, brace into it. Otherwise stay loose.
      const speedOk = speed2 > BRACE_MIN_SPEED * BRACE_MIN_SPEED
      const impact = speedOk ? ctx.raycast(pos, vNorm(vel), BRACE_LOOKAHEAD, { excludeSensors: true }) : null
      if (impact !== null) {
        applyPose(ctx, BRACE, 0.75, 0.9, 0.6, size)
      } else {
        // Loose FIRST, composed AFTER. The first beat of flight stays limp —
        // that violence is the crash read, and holding the arms out there
        // raises the body's moment of inertia enough to kill the vehicle
        // band's over-the-bonnet pivot (measured: torso upMin −0.31 → +0.02
        // with an always-on spread). Past the beat, the limbs ease toward a
        // low-tone spread: at 0.05 they were effectively limp and read as
        // random flailing over any real airtime (the watch report's words);
        // 0.22 bounds the flail without choreographing the tumble. Bounces
        // re-enter AIRBORNE and reset the clock, so they stay violent.
        const w = clamp((st.phaseTicks - AIR_LOOSE_TICKS) / AIR_COMPOSE_IN, 0, 1)
        applyPose(ctx, AIR_SPREAD, 0.15 + 0.03 * w, 0.05 + 0.17 * w, 0.05 + 0.07 * w, size)
      }
      if (!airborne) {
        enter(speed2 > SETTLE_SPEED * SETTLE_SPEED ? Phase.TUMBLE : Phase.SETTLED)
      } else if (speed2 < SETTLE_SPEED * SETTLE_SPEED) {
        // "Airborne" is a floor probe half a body length under the pelvis, so
        // a body draped over a crate, a railing or a vehicle roof is airborne
        // FOREVER — it never hands to SETTLED and only RAG_FAILSAFE rescues
        // it, ten seconds later, as a lie-down that still ends in mode 0 and
        // therefore looked fine to every test. If we have stopped moving we
        // have landed on something, whatever is or isn't under the pelvis.
        if (++st.still > AIR_STILL_TICKS) enter(Phase.SETTLED)
      } else st.still = 0
      break
    }
    case Phase.TUMBLE: {
      // On the ground, still moving: curl up and guard the head. Tone stays
      // low — the tumble should look TAKEN, not performed.
      applyPose(ctx, PROTECT, 0.45, 0.55, 0.35, size)
      if (airborne) enter(Phase.AIRBORNE)
      else if (speed2 < SETTLE_SPEED * SETTLE_SPEED) enter(Phase.SETTLED)
      break
    }
    case Phase.SETTLED: {
      // Nearly still: low writhe — the difference between a body and a
      // mannequin. dSin oscillators, phase-offset per body via ctx.rng.
      const w = st.phaseTicks * WRITHE_RATE + st.writhePhase
      const writhe: Pose = {
        // The SPRAWL base, not REST: a lying body given "arms hanging" holds
        // them at the sky (see SPRAWL). The oscillators ride on top.
        ...(dSin(st.writhePhase) < 0 ? mirrorPose(SPRAWL) : SPRAWL),
        // The twist and head-turn are what a settled body actually does; a
        // pitch-only spine could only ever nod, which read as breathing
        // rather than as someone lying there.
        spine: spineRot(WRITHE_AMP * dSin(w), 0.7 * WRITHE_AMP * dSin(w * 0.6 + 0.4)),
        neck: spineRot(0.6 * WRITHE_AMP * dSin(w * 1.7 + 1.1), WRITHE_AMP * dSin(w * 0.9 + 2.2)),
        elbowL: 0.35 + 0.2 * dSin(w * 1.3),
        elbowR: 0.3 + 0.2 * dSin(w * 1.1 + 1.7),
        kneeL: -0.5 + 0.3 * dSin(w * 0.8),
        kneeR: -0.4 + 0.3 * dSin(w * 0.8 + 2.4),
        ankleL: -0.25 + 0.15 * dSin(w * 1.2),
        ankleR: -0.2 + 0.15 * dSin(w * 1.2 + 1.9),
      }
      // The arms get ONE firm beat as the body arrives — while it still has
      // motion and the motors still bite (§11: they are near-inert once truly
      // at rest). A limb that landed pointing at the sky is parked there
      // forever otherwise (measured: armR sky 0.54 through a whole settle);
      // driven down NOW it lies where the sprawl says before the freeze.
      const arrive = st.phaseTicks < SETTLE_ARM_BEAT ? 0.5 : 0.08
      applyPose(ctx, writhe, 0.22, arrive, 0.14, size)
      // Shot while down: press the NEW wound over the writhe — the death
      // clutch's gesture, alive. The state plumbing (latch, zone, hold) is
      // tested; the PRESS ITSELF is currently near-invisible, and measured
      // to be so — see ragdoll.md §11: NO behavior motor moves a settled
      // body more than ~9 mm at any gain tried (knees at 4× included),
      // while the same motors fold a standing knee 1.37 rad. That is a
      // pre-existing property of the settled regime (the death clutch and
      // the writhe share it), left as its own investigation.
      if (hurt.zone >= 0 && hurt.hold > 0) pressWound(ctx, hurt.zone, hurt.hold)
      // A POSSESSED body stays down until its player ASKS to rise — any move
      // input or button past the settle beat. Getting up is a decision, not a
      // timer: the beat guarantees the knockdown lands as a real consequence,
      // and everything after it is the player's (the writhe and the
      // shot-while-down press keep the wait alive). NPCs rise on the beat as
      // before — a parked pawn has no one to wait for.
      const inp = ctx.possessor() !== null ? ctx.input() : null
      const wantsUp =
        inp === null ||
        inp.move[0] * inp.move[0] + inp.move[2] * inp.move[2] > RISE_INTENT * RISE_INTENT ||
        inp.buttons !== 0
      // The beat is NOT shortened for an eager player — tried twice
      // (fixed-18-tick and stillness-gated) and both rose from a
      // half-organized tangle beside a wall at a 6.6 m/s pelvis spike, twice
      // the interrupt bar. The beat's length is what buys the clean rise;
      // ~0.6–1.1 s from stick-press to first motion is ordinary downed
      // latency, and the writhe fills it.
      st.resting = st.phaseTicks > st.settleBeat && !wantsUp
      if (speed2 > 4 * SETTLE_SPEED * SETTLE_SPEED) enter(Phase.TUMBLE) // re-hit
      else if (st.phaseTicks > st.settleBeat && wantsUp) {
        // CLASSIFY, once, at the end of the settle beat — and the answer
        // picks a whole ROUTE, not a fixup. A body on its back sits up; a
        // body face-down presses up onto its knees; a body on its side posts
        // on the underneath elbow. Three different motions, sharing the two
        // rises they lead into (getup.ts).
        //
        // The previous version rolled everything face-down first so one
        // authored sequence could serve every landing. That is the wrong
        // trade twice over: nobody rolls over to stand up, and a fully
        // supine body has no lever arm to roll with, so the roll would fail
        // and the push-up would play with the body still on its back —
        // legs in the air, which is exactly what it looked like.
        const lie = classify(ctx)
        let route = routeFor(lie)
        // The UPRIGHT skip ("already basically up — slumped on a step") is a
        // POSTURE claim, and the head axis alone cannot make it: a body
        // slumped into a deep forward crouch reads head 0.77 — upright by
        // the classifier — while its chest points at the floor (measured
        // −0.63). The seated rise from that pose is a pin fight against a
        // body shaped nothing like the clip's first key: a sustained 4+ m/s
        // spike, the mid-rise interrupt, a collapse, and the whole get-up
        // re-run. So the skip also requires the CHEST to be roughly out —
        // a fold that deep takes the full organizing route for its facing.
        if (route.entry === null && (lie.chest < -SKIP_CHEST || lie.chest > SKIP_CHEST_BACK)) {
          route =
            lie.chest > SKIP_CHEST_BACK
              ? { entry: SUPINE_TO_SEATED, exit: SEATED_TO_STAND, mirror: false }
              : lie.chest < -FOLD_PRONE
                ? { entry: PRONE_TO_KNEES, exit: KNEES_TO_STAND, mirror: false }
                : { entry: SIDE_TO_SEATED, exit: SEATED_TO_STAND, mirror: lie.right < 0 }
        }
        st.mirror = route.entry === SIDE_TO_SEATED ? route.mirror : dSin(st.writhePhase) < 0
        st.exit = clipId(route.exit)
        if (route.entry) {
          st.clip = clipId(route.entry)
          enter(Phase.ENTRY)
        } else {
          // Already at the seated intermediate (slumped on a step, propped
          // against a wall). Skipping straight to the rise is the whole
          // reason for having an intermediate.
          st.clip = st.exit
          enter(Phase.RISE)
        }
      }
      break
    }
    case Phase.ENTRY:
    case Phase.RISE: {
      const clip = CLIPS[st.clip]
      // Knocked down again mid-rise: drop everything and tumble. The pins and
      // the assist would otherwise carry the body serenely up through a hit.
      //
      // The TORSO as well as the pelvis. It used to be the pelvis alone,
      // which was fine while the torso pin only controlled height — once it
      // gained its horizontal axes it became stiff enough to swallow a
      // 260 N·s shove to the chest whole, and the body stood up through the
      // hit without the pelvis ever crossing the threshold.
      const tv = ctx.part('torso').velocity()
      // The threshold is a SPEED and scales with the body (ADR 0007). Left
      // fixed, a big body's rise trips its own knocked-down-again guard and
      // restarts: measured, a 1.8×/1.6× body reached an up-vector of 0.78,
      // self-interrupted, and never stood at all — the most misleading kind
      // of bug, because the sequence was working and the check on it was not.
      //
      // `len` rather than the √len the rise's own timing would suggest,
      // because this is a GUARD and what it needs is margin over the body's
      // real rise speed — which measurement says grows FASTER than either
      // law. Peak pelvis/torso speed through a completed rise: 0.87 m/s at
      // len 0.65, 1.57 at 1.0, 5.67 at 1.8. Against `GETUP_INTERRUPT × len`
      // (2.08 / 3.20 / 5.76) that is 2.4× and 2.0× of margin at the small and
      // canonical sizes and only 1.02× at 1.8.
      //
      // That thin top end is a REAL limitation, recorded rather than papered
      // over: a big body's rise is genuinely more violent than a proportional
      // one (its peak-to-average speed ratio is roughly twice the canonical
      // body's), and at 1.8× its own rise speed overlaps the scaled jolt
      // thresholds that are supposed to interrupt it — so up there the guard
      // cannot really tell a rise from a shove. Fixing that means making the
      // rise itself smoother, which is feel work on real hardware; widening
      // the threshold further would only hide it.
      const interrupt = GETUP_INTERRUPT * len
      // Deviation from the COMMANDED path, not raw speed: the pin's own
      // targets say how fast the rise MEANT to move, and subtracting that is
      // what lets the guard tell a shove (deviation) from the rise itself.
      // Raw speed could not — a 1.8× body's honest rise sat 1.02× under its
      // own bar and any snap at all tripped it.
      const v = ctx.part('pelvis').velocity()
      let cvx = 0
      let cvy = 0
      let cvz = 0
      if (st.tgt !== null && st.tgtPrev !== null) {
        cvx = (st.tgt[0] - st.tgtPrev[0]) / DT
        cvy = (st.tgt[1] - st.tgtPrev[1]) / DT
        cvz = (st.tgt[2] - st.tgtPrev[2]) / DT
      }
      const dvx = v[0] - cvx
      const dvy = v[1] - cvy
      const dvz = v[2] - cvz
      const dev2 = dvx * dvx + dvy * dvy + dvz * dvz
      // The torso rides the same commanded path (plus chest offsets whose
      // per-tick delta is small) — subtract the same command, so a snappy
      // drive does not read as a chest shove.
      const tdx = tv[0] - cvx
      const tdy = tv[1] - cvy
      const tdz = tv[2] - cvz
      const tspeed2 = tdx * tdx + tdy * tdy + tdz * tdz
      // TWO consecutive ticks over the bar, not one. A real shove sustains its
      // speed; a one-tick pop is the solver resolving a contact — measured
      // beside a wall, the rise pressed the doll against the face, took a
      // single 3.9 m/s spike at RISE+5, tripped this guard, collapsed and
      // re-ran the whole get-up. The confirmation costs a genuine knockdown
      // one tick (imperceptible) and filters every wall pop seen.
      // …AND real speed. Deviation alone also fires for a BLOCKED body — a
      // pelvis draped over a railing deviates from the whole path with zero
      // velocity of its own, and interrupting that meant retry-forever until
      // the failsafe (measured on the draped case). A shove carries actual
      // velocity; a blockage does not. Both terms, both limbs.
      const speedFloor = interrupt * SHOVE_SPEED_FLOOR
      const rawv2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2]
      const rawt2 = tv[0] * tv[0] + tv[1] * tv[1] + tv[2] * tv[2]
      if (
        (dev2 > interrupt * interrupt && rawv2 > speedFloor * speedFloor) ||
        (tspeed2 > interrupt * interrupt && rawt2 > speedFloor * speedFloor)
      ) {
        if (st.hot) {
          resetClip(st)
          enter(Phase.TUMBLE)
          break
        }
        st.hot = true
      } else st.hot = false
      const floorY = playClip(ctx, st, clip, size, len)

      if (st.gp >= 1) {
        if (st.phase === Phase.ENTRY) {
          // Hand off to the rise. Everything latched for the entry is
          // cleared: the rise reads its own start pose (which is the entry's
          // terminal, so the blend is a no-op and nothing steps) and latches
          // its own anchor, because the body is somewhere else now — a
          // sit-up ends with the feet a half-metre from where it began.
          resetClip(st)
          st.clip = st.exit
          enter(Phase.RISE)
          break
        }
        // Exit on STATE, not on the clock: upright, at height, and not still
        // rotating. The old version exited on pelvis height alone, which is
        // how a body that briefly reached an up-vector of 0.93 and then
        // toppled to −0.06 still handed back as a successful get-up.
        const lie = classify(ctx)
        const av = pelvis.angvel()
        const spin2 = av[0] * av[0] + av[1] * av[1] + av[2] * av[2]
        const up = pos[1] - floorY > STAND_DONE
        if ((lie.head > STAND_UPRIGHT && up && spin2 < STAND_SPIN * STAND_SPIN)
          || st.phaseTicks > clip.ticks + GETUP_HOLD) {
          return true
        }
      }
      break
    }
  }
  return false
}

