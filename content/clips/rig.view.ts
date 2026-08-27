import { smoothstep } from '@schizo/engine'
import type { ActionDef } from '@schizo/client'
import type { Euler3 } from '@schizo/client/def'
import type { Pose } from '@schizo/body'
import { emptyPose, retargetToDoll } from './retarget'
import type { Clip } from './sample'

/**
 * A BAKED CLIP ONTO THE DRAWN RIG — the shared half of every clip that shows.
 *
 * RENDER domain (`.view.ts`), so the trig here is legal; nothing in this file
 * reaches a motor. The sim-side half is `retarget.ts`, which turns a clip into
 * doll joint targets.
 *
 * ── WHY THIS IS A SHARED MODULE AND NOT A CREATURE'S PRIVATE HELPER ────────
 *
 * It began as four unexported functions inside the zombie's gait file, which
 * was fine while the zombie was the only thing playing clips. The moment a
 * SECOND consumer wants one — the pawn's landing, an emote, a hit reaction —
 * that file's contents get copy-pasted, and then there are two conversions
 * that have to be fixed in two places when the bone map changes.
 *
 * So the split is: this file is the MECHANISM (a clip, a time, a weight → rig
 * targets) and each consumer keeps its POLICY (which clip, what drives the
 * time, how much authority it takes). The policy is where the real decisions
 * live and it belongs next to the thing making them.
 *
 * ── WHY IT GOES THROUGH THE DOLL RETARGET ─────────────────────────────────
 *
 * Because the prim rig and the doll rest the same way — `armL` hangs from the
 * chest, `thighL` from the pelvis — and both state a joint as the child's
 * rotation relative to its parent in the body frame. So the rotations
 * `retargetToDoll` already produces ARE the rotations the rig wants, and this
 * is a name map plus a quaternion→euler conversion rather than a second
 * retarget with its own basis to get wrong.
 *
 * ── HOW TO USE IT ─────────────────────────────────────────────────────────
 *
 * Blend OVER whatever is already in `t`, never instead of it. `t` holds the
 * generated pose for this frame — the gait, the idle, the air shape — and
 * everything downstream (foot IK, the overlays, the action lane, the doll
 * blend) reads those same targets. A clip that replaced them would take all of
 * that with it, which is exactly why the old mixer path had to carve out an
 * exception so a ragdoll could cut it.
 *
 * The one thing a caller must decide honestly is what drives `p`:
 *
 *  · LOCOMOTION rides DISTANCE (the rig's `phase`), never wall time — that is
 *    what stops feet sliding when the speed changes.
 *  · An IDLE rides a wall clock, because there is no ground going past.
 *  · A REACTION rides its own physical envelope (a landing's compress/recover).
 *  · A one-shot ACT rides its own clock, and exits on a physical condition.
 */

/** Bone-local YXZ eulers — the vocabulary `rig/clips.ts` states rig targets in. */
export type Angles = Record<string, Partial<Euler3>>

/** Scratch, reused every call: this runs per bone per body per posed frame, and
 *  allocating a pose or an euler here is the cost the whole thing is trying to
 *  avoid. Safe as module state because a frame is single-threaded and both are
 *  written and consumed inside one call. */
const pose = emptyPose()
const euler = { x: 0, y: 0, z: 0 }

/**
 * Quaternion → bone-local YXZ euler.
 *
 * YXZ because that is the order the rig's targets are stated in
 * (`rig/clips.ts`: "bone-local YXZ euler targets"). Written out rather than
 * built on `THREE.Euler`/`THREE.Quaternion` because this runs per bone per body
 * per posed frame and those would be two throwaway objects each time.
 *
 * Agreement with three's own extraction is pinned by `site/test/clip-gait.test.ts`
 * — a bespoke euler conversion with one sign wrong produces limbs that look
 * articulated and point the wrong way, which reads as an art problem.
 */
function toYXZ(q: readonly number[], out: { x: number; y: number; z: number }): void {
  const x = q[0]!, y = q[1]!, z = q[2]!, w = q[3]!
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

export interface ClipToRigOpts {
  /**
   * Per-group weight multipliers on `w`, 0..1, default 1.
   *
   * A clip is not obliged to own the whole body, and the first consumer that
   * needed less is the reason these exist: the pawn's air clips play LEGS AND
   * SPINE ONLY. Measured, driving the arms produced four direction reversals
   * across one jump — each phase handoff swung them 0.3–0.4 rad against the
   * procedural air arms, which read as flapping — while the procedural arm
   * curve is monotone in vy and cannot reverse. The same split is what lets a
   * running jump keep the clip's spine curl (direction-agnostic) while its
   * legs yield to the directional stride leap.
   */
  armW?: number
  legW?: number
  /**
   * …and the SPINE. Note this is a WEIGHT, where `spineScale` below is a VALUE
   * scale, and the difference is the whole reason it exists: `spineScale: 0`
   * does not exclude the spine, it blends the live chest toward ZERO — which on
   * a body holding a weapon flattens the aim blade, the crouch fold and the
   * momentum lean together.
   *
   * The first caller that needed it is the pawn's RELOAD, which wants a clip's
   * arms and nothing else: a held weapon is seated in the chest frame (ADR
   * 0024), so any authored torso at all swings the gun, and this clip's torso
   * moves under a degree in the first place.
   */
  spineW?: number
  /**
   * …and the HEAD (with the neck), same idea, added for the pawn's standing
   * postures.
   *
   * The generated idle wanders its gaze on two frequencies — measured at 14.8°
   * over half a minute, and it is most of what makes a standing body read as
   * looking at things rather than switched off. An authored idle has a head
   * POSTURE and almost no head motion (the bank's move under 7°), so blending
   * one in at any real authority trades the wander for a tilt: measured, 14.8°
   * of gaze became 5.5°. A posture that wants the body but not the gaze passes
   * 0 here.
   */
  headW?: number
  /**
   * How much of the doll's SINGLE spine rotation each of the rig's TWO spine
   * bones takes. 0.5 each reproduces the clip's fold exactly, which is the
   * default and usually what you want.
   *
   * Lower it when a clip's authored fold is wrong for the state it is being
   * used in — the zombie idle is the worked example: measured, it carries
   * −88°..−82° of spine against its own walk's −54°..−45°, so at face value it
   * stands a body nearly horizontal and folded MORE at rest than mid-stride.
   */
  spineScale?: number
}

/**
 * Sample `clip` at normalised time `p` and blend it into `t` at authority `w`.
 *
 * The pose is taken UNCLAMPED: `retargetToDoll`'s hinge clamps are the doll's
 * anatomical cones, which are a fact about a physics body, and this is a
 * drawing. It is not a theoretical distinction — measured, `zombieWalk`'s ankle
 * reaches 0.483 rad against the doll's 0.5 limit, so clamping here flattened
 * the top of every toe-off.
 */
export function applyClipToRig(
  t: Angles,
  clip: Clip,
  p: number,
  w: number,
  opts?: ClipToRigOpts,
): void {
  if (w <= 0.001) return
  const spineScale = opts?.spineScale ?? 0.5
  const legW = w * (opts?.legW ?? 1)
  const armW = w * (opts?.armW ?? 1)
  retargetToDoll(clip, p, pose, false)

  // Legs.
  if (legW > 0.001) {
    ball(t, 'thighL', pose.hipL, legW)
    ball(t, 'thighR', pose.hipR, legW)
    hinge(t, 'shinL', pose.kneeL, legW)
    hinge(t, 'shinR', pose.kneeR, legW)
    hinge(t, 'footL', pose.ankleL, legW)
    hinge(t, 'footR', pose.ankleR, legW)
  }
  // Arms.
  if (armW > 0.001) {
    ball(t, 'armL', pose.shoulderL, armW)
    ball(t, 'armR', pose.shoulderR, armW)
    hinge(t, 'foreArmL', pose.elbowL, armW)
    hinge(t, 'foreArmR', pose.elbowR, armW)
  }
  // The rig's two-part spine both reads the ONE torso rotation the doll
  // carries — the same split `kit.view.ts` uses for its doll tracks ("the belly
  // leans with it, the chest lands on it"). Halved rather than doubled:
  // applying the full turn to each would bend the body twice as far as the clip.
  const spineW = w * (opts?.spineW ?? 1)
  if (spineW > 0.001) {
    ball(t, 'belly', pose.spine, spineW, spineScale)
    ball(t, 'chest', pose.spine, spineW, spineScale)
  }
  const headW = w * (opts?.headW ?? 1)
  if (headW > 0.001) {
    ball(t, 'neck', pose.neck, headW, 0.5)
    ball(t, 'head', pose.neck, headW, 0.5)
  }
}

/**
 * A clip's motion AWAY FROM ITS OWN REST, ADDED to whatever is in `t`.
 *
 * `applyClipToRig` blends TOWARD the clip's absolute pose, which is right when
 * the clip owns that bone and wrong when something else already does. The head
 * is the case that forced this: the reload's 22° turn onto the magazine is
 * worth having, and its absolute head carries the authored idle's 16° of yaw
 * with it — slam that on and the character stops looking where the player is
 * aiming for the length of the swap.
 *
 * So this reads the delta from the clip's OWN frame 0 and adds it. A pose that
 * happens TO a body rather than instead of it, which is what a reaction is.
 * The rest pose is retargeted once per clip and kept (`RESTS`) — this runs per
 * posed frame and a second retarget every call is exactly the cost the whole
 * module is built to avoid.
 */
const RESTS = new Map<Clip, Pose>()
const restOf = (clip: Clip): Pose => {
  let r = RESTS.get(clip)
  if (r === undefined) RESTS.set(clip, (r = retargetToDoll(clip, 0, emptyPose(), false)))
  return r
}
/** One bone's delta, added. Quaternion deltas would be the pure form; these are
 *  small angles on an already-eulered rig, and subtracting the eulers keeps
 *  this on the same conversion `ball` uses rather than a second one. */
function addBall(t: Angles, bone: string, q: readonly number[], rest: readonly number[], w: number, scale = 1): void {
  toYXZ(q, euler)
  const x = euler.x, y = euler.y, z = euler.z
  toYXZ(rest, euler)
  const cur = t[bone] ?? (t[bone] = {})
  cur.x = (cur.x ?? 0) + (x - euler.x) * scale * w
  cur.y = (cur.y ?? 0) + (y - euler.y) * scale * w
  cur.z = (cur.z ?? 0) + (z - euler.z) * scale * w
}

export function addClipToRig(
  t: Angles,
  clip: Clip,
  p: number,
  w: number,
  opts?: ClipToRigOpts,
): void {
  if (w <= 0.001) return
  const rest = restOf(clip)
  const spineScale = opts?.spineScale ?? 0.5
  retargetToDoll(clip, p, pose, false)
  const legW = w * (opts?.legW ?? 1)
  if (legW > 0.001) {
    addBall(t, 'thighL', pose.hipL, rest.hipL, legW)
    addBall(t, 'thighR', pose.hipR, rest.hipR, legW)
    addHinge(t, 'shinL', pose.kneeL - rest.kneeL, legW)
    addHinge(t, 'shinR', pose.kneeR - rest.kneeR, legW)
    addHinge(t, 'footL', pose.ankleL - rest.ankleL, legW)
    addHinge(t, 'footR', pose.ankleR - rest.ankleR, legW)
  }
  const armW = w * (opts?.armW ?? 1)
  if (armW > 0.001) {
    addBall(t, 'armL', pose.shoulderL, rest.shoulderL, armW)
    addBall(t, 'armR', pose.shoulderR, rest.shoulderR, armW)
    addHinge(t, 'foreArmL', pose.elbowL - rest.elbowL, armW)
    addHinge(t, 'foreArmR', pose.elbowR - rest.elbowR, armW)
  }
  const spineW = w * (opts?.spineW ?? 1)
  if (spineW > 0.001) {
    addBall(t, 'belly', pose.spine, rest.spine, spineW, spineScale)
    addBall(t, 'chest', pose.spine, rest.spine, spineW, spineScale)
  }
  const headW = w * (opts?.headW ?? 1)
  if (headW > 0.001) {
    addBall(t, 'neck', pose.neck, rest.neck, headW, 0.5)
    addBall(t, 'head', pose.neck, rest.neck, headW, 0.5)
  }
}

/** One hinge's delta, added — the `hinge` counterpart of `addBall`. */
function addHinge(t: Angles, bone: string, delta: number, w: number): void {
  const cur = t[bone] ?? (t[bone] = {})
  cur.x = (cur.x ?? 0) + delta * w
}

/**
 * A TRIGGERED pose backed by a baked clip — the third driving pattern.
 *
 * The action lane already exists for one-shots, and it is the right home for
 * anything with a TRIGGER: `ctx.triggerAnim` is replicated, so a remote replica
 * plays the same beat. Script state is not — the zombie's swipe only gets away
 * with a script clock because it drives MUSCLES and the physical result
 * replicates. A drawn pose driven the same way would play on the hub and
 * nowhere else.
 *
 * What this adds is the clip SOURCE. The stock actions read hand-authored euler
 * keyframes (`rig/clips.ts`), a second clip format kept alongside the baked
 * tables; this reads the baked tables, so a triggered pose is authored the same
 * way as everything else — bake it, measure it, name it.
 *
 * `weight` is the lane's own eased envelope (0 → 1 → 0 across the action), so
 * this stays an OVERLAY: the legs keep striding under an upper-body beat, which
 * is what lets a zombie yell without stopping.
 */
export function bakedAction(
  clip: Clip,
  opts?: ClipToRigOpts & {
    /** Seconds to play over. Defaults to the clip's own length — override when
     *  the authored length is wrong for the beat, as a long clip on a body that
     *  should keep moving usually is. */
    duration?: number
    /** Scale on the lane's envelope. Below 1 leaves the pose underneath
     *  reading through, which is usually what an overlay wants. */
    authority?: number
  },
): ActionDef {
  const duration = opts?.duration ?? clip.duration
  const authority = opts?.authority ?? 1
  return {
    duration,
    apply(t, p, w) {
      applyClipToRig(t, clip, p, w * authority, opts)
    },
  }
}

/**
 * How the rig's foot IK schedules a heel strike: left foot at phase π/2 — a
 * quarter of the way through the cycle — right foot half a cycle later
 * (`rig/foot-ik.ts`). A fact about the renderer, not about any one clip.
 */
export const RIG_STRIKE_P = 0.25

/**
 * A LOCOMOTION clip onto the rig, sampled on the gait phase rather than a clock.
 *
 * The rig advances `phase += speed·dt·2π / stride`, so one cycle of the clip
 * always covers exactly the ground the body travelled — which is what stops
 * feet sliding, and why a locomotion clip needs no speed of its own: it plays
 * as fast as the body walks.
 *
 * `strikeP` is where the clip's own LEFT heel actually strikes, in normalised
 * clip time (measured as the frame at which `foot.L` sits lowest relative to
 * the hips). Sampling is shifted by its distance from `RIG_STRIKE_P` so the
 * footfall the IK schedules is one the clip genuinely has. A clip whose feet
 * are not half a cycle apart has no honest footfall to align and does not
 * belong here at all — `runAnime` (0.33) and `zombieWalkFwdLoop` (0.12) are
 * both rejected on that measurement.
 *
 * `phase` already carries the rig's per-body signature offset, so two
 * neighbours are out of step for free.
 */
export function applyGaitClip(
  t: Angles,
  clip: Clip,
  strikeP: number,
  phase: number,
  w: number,
  opts?: ClipToRigOpts,
): void {
  const turns = phase / (Math.PI * 2) + (strikeP - RIG_STRIKE_P)
  applyClipToRig(t, clip, turns - Math.floor(turns), w, opts)
}

/**
 * Turn the weights each clip layer should END UP with into the lerp weights
 * that actually produce them.
 *
 * THE TRAP THIS EXISTS FOR, and it is not hypothetical — it shipped:
 * `applyClipToRig` lerps FROM whatever is already in `t` toward the clip, so
 * calling it twice does not crossfade, it NESTS. Two calls at `1-w` and `w`
 * leave the GENERATED pose weighted `w·(1-w)` — peaking at 25% halfway — and
 * squash the first clip to `(1-w)²` instead of `1-w`:
 *
 * ```
 *   rb     generated   walk    run        (asked for: 0, 1-rb, rb)
 *   0.25     19%       56%     25%
 *   0.50     25%       25%     50%
 *   0.75     19%        6%     75%
 * ```
 *
 * Measured on the zombie's walk→run handover, that is a quarter of the
 * procedural gait reappearing at exactly the moment two clips are already
 * fighting over the arms, on three different phases. The ENDPOINTS are exact,
 * which is why it survived: the test that watched the crossover started from an
 * empty pose, so there was nothing there to leak.
 *
 * Hand this the weights you MEAN, apply the layers in the same order at the
 * weights it writes back, and the generated pose keeps exactly `1 − Σw`. Layers
 * are applied FIRST-listed-first, so put the thing being handed over FROM at
 * the front.
 *
 * WHY IT WRITES INTO `out` INSTEAD OF TAKING CALLBACKS: this runs per body per
 * posed frame, and the obvious `{w, apply}[]` spelling allocates an array, an
 * object per layer and a closure per layer every time — ~84k allocations a
 * second at 200 zombies, which is the exact thing `pose()` is not allowed to do
 * (docs/performance.md). Both arrays are the caller's to keep at module scope.
 *
 * `Σw` above 1 is a caller bug — it would ask for more than the whole pose —
 * and is clamped rather than thrown, because the alternative is a limb snapping
 * on a frame nobody can reproduce.
 */
export function blendWeights(want: readonly number[], out: number[]): void {
  // Walking backwards, `tail` is how much authority is still to be applied
  // AFTER this layer. The product `Π(1-w_j)` for j > i collapses to `1 - tail`,
  // which is the room layer i has left to spend — `site/test/clip-gait.test.ts`
  // pins that against a scalar model of the lerp it composes.
  let tail = 0
  for (let i = want.length - 1; i >= 0; i--) {
    const room = 1 - tail
    out[i] = room > 1e-6 ? Math.min(1, want[i]! / room) : 1
    tail += want[i]!
  }
}

/**
 * 0..1 across a pair of edges, smoothstepped — the shape every clip policy
 * bands its authority with.
 *
 * The engine's `smoothstep` is the unit-interval form; this is the two-edge one
 * (GLSL's `smoothstep(edge0, edge1, x)`). It lives here because three copies of
 * `u * u * (3 - 2 * u)` had already accumulated across the two policies that
 * import this module, and every one of them wanted exactly this.
 */
export function band(v: number, lo: number, hi: number): number {
  return smoothstep((v - lo) / (hi - lo))
}
