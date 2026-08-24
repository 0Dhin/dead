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

/**
 * How much authority the clip takes, by speed.
 *
 * Full at a shamble and gone by the chase. An authored walk is authored at ONE
 * speed — `zombieWalk` covers 1.45 m per 1.33 s cycle, ≈1.1 m/s, which is
 * `SHAMBLE_SPEED` almost exactly. Phase-locking keeps its feet planted at any
 * speed, but a walk played three times over is a sped-up walk, not a run, and
 * it reads as one. The generator is speed-adaptive by construction (that is
 * what `gait: { walk, run }` calibrates), so the chase is left to it.
 *
 * Blended rather than switched: both write the same euler targets, so this is
 * a lerp, and a zombie accelerating out of a shamble eases out of its trudge
 * instead of snapping.
 */
const CLIP_FULL_SPEED = 1.4 // m/s — at or below this the clip owns the walk
const CLIP_ZERO_SPEED = 2.8 // m/s — by here the generator owns it outright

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
  stride: (id) => walkOf(id).strideM,

  apply(t, c: GaitClipCtx) {
    const w = clipWeight(c.speed)
    if (w <= 0.001) return
    const walk = walkOf(c.id)
    // Sample on the rig's own phase, shifted so the clip's real footfall lands
    // where the IK schedules one. `phase` already carries the signature offset,
    // so two neighbours are out of step for free.
    const turns = c.phase / (Math.PI * 2) + (walk.strikeP - RIG_STRIKE_P)
    const p = turns - Math.floor(turns)
    // …unclamped: the doll's cones are a fact about a physics body, and this
    // is a drawing. Measured, `zombieWalk`'s ankle reaches 0.483 against the
    // doll's 0.5 limit, so clamping here flattened the top of every toe-off.
    retargetToDoll(walk.clip, p, pose, false)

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
    // The two-part spine both reads the ONE torso rotation the doll carries —
    // the same split `kit.view.ts` uses for the doll tracks ("the belly leans
    // with it, the chest lands on it"). Halved rather than doubled: applying
    // the full turn to each would bend the body twice as far as the clip.
    ball(t, 'belly', pose.spine, w, 0.5)
    ball(t, 'chest', pose.spine, w, 0.5)
    ball(t, 'neck', pose.neck, w, 0.5)
    ball(t, 'head', pose.neck, w, 0.5)
  },
}

/** 1 at a shamble, 0 by a chase, smooth between. */
function clipWeight(speed: number): number {
  if (speed <= CLIP_FULL_SPEED) return 1
  if (speed >= CLIP_ZERO_SPEED) return 0
  const u = (speed - CLIP_FULL_SPEED) / (CLIP_ZERO_SPEED - CLIP_FULL_SPEED)
  return 1 - u * u * (3 - 2 * u) // smoothstep, so neither end kinks
}

/** Exported so the test can assert the measured constants against the table. */
export const WALK_CLIPS = WALKS
