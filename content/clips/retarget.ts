import { clamp, qConj, qConjInto, qMul, qMulInto, qRotate, rotVecScale, type Q4, type V3 } from '@schizo/engine'
import type { Pose } from '@schizo/body'
import { REST, clipBone, type Clip } from './sample'

/**
 * RETARGETING A BAKED CLIP ONTO THE DOLL (docs/animation-scale.md §5 phase 3).
 *
 * The table's bones are the source skeleton's — `upper_arm.L`, `lower_leg.R` —
 * and their values are ABSOLUTE local rotations stated in each bone's own bind
 * frame. The doll is not that skeleton and does not use those frames. This is
 * the conversion, and it is arithmetic rather than taste.
 *
 * ── WHY THIS IS NOT A TABLE OF HAND-TUNED QUATERNIONS ──────────────────────
 *
 * The obvious approach — author a per-bone correction until it looks right —
 * produces something nobody can check and nobody dares touch. Nothing below is
 * authored: both skeletons already state their own rest pose, and every
 * constant the conversion needs falls out of the two.
 *
 * For a source bone `b`, its world orientation at rest is `Rw(b)` (compose the
 * bind rotations root-down) and under a clip is `Aw(b)` (compose the clip's
 * values the same way). The rotation the clip applies, in world terms, is
 *
 *     d(b) = Aw(b) ⊗ Rw(b)⁻¹
 *
 * carried into the body's frame by the one fixed `SOURCE_TO_BODY` yaw. The
 * doll part standing in for `b` then takes that delta on top of the REFERENCE
 * pose (below — NOT the doll's rest), and each joint reads off the difference
 * between its two parts:
 *
 *     W(part) = body(d(bone)) ⊗ Wref(part)
 *     q(joint) = W(parent)⁻¹ ⊗ W(child)
 *
 * ── THE REFERENCE POSE, AND WHY IT IS NOT EITHER SKELETON'S REST ──────────
 *
 * `docs/animation-scale.md` §5 phase 3 proposes this check: "pushing the
 * SOURCE REST through the mapping must land on the doll's REST — if the basis
 * change is right, rest maps to rest."
 *
 * **That check is wrong for this pair of skeletons, and following it produces
 * arms roughly 90° out.** It is only meaningful when both skeletons rest in
 * the same SHAPE, and these do not. Measured off the rest table:
 *
 *     source  upper_arm.L points [ 0.999, -0.047, 0]  ← along +X: a T-POSE
 *     source  upper_leg.L points [ 0, -0.998, 0.064]  ← straight down
 *     doll    armL at rest hangs along −Y             ← arms DOWN
 *     doll    thighL at rest points −Y                ← straight down
 *
 * Legs and spine agree; arms are 90° apart. A delta measured from each
 * skeleton's own rest therefore preserves motion for the legs and silently
 * rotates every arm pose a quarter turn — which is precisely what the first
 * implementation did, and what `clip-retarget.test.ts`'s limb-direction check
 * caught (agreement 0.05 where 1.0 is exact).
 *
 * A delta is only meaningful against a shared reference, so the reference is
 * stated explicitly: **the source's rest ↔ the doll's T-pose**, the same
 * physical shape on both bodies. `REF_WORLD` below holds the doll orientations
 * that put it there, and it is DERIVED from the source's own measured rest
 * direction rather than typed as 90° — so the arms' real 2.7° droop is carried
 * too, and a re-bake from a differently-rested source stays correct.
 *
 * The invariant that replaces "rest maps to rest" is therefore:
 *
 *     source rest  →  the doll's T-pose (`REF`), exactly
 *
 * …and the real correctness check is the one a rest-to-rest identity could
 * never give: every limb points where the source points it, across a whole
 * clip. Both are pinned.
 *
 * ── WHY THE CLAVICLE AND THE TWO-PART SPINE NEED NO SPECIAL CASE ──────────
 *
 * Because the formula works in WORLD orientations, intermediate bones the doll
 * does not have are absorbed for free. The doll has no clavicle, so
 * `shoulderL` is measured `chest → upper_arm.L` and whatever `shoulder.L`
 * contributed is already inside `Aw(upper_arm.L)`. Likewise the source's
 * `spine`+`chest` pair collapses into the doll's single `spine` joint by
 * measuring `hips → chest`. No composition step, no ordering to get wrong.
 *
 * ── WHAT IS LOST, AND THAT IT IS THE DOLL'S SHAPE, NOT A DEFECT ───────────
 *
 * The doll is 8 spherical joints and 4 scalar hinges, not a 24-bone skeleton.
 * Hands, toes and eyes have nowhere to land. Elbows, knees and ankles are
 * REVOLUTE (`axis: 'x'`), so a source elbow that twists as it bends keeps only
 * the bend. And every joint has a cone: a clip that folds a body double will
 * be clamped by `dollJointsRaw`'s limits, which is the doll being honest about
 * what a body can do — not this file failing. The studio shows the raw lane
 * beside this one precisely so the two are distinguishable.
 *
 * ── DOMAIN ────────────────────────────────────────────────────────────────
 *
 * SIM. A pose that drives muscles is computed on the hub and on every replica
 * and they must agree bit for bit, so: no `Math.sin`/`atan2`/`acos` (D1), and
 * `qToRotVec` is used because its `asinOverX` is a polynomial rather than a
 * transcendental call.
 *
 * On allocation: this writes into a caller-owned `Pose` so the per-tick path
 * allocates no result, but it does let the engine's quaternion helpers make
 * small temporaries — the same thing `drivePose` and `armFwd` already do
 * beside it. That is a measured tradeoff, not an oversight: the acting tier is
 * capacity-bounded to **~10 awake dolls whatever the horde size** (ADR 0012,
 * the depth LOD — measured: 240 zombies ran with ~10 awake), so this is not a
 * horde-scale path the way the sampler is. If it ever shows up in a profile,
 * the fix is scratch arrays and out-params, and nothing about the formula
 * changes.
 */

/**
 * The fixed rotation from the source skeleton's world frame to the body's.
 *
 * DERIVED, not guessed, and both halves were measured off the rest table:
 *
 *  · The source faces **+Z** — `toes.L` rests at z = +0.067 against `foot.L`
 *    at −0.043, so the toes point +Z.
 *  · The source's LEFT hand rests at **x = +0.743** (and the right at −0.743),
 *    which is what facing +Z in a right-handed Y-up frame implies.
 *
 * The body frame is the opposite on both counts — `muscle.ts`: "the body faces
 * −z, +x is its right". One 180° yaw about Y reconciles them, and reconciles
 * them CONSISTENTLY: it carries source-forward (+Z) to body-forward (−Z) and
 * source-left (+X) to body-left (−X) in the same stroke. Two independent facts
 * agreeing on one rotation is the reason this is a derivation rather than a
 * fudge factor — and `clip-retarget.test.ts` re-derives both from the table so
 * a re-bake of a differently-oriented source cannot slip past.
 *
 * Written out rather than built with `qAxisAngle` because a half-turn about Y
 * is exactly `[0, 1, 0, 0]` — no trig, no rounding.
 */
export const SOURCE_TO_BODY: Q4 = [0, 1, 0, 0]

/**
 * Source bones whose world orientation the doll needs, PARENT BEFORE CHILD.
 *
 * Exported so a test can pin the ordering invariant the world pass depends on.
 *
 * The order is the algorithm's only requirement: composing world orientations
 * root-down means a bone's parent must already be resolved when its turn
 * comes. Pinned by a test rather than trusted, because a plausible-looking
 * reorder would silently pose limbs off a stale parent.
 */
export const RETARGET_CHAIN: readonly string[] = [
  'hips',
  'spine', 'chest', 'neck', 'head',
  'shoulder.L', 'upper_arm.L', 'lower_arm.L',
  'shoulder.R', 'upper_arm.R', 'lower_arm.R',
  'upper_leg.L', 'lower_leg.L', 'foot.L',
  'upper_leg.R', 'lower_leg.R', 'foot.R',
]

/**
 * The doll, as a chain — one entry per part, parent before child.
 *
 * `bone` is the source bone standing in for that part. Parts the doll lacks
 * are absorbed rather than special-cased: it has no clavicle, so `armL` reads
 * `upper_arm.L`, whose WORLD orientation already contains whatever
 * `shoulder.L` contributed; likewise the source's `spine`+`chest` pair
 * collapses into `torso` reading `chest`.
 *
 * `pelvis` reads `hips`, which the clip never animates — the root channel is
 * held out of `tracks` (ADR 0004), so `clipBone` misses, the bind rotation is
 * used, its delta is identity, and root motion cannot leak into the pose. That
 * is the ADR satisfied by construction rather than by a rule someone follows.
 */
interface DollPart {
  part: string
  bone: string
  parent: string | null
  /** The joint between `parent` and `part`, if any. */
  joint: string | null
  /** Revolute joints take a scalar about x, and clamp to what they can reach. */
  hinge?: { lo: number; hi: number }
  /**
   * This part's own bone axis at the DOLL's rest, when the reference pose has
   * to be derived for it (see `REF`).
   *
   * Present only for the four limb segments, which all hang along −Y. Absent
   * means "no reference rotation": either the part already rests the way the
   * source does, or its axis is not a hang direction at all and comparing it
   * against one would be meaningless.
   *
   * The FOOT is the case that proves the field is needed. It rests pointing
   * FORWARD, not down, so deriving its reference from −Y asked the ankle for
   * a rotation it cannot make and pinned it at its +0.5 limit — a silently
   * clamped joint, which reads as a stiff ankle rather than as an error.
   * Torso and head run +Y and rest as the source does, so they need none
   * either.
   */
  restAxis?: V3
}

/** Every limb segment hangs along −Y at the doll's rest (`dollParts`: `armL`
 *  sits at y 0.392 with `foreArmL` below it at 0.057). */
const HANGS_DOWN: V3 = [0, -1, 0]

const DOLL: readonly DollPart[] = [
  { part: 'pelvis', bone: 'hips', parent: null, joint: null },
  { part: 'torso', bone: 'chest', parent: 'pelvis', joint: 'spine' },
  { part: 'head', bone: 'head', parent: 'torso', joint: 'neck' },
  { restAxis: HANGS_DOWN, part: 'armL', bone: 'upper_arm.L', parent: 'torso', joint: 'shoulderL' },
  { restAxis: HANGS_DOWN, part: 'foreArmL', bone: 'lower_arm.L', parent: 'armL', joint: 'elbowL', hinge: { lo: -0.05, hi: 2.6 } },
  { restAxis: HANGS_DOWN, part: 'armR', bone: 'upper_arm.R', parent: 'torso', joint: 'shoulderR' },
  { restAxis: HANGS_DOWN, part: 'foreArmR', bone: 'lower_arm.R', parent: 'armR', joint: 'elbowR', hinge: { lo: -0.05, hi: 2.6 } },
  { restAxis: HANGS_DOWN, part: 'thighL', bone: 'upper_leg.L', parent: 'pelvis', joint: 'hipL' },
  { restAxis: HANGS_DOWN, part: 'shinL', bone: 'lower_leg.L', parent: 'thighL', joint: 'kneeL', hinge: { lo: -2.2, hi: 0.05 } },
  { part: 'footL', bone: 'foot.L', parent: 'shinL', joint: 'ankleL', hinge: { lo: -0.9, hi: 0.5 } },
  { restAxis: HANGS_DOWN, part: 'thighR', bone: 'upper_leg.R', parent: 'pelvis', joint: 'hipR' },
  { restAxis: HANGS_DOWN, part: 'shinR', bone: 'lower_leg.R', parent: 'thighR', joint: 'kneeR', hinge: { lo: -2.2, hi: 0.05 } },
  { part: 'footR', bone: 'foot.R', parent: 'shinR', joint: 'ankleR', hinge: { lo: -0.9, hi: 0.5 } },
]

/** Rest world orientations of the SOURCE, composed once. The skeleton does not
 *  change, so neither do these. */
const REST_WORLD: Record<string, Q4> = (() => {
  const out: Record<string, Q4> = {}
  for (const bone of RETARGET_CHAIN) {
    const r = REST[bone]
    if (r === undefined) throw new Error(`clip-retarget: the rest table has no '${bone}'`)
    const local: Q4 = [r.rot[0], r.rot[1], r.rot[2], r.rot[3]]
    out[bone] = r.parent === null || out[r.parent] === undefined ? local : qMul(out[r.parent]!, local)
  }
  return out
})()

/** The shortest rotation carrying unit vector `a` onto unit vector `b`.
 *  `sqrt` only — no trig, so the determinism domain is satisfied (D1). */
function shortestArc(a: readonly number[], b: readonly number[]): Q4 {
  const d = a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!
  if (d > 0.999999) return [0, 0, 0, 1]
  if (d < -0.999999) {
    // Antiparallel: any perpendicular axis is a valid half-turn. Pick one that
    // cannot be degenerate by crossing with whichever axis `a` leans on least.
    const ax: number[] = Math.abs(a[0]!) < 0.9 ? [1, 0, 0] : [0, 1, 0]
    const c = [a[1]! * ax[2]! - a[2]! * ax[1]!, a[2]! * ax[0]! - a[0]! * ax[2]!, a[0]! * ax[1]! - a[1]! * ax[0]!]
    const l = Math.sqrt(c[0]! * c[0]! + c[1]! * c[1]! + c[2]! * c[2]!) || 1
    return [c[0]! / l, c[1]! / l, c[2]! / l, 0]
  }
  const c = [a[1]! * b[2]! - a[2]! * b[1]!, a[2]! * b[0]! - a[0]! * b[2]!, a[0]! * b[1]! - a[1]! * b[0]!]
  const w = 1 + d
  const l = Math.sqrt(c[0]! * c[0]! + c[1]! * c[1]! + c[2]! * c[2]! + w * w)
  return [c[0]! / l, c[1]! / l, c[2]! / l, w / l]
}

/**
 * THE REFERENCE POSE, composed to world — the doll orientations that put it in
 * the source's rest SHAPE (see the header). Everything the retarget produces is
 * a delta from here, not from the doll's own rest.
 *
 * Only the composed form is kept. The per-joint locals are a loop variable:
 * nothing outside this walk ever read them, and holding them as a second module
 * constant meant a second pass over `DOLL` recomputing the identical product.
 *
 * Derived, not authored. Only the shoulders need one, because only the arms
 * rest differently: measured, the source's legs and spine already agree with
 * the doll's rest and this yields identity for them automatically, which is
 * the check that the derivation is sound rather than a fudge aimed at arms.
 *
 * A doll limb hangs along −Y from its joint (`dollParts`: `armL` sits at
 * y 0.392 with `foreArmL` below it at 0.057). The reference rotation is the
 * shortest arc from that onto the source's own rest direction for the same
 * limb, carried into the body frame — so the arms' real 2.7° droop comes along
 * for free where a typed 90° would have lost it.
 */
const REF_WORLD: Record<string, Q4> = (() => {
  const world: Record<string, Q4> = { pelvis: [0, 0, 0, 1] }
  for (const d of DOLL) {
    if (d.joint === null || d.parent === null) continue
    const parentRef = world[d.parent] ?? ([0, 0, 0, 1] as Q4)
    let ref: Q4 = [0, 0, 0, 1]
    if (d.restAxis !== undefined) {
      // The source bone's rest direction is its own local +Y (glTF bones run
      // down +Y), carried into the body frame…
      const srcDir = qRotate(SOURCE_TO_BODY, qRotate(REST_WORLD[d.bone]!, [0, 1, 0]))
      // …compared against where the PARENT's reference already points this
      // segment, so the reference composes down the chain like any other pose.
      const restDir = qRotate(parentRef, d.restAxis)
      ref = qMul(qConj(parentRef), qMul(shortestArc(restDir, srcDir), parentRef))
    }
    world[d.part] = qMul(parentRef, ref)
  }
  return world
})()

/** Scratch for the per-call passes — module-level so a tick allocates no map.
 *  Safe because the sim is single-threaded and these are used and finished
 *  within one call. */
const animWorld: Record<string, Q4> = {}
for (const bone of RETARGET_CHAIN) animWorld[bone] = [0, 0, 0, 1]
const dollWorld: Record<string, Q4> = {}
for (const d of DOLL) dollWorld[d.part] = [0, 0, 0, 1]
const sample: Q4 = [0, 0, 0, 1]
/** Per-call temporaries for the in-place quaternion chain below. The passes
 *  used to allocate ~150 arrays per call — per posed body per frame on the
 *  drawn side, per awake swiping doll per tick on the sim side — and the
 *  in-place forms are the same expressions in the same order (ADR 0086). */
const localQ: Q4 = [0, 0, 0, 1]
const conjQ: Q4 = [0, 0, 0, 1]
const deltaQ: Q4 = [0, 0, 0, 1]
const halfQ: Q4 = [0, 0, 0, 1]
const bodyQ: Q4 = [0, 0, 0, 1]
const SOURCE_TO_BODY_CONJ: Q4 = qConj(SOURCE_TO_BODY)

/**
 * Every needed source bone's world orientation under `clip` at time `p`.
 *
 * A bone the clip does not animate holds its BIND rotation, not identity —
 * identity would mean "this bone has no rest orientation", which for a
 * skeleton whose `upper_leg.L` rests at ~180° about X would fold the legs
 * through the body.
 */
function worldPass(clip: Clip, p: number): void {
  for (const bone of RETARGET_CHAIN) {
    const r = REST[bone]!
    const src: Readonly<Q4> = clipBone(clip, bone, p, sample) ? sample : r.rot
    const parent = r.parent
    const world = animWorld[bone]!
    const parentWorld = parent === null ? undefined : animWorld[parent]
    if (parentWorld === undefined) {
      world[0] = src[0]; world[1] = src[1]; world[2] = src[2]; world[3] = src[3]
    } else {
      qMulInto(world, parentWorld, src)
    }
  }
}

/**
 * Sample `clip` at normalised time `p` and write the doll pose into `out`.
 *
 * `out` is caller-owned and fully overwritten — every one of the twelve joints
 * is assigned, so a stale value from a previous clip cannot survive into this
 * one. That matters more than it sounds: the sampler deliberately leaves
 * unanimated bones alone, and a partially-written Pose would carry the last
 * clip's elbow into this clip's swing.
 */
/**
 * `clampHinges` — whether revolute targets are held inside the DOLL's
 * anatomical cones.
 *
 * True for the sim, always: commanding a motor past a limit it has asks for
 * something it cannot reach, and the whole "deviation is a shove" idea depends
 * on the commanded path being a reachable one.
 *
 * False for the DRAWN rig, which has no cones — it is a picture, not a body,
 * and importing a physical limit into it is a category error. Measured, it
 * matters: `zombieWalk`'s ankle reaches 0.483 rad against the doll's 0.5 limit,
 * so a drawn walk was being quietly flattened at the top of every toe-off.
 */
export function retargetToDoll(clip: Clip, p: number, out: Pose, clampHinges = true): Pose {
  worldPass(clip, p)

  // Each doll part takes the source's world delta from rest, applied on top of
  // the REFERENCE pose rather than the doll's own rest — the two skeletons
  // rest in different shapes, and a delta needs a shared reference (header).
  for (const d of DOLL) {
    qConjInto(conjQ, REST_WORLD[d.bone]!)
    qMulInto(deltaQ, animWorld[d.bone]!, conjQ)
    qMulInto(halfQ, SOURCE_TO_BODY, deltaQ)
    qMulInto(bodyQ, halfQ, SOURCE_TO_BODY_CONJ)
    qMulInto(dollWorld[d.part]!, bodyQ, REF_WORLD[d.part]!)
  }

  const w = out as unknown as Record<string, number | Q4>
  for (const d of DOLL) {
    if (d.joint === null || d.parent === null) continue
    qConjInto(conjQ, dollWorld[d.parent]!)
    qMulInto(localQ, conjQ, dollWorld[d.part]!)
    // A revolute joint keeps one axis and physically cannot express the other
    // two: a source forearm that twists as it bends keeps the bend, and the
    // twist has no home. Clamping to the joint's own limits means the target
    // is always one the motor can actually reach.
    if (d.hinge) {
      const a = localQ[0] * rotVecScale(localQ)
      w[d.joint] = clampHinges ? clamp(a, d.hinge.lo, d.hinge.hi) : a
    } else {
      // Into the caller's own array: `out` is fully overwritten by contract
      // (header), and every caller reads it before the next call.
      const o = w[d.joint] as Q4 | undefined
      if (o === undefined) w[d.joint] = [localQ[0], localQ[1], localQ[2], localQ[3]]
      else { o[0] = localQ[0]; o[1] = localQ[1]; o[2] = localQ[2]; o[3] = localQ[3] }
    }
  }
  return out
}

/** A zeroed Pose, for a caller that needs somewhere to retarget into. Matches
 *  `muscle.ts`'s `REST` — which is also what a rest clip retargets to. */
export const emptyPose = (): Pose => ({
  shoulderL: [0, 0, 0, 1], shoulderR: [0, 0, 0, 1],
  elbowL: 0, elbowR: 0,
  hipL: [0, 0, 0, 1], hipR: [0, 0, 0, 1],
  spine: [0, 0, 0, 1], neck: [0, 0, 0, 1],
  kneeL: 0, kneeR: 0,
  ankleL: 0, ankleR: 0,
})

