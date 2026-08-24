import type { Euler3, GaitClipCtx, GaitClipSource } from '@schizo/client/def'
import { CLIPS, type Clip } from './clip'
import { GOLDEN_FRAC } from './zombie-brain'
import { emptyPose, retargetToDoll } from './clip-retarget'

/**
 * THE ZOMBIE'S AUTHORED WALK — a baked clip driving the drawn gait
 * (docs/animation-scale.md §3, the "drawn" tier).
 *
 * RENDER domain (`.view.ts`), so the trig below is legal — the determinism
 * guard scans sim files, and nothing here reaches a motor.
 *
 * ── WHY THE DRAWN LANE AND NOT THE MUSCLES ────────────────────────────────
 *
 * A zombie has two bodies. The DRAWN one (this) is the prim rig every zombie
 * has, LOD-strided, wearing a VRM. The ACTED one is the doll — 13 physics
 * parts, bounded to ~10 awake bodies, hibernating past 20 m (ADR 0009).
 *
 * A walk belongs here because this is where a walk is SEEN, and because
 * locomotion is the capsule's: the body's position comes from its velocity,
 * not from its legs. A clip driving leg motors would be arguing with
 * `LUNGE_SPEED` about where the body is. The swipe went to the muscles for the
 * opposite reason — a strike is a physical event that wants interrupting.
 *
 * ── WHY THE DOLL RETARGET IS REUSED VERBATIM ──────────────────────────────
 *
 * Because the two skeletons rest the same way. The prim rig hangs `armL` down
 * from the chest and `thighL` down from the pelvis (`pawnView().rig.bones`);
 * the doll rests identically (`dollParts`). Both express a joint as the child's
 * rotation relative to its parent in the body frame. So the rotations
 * `retargetToDoll` already produces ARE the rotations the rig wants — this file
 * is a name map and a quaternion→euler conversion, not a second retarget.
 *
 * One caveat, and it was NOT inert: the doll retarget clamps its hinges to the
 * doll's anatomical cones, and the drawn rig has none. A walking knee is
 * nowhere near the doll's ±2.2 rad, but the ANKLE is — measured, `zombieWalk`
 * reaches 0.483 against a 0.5 limit, so the drawn toe-off was being flattened
 * by a constraint that belongs to a physics body. The rig path therefore asks
 * for the pose UNCLAMPED (`retargetToDoll(..., false)`), and
 * `site/test/clip-gait.test.ts` pins both halves.
 *
 * ── WHAT MAKES THE FEET STAY ON THE GROUND ────────────────────────────────
 *
 * The clip is sampled on the rig's DISTANCE-driven phase, never on wall time.
 * The rig advances `phase += speed·dt·2π / stride`, so one cycle of the clip
 * always covers exactly `stride` metres of ground. Declaring each clip's own
 * measured stride (`STRIDE_PER_CYCLE`) is what makes that lock exact, and it is
 * why the clip needs no speed of its own: it plays as fast as the body walks.
 */

/** How the rig's foot IK schedules a heel strike: left foot at phase π/2, i.e.
 *  a quarter of the way through the cycle, right foot half a cycle later
 *  (`foot-ik.ts`). A clip whose own footfall lands elsewhere plants the wrong
 *  foot, so each clip declares where its strike actually is. */
const RIG_STRIKE_P = 0.25

interface WalkClip {
  clip: Clip
  /**
   * Metres of ground per full cycle. MEASURED off the baked table by running
   * the source skeleton's FK with the hips held at rest and taking the foot's
   * fore-aft excursion (one step), doubled — a cycle is two steps.
   */
  strideM: number
  /** Where this clip's LEFT heel actually strikes, in normalised clip time,
   *  measured the same way (the frame at which `foot.L` is lowest relative to
   *  the hips). Sampling is shifted by the difference from `RIG_STRIKE_P` so
   *  the IK plants a foot that is genuinely down. */
  strikeP: number
}

/**
 * The walks a zombie can have. TWO, on purpose.
 *
 * A single authored clip is worse than the generator it replaces in the one
 * way a horde cannot afford: every body walks identically, forever. The
 * procedural gait already fights that with `signature` — a per-id phase
 * offset, stride scale and limp — and a clip does not get that for free.
 *
 * So the variation is stacked rather than swapped. Two clips give a coarse,
 * visible split in CHARACTER (a trudge and a heavier, longer-strided lurch);
 * the signature keeps its continuous per-body variation on top. Two clips ×
 * continuous phase/stride/limp reads as a crowd, where either alone reads as
 * copies.
 *
 * `zombieWalkFwdLoop` is deliberately NOT here. Measured, its feet strike
 * 0.12 of a cycle apart instead of half a cycle — it is a drag, not an
 * alternating walk, and the foot IK has no correct footfall to plant on. It
 * remains in the bank for a shuffle that wants it.
 */
const WALKS: readonly WalkClip[] = [
  // L strike p=0.34, R p=0.91 — a clean alternating cycle, ~0.73 m per step.
  { clip: CLIPS.zombieWalk!, strideM: 1.45, strikeP: 0.34 },
  // L strike p=0.29, R p=0.83 — longer, slower, heavier. ~0.99 m per step.
  { clip: CLIPS.zombieWalk2!, strideM: 1.98, strikeP: 0.29 },
]

/**
 * …and the CHASE, which the walks cannot cover.
 *
 * A clip is authored at one speed. `zombieWalk` covers 1.45 m per 1.33 s cycle
 * — ≈1.1 m/s, `SHAMBLE_SPEED` almost exactly — and phase-locking keeps its feet
 * planted at any pace, but a walk driven at a 3.4 m/s lurch plays THREE TIMES
 * OVER and reads as a sped-up walk rather than a run. That is why the clip used
 * to hand back to the generator at chase speed, which meant the authored motion
 * disappeared at precisely the moment a player was looking at it.
 *
 * So the chase gets its own clips. Measured the same way: both alternate
 * cleanly (0.47 and 0.50 of a cycle apart) and both are near-native at a
 * lurch — 2.92 and 2.55 m/s against 3.4, so ~1.2× rather than ~3×.
 *
 * `runAnime` is rejected despite being the fastest: its feet strike 0.33 of a
 * cycle apart, not half, so the foot IK has no honest footfall to plant on —
 * the same disqualification `zombieWalkFwdLoop` earned.
 *
 * Two of them for the same reason there are two walks: 2 × 2 gives a crowd four
 * gaits off the entity id, and neither of a pair is dead weight.
 */
const RUNS: readonly WalkClip[] = [
  // L strike p=0.29, R p=0.76. Fast and light — 2.07 m per cycle at 2.92 m/s.
  { clip: CLIPS.sprintLoop!, strideM: 2.07, strikeP: 0.29 },
  // L strike p=0.18, R p=0.68. Longer, more laboured — 2.34 m at 2.55 m/s.
  { clip: CLIPS.jogFwdLoop!, strideM: 2.34, strikeP: 0.18 },
]

/**
 * THE IDLE — the posture a zombie stands in with nothing to chase.
 *
 * No stride and no footfall: it is sampled on a wall clock (`idleT`), not on
 * the gait phase, because there is no ground going past to lock to.
 *
 * It is a SUPPLEMENT, not a replacement, and the measurement says why: this
 * clip moves the hand 1.5 cm over its 1.33 s loop. The generated idle
 * underneath it already does contrapposto weight shifts, breathing and three
 * kinds of periodic idle break, and none of that should be thrown away for a
 * subtle sway. What the clip adds is the thing the generator cannot: a zombie's
 * POSTURE — hunched, arms hanging wrong — instead of a human's ready stance.
 */
const IDLE = CLIPS.zombieIdleLoop!
/** Seconds of the idle loop per real second. Slower than authored: a zombie at
 *  rest should look barely animate, and the clip's own 1.33 s cadence reads
 *  faster than that on a body doing nothing else. */
const IDLE_RATE = 0.6
/** How much of the idle posture the clip takes. Short of 1 on purpose — the
 *  generated weight shifts and idle breaks have to still read through it. */
const IDLE_AUTHORITY = 0.75
/**
 * …and the idle's SPINE is held back further, because the clip folds too far.
 *
 * MEASURED off the baked table: `zombieIdleLoop` carries −88°..−82° of spine
 * pitch against `zombieWalk`'s −54°..−45°. Taken at face value that stands a
 * zombie almost horizontal — and folded FURTHER at rest than it is mid-stride,
 * which is backwards for a body that should straighten a little when it has
 * nowhere to be.
 *
 * The rule, rather than a number picked off a screenshot: a standing zombie
 * folds somewhat LESS than a walking one. 0.3 per spine bone against the
 * locomotion clips' 0.5 puts the idle near 38° where the walk sits at ~50°.
 * The limbs keep full `IDLE_AUTHORITY` — it is only the fold that overshoots.
 */
const IDLE_SPINE = 0.3

/**
 * Which walk this body has, from its id alone.
 *
 * The same rule `signature` uses and for the same reasons: the id is already
 * replicated, so every client picks the same walk with nothing on the wire and
 * nothing in state, and a body keeps its walk for life instead of changing it
 * when something re-sorts.
 *
 * `GOLDEN_FRAC` rather than `id % 2`, because ids arrive from an incrementing
 * counter and a modulo would lay the two walks out in a perfect stripe — every
 * other body in a spawn wave marching the same way as its neighbour-but-one.
 * The same constant `gaitSigOf` and the Director's morph striding already use,
 * imported rather than retyped for the reason its own comment gives.
 */
export const walkIndexOf = (id: number): number => {
  const f = id * GOLDEN_FRAC
  return f - Math.floor(f) < 0.5 ? 0 : 1
}

const walkOf = (id: number): WalkClip => WALKS[walkIndexOf(id)]!

/** …and the chase clip, off a DIFFERENT irrational multiple so a body's run is
 *  not implied by its walk — four combinations across a crowd, not two. */
export const runIndexOf = (id: number): number => {
  const f = id * 0.754877666246693
  return f - Math.floor(f) < 0.5 ? 0 : 1
}
const runOf = (id: number): WalkClip => RUNS[runIndexOf(id)]!

/**
 * Where the bands sit on the walk→run blend.
 *
 * Stated in `runFrac`, NOT in m/s, and that is a correctness matter rather
 * than a style one. `runFrac` is 0 at a creature's own walk anchor and 1 at its
 * own run anchor (`RigDef.gait`, which the zombie kit feeds from each variant's
 * speed row), so a band written here is right for every variant at once.
 *
 * The m/s version this replaced was calibrated for the normal zombie and wrong
 * for two of the other three: with a `[1.4, 2.8]` m/s window the TINY zombie
 * (chase 1.4) never left its walk clip even at a full sprint, and the SUPER
 * zombie (shamble 2.4) was already past the window while merely wandering.
 */
const RUN_IN = 0.35 // runFrac where the run clip starts to take over…
const RUN_FULL = 0.8 // …and where it owns the stride outright

/** Below this speed the body is standing, not travelling, and the idle clip
 *  applies instead. Matches the rig's own idle threshold. */
const IDLE_SPEED = 0.25

/** 0 at a walk, 1 at a run, smooth between — the axis both the pose blend and
 *  the stride lerp ride, so they cannot disagree about which gait is showing. */
function runBlend(runFrac: number): number {
  if (runFrac <= RUN_IN) return 0
  if (runFrac >= RUN_FULL) return 1
  const u = (runFrac - RUN_IN) / (RUN_FULL - RUN_IN)
  return u * u * (3 - 2 * u) // smoothstep, so neither end kinks
}

/** Bone-local YXZ eulers, matching `clips.ts`'s convention for the rig. */
type Angles = Record<string, Partial<Euler3>>

// Scratch, reused every frame: this runs per walking body per posed frame, and
// the whole point of hand-rolling the euler conversion is to allocate nothing
// on that path. Safe as module state because a frame is single-threaded and
// both are written and consumed inside one `apply`.
const pose = emptyPose()
const euler = { x: 0, y: 0, z: 0 }

/**
 * Quaternion → bone-local YXZ euler.
 *
 * YXZ because that is the order the rig's targets are stated in
 * (`rig/clips.ts`: "bone-local YXZ euler targets"). Written out rather than
 * built on `THREE.Euler`/`THREE.Quaternion` because this runs per bone per
 * body per posed frame and those would be two throwaway objects each time —
 * the lesson `setVirtual`'s array form already paid for once.
 */
function toYXZ(q: readonly number[], out: { x: number; y: number; z: number }): void {
  const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!
  // Rotation matrix from the quaternion, three's element naming.
  const m11 = 1 - 2 * (y * y + z * z)
  const m13 = 2 * (x * z + w * y)
  const m21 = 2 * (x * y + w * z)
  const m22 = 1 - 2 * (x * x + z * z)
  const m23 = 2 * (y * z - w * x)
  const m31 = 2 * (x * z - w * y)
  const m33 = 1 - 2 * (x * x + y * y)
  const c = m23 < -1 ? -1 : m23 > 1 ? 1 : m23
  out.x = Math.asin(-c)
  if (Math.abs(m23) < 0.9999999) {
    out.y = Math.atan2(m13, m33)
    out.z = Math.atan2(m21, m22)
  } else {
    // Gimbal: pitch at ±90° collapses yaw and roll onto one axis.
    out.y = Math.atan2(-m31, m11)
    out.z = 0
  }
}

/** One doll joint's quaternion onto one rig bone, blended at `w`. */
function ball(t: Angles, bone: string, q: readonly number[], w: number, scale = 1): void {
  toYXZ(q, euler)
  const cur = t[bone] ?? (t[bone] = {})
  cur.x = (cur.x ?? 0) * (1 - w) + euler.x * scale * w
  cur.y = (cur.y ?? 0) * (1 - w) + euler.y * scale * w
  cur.z = (cur.z ?? 0) * (1 - w) + euler.z * scale * w
}

/** One doll hinge onto one rig bone's x, blended at `w`.
 *
 *  No sign flip: the doll and the drawn rig already agree on which way a hinge
 *  bends — `muscle.ts` gives the knee limits `[-2.2, 0.05]` and `tuning.ts`
 *  says "knee bend is NEGATIVE shin pitch". Both negative, so the doll's angle
 *  is the rig's angle. */
function hinge(t: Angles, bone: string, angle: number, w: number): void {
  const cur = t[bone] ?? (t[bone] = {})
  cur.x = (cur.x ?? 0) * (1 - w) + angle * w
}

export const zombieGaitClip: GaitClipSource = {
  // The ground this body covers per cycle at this blend point. Content owns the
  // whole lerp because only content knows which two clips it is between, and
  // it must be the SAME axis the pose blend uses or the feet slide through the
  // crossover — the stride would be describing one gait while the legs drew
  // another.
  stride(id, runFrac) {
    const w = walkOf(id).strideM
    const r = runOf(id).strideM
    return w + (r - w) * runBlend(runFrac)
  },

  apply(t, c: GaitClipCtx) {
    if (c.speed <= IDLE_SPEED) return applyIdle(t, c.idleT, c.id)
    const rb = runBlend(c.runFrac)
    // Both gaits, blended — the crossover is a lerp because both write the same
    // euler targets. A body accelerating out of a shamble eases into its run
    // rather than snapping between two clips.
    if (rb < 0.999) applyLoco(t, walkOf(c.id), c.phase, 1 - rb)
    if (rb > 0.001) applyLoco(t, runOf(c.id), c.phase, rb)
  },
}

/** One locomotion clip onto the rig, at authority `w`. */
function applyLoco(t: Angles, walk: WalkClip, phase: number, w: number): void {
  // Sample on the rig's own phase, shifted so the clip's real footfall lands
  // where the IK schedules one. `phase` already carries the signature offset,
  // so two neighbours are out of step for free.
  const turns = phase / (Math.PI * 2) + (walk.strikeP - RIG_STRIKE_P)
  writePose(t, walk.clip, turns - Math.floor(turns), w)
}

/**
 * The idle posture, over the generated idle rather than instead of it.
 *
 * Sampled on the wall clock: an idle has no stride, so the gait phase — which
 * only advances when the body moves — would freeze it solid on a standing body.
 *
 * OFFSET PER BODY, and this is not decoration. `idleT` counts from when the rig
 * was created, so it is only unique if bodies were created at different
 * moments — and a wave spawns a crowd on ONE tick. Watched in the studio,
 * two zombies staged together stood breathing in exact lockstep, down to the
 * last decimal of every bone. The same failure `signature.phase` exists to
 * prevent for the gait, and the same fix: a fraction of the cycle off the id.
 */
function applyIdle(t: Angles, idleT: number, id: number): void {
  const off = id * GOLDEN_FRAC
  const turns = (idleT * IDLE_RATE) / IDLE.duration + (off - Math.floor(off))
  writePose(t, IDLE, turns - Math.floor(turns), IDLE_AUTHORITY, IDLE_SPINE)
}

/** Shared write-out: retarget the clip and blend every mapped bone at `w`. */
function writePose(t: Angles, clip: Clip, p: number, w: number, spineScale = 0.5): void {
  // …unclamped: the doll's cones are a fact about a physics body, and this is a
  // drawing. Measured, `zombieWalk`'s ankle reaches 0.483 against the doll's
  // 0.5 limit, so clamping here flattened the top of every toe-off.
  retargetToDoll(clip, p, pose, false)

  // Legs, which are the walk.
  ball(t, 'thighL', pose.hipL, w)
  ball(t, 'thighR', pose.hipR, w)
  hinge(t, 'shinL', pose.kneeL, w)
  hinge(t, 'shinR', pose.kneeR, w)
  hinge(t, 'footL', pose.ankleL, w)
  hinge(t, 'footR', pose.ankleR, w)
  // Arms, which are most of what makes a zombie read as a zombie.
  ball(t, 'armL', pose.shoulderL, w)
  ball(t, 'armR', pose.shoulderR, w)
  hinge(t, 'foreArmL', pose.elbowL, w)
  hinge(t, 'foreArmR', pose.elbowR, w)
  // The two-part spine both reads the ONE torso rotation the doll carries — the
  // same split `kit.view.ts` uses for the doll tracks ("the belly leans with it,
  // the chest lands on it"). Halved rather than doubled: applying the full turn
  // to each would bend the body twice as far as the clip.
  ball(t, 'belly', pose.spine, w, spineScale)
  ball(t, 'chest', pose.spine, w, spineScale)
  ball(t, 'neck', pose.neck, w, 0.5)
  ball(t, 'head', pose.neck, w, 0.5)
}

/** Exported so the test can assert the measured constants against the tables. */
export const WALK_CLIPS = WALKS
export const RUN_CLIPS = RUNS
