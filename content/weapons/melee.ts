import {
  clamp,
  qAxisAngle,
  qConj,
  qMul,
  qNlerp,
  qRotate,
  vAdd,
  vLen,
  vScale,
  vSub,
  type Ctx,
  type Q4,
  type V3,
  type WielderCtx,
} from '@schizo/engine'
import { CLIPS, type Clip } from '../clips/sample'
import { emptyPose, retargetToDoll } from '../clips/retarget'

/**
 * THE MELEE KIT — the little that is genuinely shared by hand-swung weapons,
 * on the same footing as `kit.ts`'s magazine: **the mechanism is shared and
 * every number in it is not.**
 *
 * What lives here: the swing state machine (a chain of clip segments with a
 * live window in the middle of it), the arc the weapon is pinned along, the
 * swept hit, and the flag vocabulary the holder's pose policy reads. What does
 * not: how long anything takes, how much it hurts, how far it reaches, or which
 * clips a weapon swings — those are the weapon's identity and live in its own
 * folder.
 *
 * ── WHY THE ARC IS THE CLIP, RATHER THAN AN AUTHORED APPROXIMATION OF IT ───
 *
 * A gun's pose is decoration: `fireShot` is aim-true, so the drawn weapon may
 * diverge and only the muzzle has to be honest. **A melee weapon's arc is its
 * hitbox**, so the pin and the drawn body have to agree, and the obvious way to
 * make them agree — author a keyframed arc that looks like the clip and pin a
 * test on the gap — leaves two things that can drift and a tolerance to argue
 * about.
 *
 * So the sim samples the same table the renderer does. `retargetToDoll` is SIM
 * domain (the zombie's swipe already drives its motors from it), and the doll's
 * arm segment lengths are fixed data (`muscle.ts`'s `dollParts`), so the weapon
 * hand's position and the forearm's orientation are both recoverable here —
 * exactly, by the same arithmetic, from the same keys. The weapon rides the
 * forearm; the drawn arm is IK'd to the weapon; the clip drives the drawn body.
 * All three are reading one source and cannot disagree.
 *
 * ── WHAT THAT ASSUMES, STATED ─────────────────────────────────────────────
 *
 * The CANONICAL body. `WielderCtx` carries a position, a yaw and a look, not a
 * morph, so the anchors below are the identity body's. A 1.3× wielder swings on
 * a 1.0× arm's arc, which puts the weapon a few centimetres off where its own
 * hand would be — and the drawn arm still reaches it, because the arm is IK'd
 * to the weapon rather than the other way round. The same assumption the
 * deagle's fixed `AIM_ROOT` already makes; worth revisiting when a sized pawn
 * is playable, not before.
 */

/**
 * The doll's right arm root, in the wielder's yaw frame (muscle.ts `dollParts`).
 *
 * Derived, not typed: `armR` centres at y 0.392 with a 0.33 box, so the shoulder
 * joint is 0.392 + 0.165; `foreArmR` centres at 0.057 with a 0.34 box, putting
 * the elbow at 0.227 — which is 0.557 − 0.33, i.e. the two agree.
 *
 * Exported because it is also the only correct PIVOT for anything that turns a
 * whole arc: rotate about the body's centreline and the weapon swings away from
 * a shoulder that did not move with it, so the arm is asked for reach it does
 * not have. About this point, the shoulder-to-grip distance is invariant.
 */
export const SHOULDER: V3 = [0.26, 0.557, 0]
const UPPER_ARM = 0.33
/**
 * The furthest from that shoulder a pin may put a grip.
 *
 * The rig's arm is 0.33 + 0.25 to the wrist, so a naive ceiling would be 0.58.
 * This is well inside it, and the gap is the DRAWN body: the pin is stated in
 * the yaw frame and the arm hangs off a CHEST that turns ~28° into the swing,
 * which carries the shoulder away from a target the pin cannot see move.
 *
 * Swept against the drawn hand's distance from the haft (`axe-swing-pose`):
 *
 *     REACH_MAX   0.42    0.48    0.54    0.60
 *     off haft    0.066   0.063   0.098   0.134
 *     arm at      0.89    0.90    0.97    0.99   (fraction extended, peak)
 *
 * It was 0.42, swept when three attacks shared one clamp and had to peak in
 * three different places. One arc does not: 0.48 measures BETTER on the hand
 * and buys 0.06 m of forward reach, and only past 0.54 does the arm start
 * locking straight at the top of the swing, which reads as a mannequin.
 *
 * What it leaves, measured on the pinned arc: the head reaches 1.05 m in front
 * of the body centre and crosses from 0.44 m outboard to 0.21 inboard. A
 * zombie's `SWIPE_RANGE` is 1.6 m between CENTRES and its own capsule is r 0.32,
 * so with `EDGE_RADIUS` 0.3 the axe covers a body standing about 1.67 m away —
 * just past the thing biting you rather than level with it.
 */
export const REACH_MAX = 0.48
/**
 * Shoulder→wrist of the identity doll (`dollParts`: upper 0.33 + forearm 0.25).
 * The studio clamps a grip drag to this so a pose session cannot ask the arm
 * for a point it does not have.
 */
export const ARM_TO_WRIST = UPPER_ARM + 0.25
/**
 * The ceiling for a pose that is NOT an arc, which is a different number
 * because the reason for the low one does not apply.
 *
 * `REACH_MAX` is short because the drawn CHEST turns up to 28° into a swing and
 * carries the shoulder away from a target this pin cannot see move. Standing
 * still, the chest does not turn.
 *
 * It is not the arm's full 0.62 either, and that is the second thing this
 * number is for. Swept against the drawn arm's own extension at the settled
 * carry:
 *
 *     REST_REACH   0.50   0.47   0.44
 *     extension    0.95   0.90   0.86
 *     wrist         27°    28°    31°
 *
 * Past 0.55 the elbow locks at 99% — an arm held straight, which reads as a
 * mannequin. 0.47 leaves it the bend a hanging arm has, at a wrist matching
 * the deagle's own low carry (31.5°). It came down from 0.50 when the carry
 * STANCE landed: `SwordIdle`'s shoulder seeds the IK a little further out, so
 * the same clamp bought 0.05 more extension than it used to.
 *
 * Clamping a rest pose to the SWING's number, meanwhile, cost 29% of the arm:
 * the clip puts its hand 0.62 out and 0.42 pulled it to a raised elbow with the
 * hand pushed forward — an axe presented in front of the body instead of
 * hanging beside it, on the pose a player looks at most.
 */
export const REST_REACH_ORIGIN = 0.48
export let REST_REACH = REST_REACH_ORIGIN
/** Imported bindings are read-only; the studio writes through this. */
export function setRestReach(n: number): void {
  REST_REACH = n
}
/**
 * How far down the FOREARM a grip sits.
 *
 * The segment is 0.34 (forearm 0.255 + hand 0.085), which puts shoulder→
 * fingertip at `BODY.armReach` 0.67 exactly. A hand closes around a haft at the
 * middle of the palm rather than at the fingertips, so the socket sits a little
 * short of the end.
 */
const GRIP_ALONG = 0.29

/**
 * WEAPON FRAME ← FOREARM FRAME, and getting this wrong is the difference
 * between an axe and a weathervane.
 *
 * A hafted weapon CONTINUES THE LINE OF THE FOREARM: the haft runs on past the
 * fist the way a sword's blade does, which is why the source animates both with
 * the same arm. So the weapon's +Y (up the haft, toward the head) maps to the
 * forearm's −Y (away from the elbow, out through the hand) — a half turn.
 *
 * The first attempt derived this from the GRIP socket instead
 * (`weaponRot = foreQ ⊗ gripRot⁻¹`, inverting the rig's own hand contract), and
 * it is worth recording why that is wrong rather than merely different. The
 * grip socket is stated in the rig's HAND frame, whose rest against the forearm
 * is not identity — and the doll has no hand at all, so nothing supplies the
 * missing rotation. Taken literally it put the thumb axis on the haft, which
 * meant the haft crossed the arm at a right angle: measured, the edge sat 0.99 m
 * out to the wielder's RIGHT while it was still hanging at rest, and every
 * swing swept a metre wide of anything in front of it.
 *
 * The ROLL about the haft — which face leads — is `MELEE_ROLL` plus each
 * attack's own bounded turn; see both.
 */
/** …and the rake, because a haft crosses a fist at an angle rather than lying
 *  along the bones. Small — enough to read as gripped, not enough to cost the
 *  reach the arc is measured on. */
const HAFT_RAKE = 0.22
/**
 * THE ROLL about the haft — which face leads.
 *
 * A single-bitted axe cannot cut edge-first on both an up-stroke and a
 * down-stroke: the two travel antiparallel (measured dot −0.98), so the face
 * that leads one trails the other, and the rolls that would serve both sit
 * 120–170° apart — a hand re-cranked onto the haft, not a wrist turning over.
 * The shipped answer was to give the roll to the RISING cut and accept that
 * every fall led with the poll (every descending stretch in the bank scored
 * −0.50 to −0.96 at that roll).
 *
 * That was the wrong half to keep (ADR 0089). A hatchet's strikes DESCEND or
 * go across; the rise is a wind-up, never a hit. So the roll is turned a
 * half-turn from the up-cut's: the descending strokes lead with the edge, the
 * rising motion between strikes leads with the poll and hits nothing, and one
 * roll serves every cut. At the carry the edge now faces BACK along the leg
 * rather than forward, which is how a hatchet is carried — edge away from the
 * hand's travel, clear of the thigh.
 *
 * A half-turn is FREE for the wrist, and that is measured rather than hoped:
 * the socket (`HAFT_GRIP_ROT`) is derived from this constant, so the carry's
 * wrist depends only on `carryRollTrim` while the blade direction depends on
 * the sum. Anything that authors a hold ABSOLUTELY rather than off `clipArc` —
 * the guard, the cocked stance — carries its own compensating roll, or a
 * half-turn here is a half-turn of wrist there. See `GUARD_ROLL`.
 *
 * Swept, not reasoned: `site/test/axe-arc-survey.test.ts` scores the
 * alignment between the cutting face and the head's own direction of travel
 * over every live tick, signed, because the head has one bit — and the edge
 * gate in `sweepEdge` below is that same test applied per hit rather than per
 * clip, so a stroke that leads with the poll registers as the blunt hit it is.
 */
export const MELEE_ROLL = -2.5 + Math.PI

const foreToWeapon = (roll: number): Q4 =>
  qMul(qAxisAngle([1, 0, 0], Math.PI - HAFT_RAKE), qAxisAngle([0, 1, 0], roll))

/**
 * The grip socket a hafted weapon declares (`WieldSpec.gripRot`), DERIVED from
 * the rotation the pin uses rather than authored beside it.
 *
 * The rig conforms the palm to `weaponRot ⊗ gripRot` and the pin puts the
 * weapon at `foreQ ⊗ foreToWeapon(MELEE_ROLL)`, so the inverse is the socket
 * that makes the two compose back to the forearm — a hand holding something
 * rather than being cranked onto it.
 *
 * Authored independently of the pin once, and the measurement is worth keeping
 * because the failure is invisible to a type and to any test that only looks at
 * positions: the conform was asked for a **133° wrist offset**, which the cone
 * then clamped into a visibly wrung hold on every frame including standing
 * still. Deriving it is what makes the socket and the pin one fact.
 *
 * Two plausible corrections were then tried and BOTH measured worse — folding
 * in the hand bone's own 90° rest offset (99°) and folding in its conjugate
 * (116°) — before a sweep put it back here. The algebra says the rest offset
 * belongs; the rig disagrees, because IK matches POSITION and not roll, so the
 * drawn forearm's twist is not the clip's and the constant that would cancel it
 * does not exist. Swept, not reasoned, for the third time in this file.
 */
export const HAFT_GRIP_ROT: Q4 = qConj(foreToWeapon(MELEE_ROLL))

/**
 * A rigid turn of a whole POSE about a pivot — what an arm ROOT does to
 * everything hanging off it.
 *
 * Extracted because there are now two of them and they must not drift: the
 * swing's chest yaw and the charge's shoulder lift are the same operation
 * about the same pivot, differing only in axis. Doing it by hand a second time
 * is how one of them ends up pivoting on the centreline again, which is the
 * mistake this file has already made once — see `SHOULDER`.
 */
export const turnAbout = (
  p: { pos: V3; rot: Q4 },
  pivot: V3,
  axis: V3,
  angle: number,
): { pos: V3; rot: Q4 } => {
  if (angle === 0) return p
  const q = qAxisAngle(axis, angle)
  return { pos: vAdd(pivot, qRotate(q, vSub(p.pos, pivot))), rot: qMul(q, p.rot) }
}

/**
 * The flags a melee weapon streams on its own `animFlags`, and the ONE
 * vocabulary both ends of the pose channel read (ADR 0074).
 *
 * `SWING` is the level the framework itself acts on — the weapon names it as
 * `WieldSpec.swingFlag` and the rig eases `PoseClipCtx.swing` off it.
 * `GUARD` / `DOWN` are the weapon's own: the body poses a block from `GUARD`,
 * and `DOWN` is how it tells the down-clip from the up-clip on a replica.
 * Both have readers, so both stay (an unread bit is a bit that rots).
 */
export const MeleeFlags = {
  /** A swing is running — wind-up, strike and recovery alike. */
  SWING: 1 << 0,
  /** The weapon is up in a block. Not exclusive with `SWING`: a held RMB
   *  during a blow is how the arm is already waiting when the blow ends. */
  GUARD: 1 << 1,
  /** The running swing is the QUICK cut (the descending clip). Kept under its
   *  historical name — it used to mean "launched from the block" — because
   *  the pose lanes and the wire read the bit, not the word. */
  DOWN: 1 << 2,
  /** The running swing is the poll BASH from the guard (ADR 0089): blunt, a
   *  shove, dressed by the guard's own body rather than a swing clip. */
  BASH: 1 << 6,
} as const

/** The bits a melee weapon publishes to its holder's pose policy
 *  (`WieldSpec.stanceMask`). `SWING` is not among them — the framework eases
 *  that one itself into `PoseClipCtx.swing`. */
/**
 * THE CHARGE, quantised into bits 3–5 of that same byte.
 *
 * It rides the flags rather than a new stream because it is exactly what the
 * flags already are: replicated render-and-placement intent, never hashed, and
 * `animFlags` is a **u8 on the wire** (`net/state.ts`, `u8Field('flags')`) with
 * five bits spare here. Spare HERE and not in general — a wieldable's word is
 * private to its own script, because `wieldPairs()` skips entities that have a
 * `wieldable` when it scans for `AnimFlags.WIELD`. Without that skip bit 1
 * would mean WIELD and GUARD at once.
 *
 * Three bits is eight rests over a 1.15 rad lift — 8° apart, finer than the
 * eased hold moves in one tick — so quantising costs the look nothing and buys
 * a replica that raises its arm to the same height the holder did.
 */
const CHARGE_SHIFT = 3
const CHARGE_STEPS = 7
const CHARGE_MASK = 0b111 << CHARGE_SHIFT

/** Pack a 0…1 charge into those bits. Internal: `meleeFlags` is the only
 *  caller, because a weapon should never be assembling this word by hand. */
const chargeBits = (charge: number): number =>
  (Math.round(clamp(charge, 0, 1) * CHARGE_STEPS) << CHARGE_SHIFT) & CHARGE_MASK

/** …and read it back, on the holder and on a replica alike. */
export const chargeOf = (flags: number): number =>
  ((flags & CHARGE_MASK) >>> CHARGE_SHIFT) / CHARGE_STEPS

/**
 * THE SLOTS A POSE EDIT CAN BELONG TO.
 *
 * A weapon is not in one pose, it is in one of SEVERAL, and an adjustment that
 * is right for the carry is wrong for the swing. This is the list, and it is
 * deliberately the same granularity as the constants that own each one
 * (docs/studio.md's "which constants own the edit" table) — a finer split would
 * emit numbers with nowhere to go, and a coarser one would emit numbers that
 * are right for half the poses they cover.
 */
export type MeleeSlot = 'carry' | 'charge' | 'guard' | 'strike'

/**
 * …and the ONE place that decides which. Read off the replicated flags rather
 * than any script state, so the body's pose lane and the studio's editor
 * cannot disagree about which pose is on screen — they are looking at the same
 * word, and a slot the two computed separately is a slot that drifts.
 *
 * `swinging` is separate because `SWING` is not in `MELEE_STANCE_MASK` (the
 * framework eases that one into its own weight), so a pose lane holds it as a
 * number and this cannot read it out of the stance.
 *
 * There is no `chop` slot. The attack from the block is the down clip blended
 * off the guard still — not a second authored strike to pose.
 */
export const meleeSlot = (stance: number, swinging: boolean): MeleeSlot =>
  swinging ? 'strike'
  : (stance & MeleeFlags.GUARD) !== 0 ? 'guard'
  : chargeOf(stance) > 0 ? 'charge'
  : 'carry'

/**
 * The charge is in the STANCE mask, so a body pose can read how far the arm is
 * raised without the framework learning what a charge is: `stanceMask` is a
 * plain mask over `animFlags` and the rig hands the masked word straight to
 * `PoseClipCtx.stance`.
 */
export const MELEE_STANCE_MASK = MeleeFlags.GUARD | MeleeFlags.DOWN | MeleeFlags.BASH | CHARGE_MASK

/**
 * A quaternion from three orthonormal axes stated in the parent frame — the
 * weapon's +X, +Y (up the haft) and +Z (out of the poll). What an AUTHORED arc
 * key gives is the haft's direction and the edge's, and this is how those two
 * directions become an orientation without an authored roll to argue about.
 * Standard rotation-matrix → quaternion; `Math.sqrt` only, so it is exact.
 */
export const qFromAxes = (x: V3, y: V3, z: V3): Q4 => {
  const m00 = x[0], m10 = x[1], m20 = x[2]
  const m01 = y[0], m11 = y[1], m21 = y[2]
  const m02 = z[0], m12 = z[1], m22 = z[2]
  const tr = m00 + m11 + m22
  let q: Q4
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s]
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s]
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s]
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s]
  }
  return q
}

const unit = (v: V3): V3 => {
  const l = vLen(v)
  return l > 1e-9 ? vScale(v, 1 / l) : [0, 1, 0]
}

/**
 * ONE KEY OF AN AUTHORED ARC — where the palm is and which way the haft and the
 * edge point, in the wielder's yaw frame (ADR 0089).
 *
 * The bank has no hatchet clip: every stroke in it is a sword's, and the
 * corrections that made a sword clip's head point where it travelled stacked
 * five deep. A hatchet's arcs are stated here as hatchet arcs — six or seven
 * keys per strike — and the body underneath is still dressed by the clip
 * chosen for the BODY. The pin walks these exactly as it walks a clip, so the
 * arc is still sim truth, still deterministic, still interruptible.
 *
 * `edge` is what makes "the blade leads" a property you author rather than one
 * you tune for: `arcPose` builds the weapon's orientation FROM the haft and the
 * edge, so a key whose edge points along the head's travel is a key the edge
 * gate below will pass. The survey scores it; the test pins it.
 */
export interface ArcKey {
  /** Fraction of the strike's ticks, 0…1, ascending. */
  at: number
  palm: V3
  haft: V3
  edge: V3
}

/** The orientation an arc key describes: +Y up the haft, −Z out of the bit. */
export const keyRot = (k: { haft: V3; edge: V3 }): Q4 => {
  const y = unit(k.haft)
  // The edge is authored freely; only its component across the haft can be
  // an edge direction, so it is made perpendicular here.
  const d = k.edge[0] * y[0] + k.edge[1] * y[1] + k.edge[2] * y[2]
  const e = unit([k.edge[0] - y[0] * d, k.edge[1] - y[1] * d, k.edge[2] - y[2] * d])
  const z: V3 = [-e[0], -e[1], -e[2]]
  const x: V3 = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]]
  return qFromAxes(x, y, z)
}

/** A still from one key: the weapon's origin placed so `grip` lands on the palm. */
export const keyPose = (k: ArcKey, grip: V3, reach = REACH_MAX): { pos: V3; rot: Q4 } => {
  const rot = keyRot(k)
  let palm = k.palm
  const out = vSub(palm, SHOULDER)
  const d = vLen(out)
  if (d > reach) palm = vAdd(SHOULDER, vScale(out, reach / d))
  return { pos: vSub(palm, qRotate(rot, grip)), rot }
}

/** The palm an arc key asks for, clamped to the arm (`keyPose`'s rule). */
const keyPalm = (k: ArcKey, grip: V3, reach: number): V3 => {
  const p = keyPose(k, grip, reach)
  return vAdd(p.pos, qRotate(p.rot, grip))
}

/**
 * Where an authored arc puts the weapon at fraction `u` of its strike.
 *
 * The palm rides a Hermite spline THROUGH the keys — a Catmull-Rom whose
 * tangents come from the neighbours on either side, scaled by the keys' own
 * spacing in `at`, and pinned to ZERO at the first and last key so the stroke
 * leaves its still and arrives at its finish at rest. Easing each segment on
 * its own was measured and thrown out: it brought the head to a dead stop AT
 * every interior key, which for a strike key is a chop that pauses on the
 * skin before it bites. The authored timing is still which keys are close
 * together in `at` — a short segment is a fast one — but the speed now peaks
 * where the keys are dense rather than between each pair.
 *
 * The orientation nlerps segment by segment on the same parameter. The reach
 * is clamped to what the arm has (`REACH_MAX`), for `clipArc`'s reason: a
 * pin may ask for anything, an IK solver asked for the impossible folds.
 */
export function arcPose(keys: readonly ArcKey[], u: number, grip: V3, reach = REACH_MAX): { pos: V3; rot: Q4 } {
  const n = keys.length
  if (n === 0) return { pos: [0, 0, 0], rot: [0, 0, 0, 1] }
  if (u <= keys[0]!.at) return keyPose(keys[0]!, grip, reach)
  const last = keys[n - 1]!
  if (u >= last.at) return keyPose(last, grip, reach)
  for (let i = 1; i < n; i++) {
    const b = keys[i]!
    if (u <= b.at) {
      const a = keys[i - 1]!
      const span = b.at - a.at
      const s = span > 1e-9 ? (u - a.at) / span : 1
      const A = keyPose(a, grip, reach)
      const B = keyPose(b, grip, reach)
      const pa = vAdd(A.pos, qRotate(A.rot, grip))
      const pb = vAdd(B.pos, qRotate(B.rot, grip))
      // Tangents: the central difference of the neighbours' palms over their
      // spacing, zero at either end of the arc. Scaled by this segment's own
      // span so the Hermite basis sees them in its own unit parameter.
      const tangent = (j: number): V3 => {
        if (j <= 0 || j >= n - 1) return [0, 0, 0]
        const prev = keyPalm(keys[j - 1]!, grip, reach)
        const next = keyPalm(keys[j + 1]!, grip, reach)
        const dt = keys[j + 1]!.at - keys[j - 1]!.at
        return dt > 1e-9 ? vScale(vSub(next, prev), span / dt) : [0, 0, 0]
      }
      const ma = tangent(i - 1)
      const mb = tangent(i)
      const s2 = s * s
      const s3 = s2 * s
      const h00 = 2 * s3 - 3 * s2 + 1
      const h10 = s3 - 2 * s2 + s
      const h01 = -2 * s3 + 3 * s2
      const h11 = s3 - s2
      let palm: V3 = [
        h00 * pa[0] + h10 * ma[0] + h01 * pb[0] + h11 * mb[0],
        h00 * pa[1] + h10 * ma[1] + h01 * pb[1] + h11 * mb[1],
        h00 * pa[2] + h10 * ma[2] + h01 * pb[2] + h11 * mb[2],
      ]
      // A spline may overshoot the arm between two keys that did not.
      const out = vSub(palm, SHOULDER)
      const d = vLen(out)
      if (d > reach) palm = vAdd(SHOULDER, vScale(out, reach / d))
      // Re-derive the origin from the blended orientation, so the hand stays
      // on the haft through the blend rather than the origin drifting off it.
      const rot = qNlerp(A.rot, B.rot, s)
      return { pos: vSub(palm, qRotate(rot, grip)), rot }
    }
  }
  return keyPose(last, grip, reach)
}

/**
 * A SEGMENT — which slice of which clip, and the one shape a swing is made of.
 *
 * Every clip in this bank is longer than the blow inside it, so a span is not
 * a convenience: `SwordAttack` runs 1.5 s of which the cleave is 0.12, and
 * holds a cocked pose almost that long again in the middle. Played whole,
 * those frames land inside the game's timing — which is how a heavy once spent
 * ten ticks of its live window on a head that had stopped moving.
 */
export interface MeleeSeg {
  clip: Clip
  /** Where in the clip the segment starts. May wrap past 1 for a clip that
   *  closes its own loop. */
  from: number
  /** How much of the clip it traverses (default 1). */
  span: number
}

/**
 * ONE STRIKE, and the whole of it.
 *
 * It used to carry a CHAIN — `next`, `chainFrom`, a queued follow-up, a per-
 * attack blade roll, and a kind published on the wire so the body could tell
 * three swings apart. Three mediocre attacks is worse than one good one, and
 * the chain was most of this file's weight; it is gone until a second strike
 * earns it back.
 *
 * It also used to carry a RECOVERY segment — the source's own `…Rec` clip,
 * spliced on at the seam the animator authored. That is gone too, and this one
 * was measured rather than judged: the seam is 0.02 m for the HAND, but the
 * recovery's opening frames twist the forearm somewhere the drawn arm cannot
 * follow, and the wrist conform pinned at its cone for four ticks with the
 * drawn hand 0.29 m off the haft. Blending home from the swing's last frame
 * instead reads the same, measures 0.07, and is a segment less to keep.
 */
export interface Strike extends MeleeSeg {
  /**
   * An AUTHORED arc (ADR 0089). When present the pin walks these keys instead
   * of the clip segment, and the clip is what dresses the BODY. Absent, the
   * arc is the clip's, as it always was.
   */
  arc?: readonly ArcKey[]
  /**
   * What a hit that is NOT edge-first is worth: the poll, the flat, a stroke
   * whose edge trails its travel. A hammer blow — impulse over damage. Absent,
   * a blunt contact registers nothing (a haft is not a weapon).
   */
  blunt?: { damage: number; impulse: number; hitKind: string }
  /** Ticks the pin STOPS on a cut that lands — pinned in the body while the
   *  torso keeps turning (ADR 0089's pin-and-drag hit-stop). 0 = none. */
  stop?: number
  /** Ticks the attack plays over — the game's timing, not the clip's. */
  ticks: number
  /** Ticks INTO the attack over which the edge is live. */
  hitFrom: number
  hitTo: number
  /**
   * Where the pin is pulled before the clip's own acceleration, in the yaw
   * frame — the anticipation, on a hump that opens and closes at zero.
   *
   * The opener draws back and down out of a hanging carry. Zero (or omitted)
   * on a strike that is the clip — the attack from the block has no wind-up.
   */
  windPull: V3
  /**
   * …and how long it takes, in ticks (default: up to `hitFrom`).
   */
  windTicks?: number
  /**
   * How far the head is tipped toward the stroke's own direction, in radians
   * about the wielder's lateral axis, applied ABOUT THE GRIP so the hand stays
   * where the arm put it and only the axe turns.
   *
   * The weapon rides the forearm, and a forearm at the START of a stroke is
   * still oriented by the pose the stroke is leaving. Measured, the up-cut
   * carries its head pointing DOWN (haft y −0.77) through the first third of
   * its live window while travelling up. This is the catch-up: full at the
   * first live tick, gone by the last, because by then the clip's own forearm
   * has rotated into the stroke.
   */
  leadPitch?: number
  /** Ticks the pin takes to reach this arc from wherever the weapon was, and to
   *  settle back on the rest pose when it ends. The opener starts on the carry
   *  (almost no gap); the attack from the block starts on the guard still. */
  blendIn: number
  blendOut: number
  damage: number
  impulse: number
  /** The one-shot id this attack announces (audio, and the view's own beat). */
  action: number
  /** `HitEvent.kind` — the reaction machinery's vocabulary. */
  hitKind: string
}

export interface SwingState {
  /** Ticks elapsed in the running swing; -1 when nothing is running. */
  t: number
  /** Entity ids already struck by THIS swing — one target, one hit, however
   *  many ticks the window stays open. */
  hits: number[]
  /** Last tick's tracer points (edge points, then the poll), so each sweeps
   *  the segment it actually travelled. Meaningless until `tracersSeen`. */
  prevTracers: V3[]
  tracersSeen: boolean
  /** Ticks left of a hit-stop — the pin holds where the edge landed. */
  stop: number
}

export const swingState = (): SwingState => ({
  t: -1,
  hits: [],
  prevTracers: [],
  tracersSeen: false,
  stop: 0,
})

/**
 * THE CUTTING GEOMETRY of a hafted weapon, in its own frame (ADR 0089).
 *
 * Points along the edge, heel to toe, each swept as its own tracer the way
 * Chivalry traces a blade at ten points; the poll, swept too and always blunt;
 * the direction the bit faces; and the ball each tracer asks the broadphase
 * with — the steel's own thickness plus a little, no longer the whole head's.
 */
export interface EdgeGeom {
  edge: readonly V3[]
  poll: V3
  edgeNormal: V3
  radius: number
}

/**
 * THE EDGE GATE: a contact CUTS only when the bit faces within this of the
 * direction it is travelling — cos 55°. Wider and a flat slap counts as a cut;
 * narrower and an honest diagonal chop, whose edge trails its travel by the
 * rake of the haft, starts registering as a hammer blow. No mainstream game
 * checks this at all (Chivalry 2 has no weapon-part factor); the physics
 * fencing games do, and it is the rule that makes "the blade is what hit"
 * true by construction rather than by tuning.
 */
export const EDGE_GATE = 0.57

/** What one tracer found this tick, per target — kept per call so an edge
 *  point reaching a body after the poll did upgrades the hit to a cut. */
interface Contact {
  cut: boolean
  at: V3
  dir: V3
  ref: { entityId: number; part: string }
  hittable: boolean
  dynamic: boolean
  body: { applyImpulseAt(imp: V3, p: V3): void; position(): V3; boundRadius(): number }
}
const contacts = new Map<number, Contact>()

/**
 * THE SWEPT EDGE (docs/melee.md §5, rewritten for ADR 0089).
 *
 * Every tracer point is swept from where it was last tick to where it is now,
 * sub-stepped so no step exceeds the ball, and each step asks the collider
 * question directly (`nearby`, SORTED BY BODY ID — every replica iterates the
 * same threats in the same order). A contact's kind is decided by which point
 * made it and which way the edge was facing: an edge point whose outward
 * normal is within `EDGE_GATE` of its own velocity is a CUT; anything else —
 * the poll, an edge that trailed its travel — is BLUNT, with the strike's
 * blunt profile, or nothing at all if the strike has none.
 *
 * The contact POINT is projected onto the target's bounding sphere along the
 * line to its centre, so what the reaction and the bleed hang off is on the
 * skin rather than a tracer sample floating a ball-width out. The struck PART
 * is then found by the target's own narrow phase (ADR 0069) from that point
 * and the edge's direction — which, for a chop, is a ray down through the
 * part the edge went into.
 *
 * Routing is `fireShot`'s, deliberately: `hittable()` targets take the
 * sequenced hit op so their own authority reacts, plain dynamics take the
 * impulse directly. One rule for what a landed blow does, whoever landed it.
 */
export function sweepEdge(
  ctx: Ctx,
  w: WielderCtx,
  st: SwingState,
  pose: { pos: V3; rot: Q4 },
  geom: EdgeGeom,
  a: Strike,
  scale: { damage: number; impulse: number } = { damage: 1, impulse: 1 },
): { hit: 0 | 1 | 2; cut: boolean; point: V3; dir: V3; ref: number; surface?: string } {
  const n = geom.edge.length
  const worldNormal = qRotate(pose.rot, geom.edgeNormal)
  contacts.clear()
  for (let i = 0; i <= n; i++) {
    const local = i < n ? geom.edge[i]! : geom.poll
    const now = vAdd(pose.pos, qRotate(pose.rot, local))
    const from = st.tracersSeen && st.prevTracers[i] ? st.prevTracers[i]! : now
    const seg = vSub(now, from)
    const span = vLen(seg)
    const dir = span > 1e-4 ? vScale(seg, 1 / span) : w.fwd
    const isEdge = i < n
    const cut = isEdge && worldNormal[0] * dir[0] + worldNormal[1] * dir[1] + worldNormal[2] * dir[2] > EDGE_GATE
    const steps = Math.max(1, Math.ceil(span / Math.max(0.04, geom.radius * 0.8)))
    for (let s = 1; s <= steps; s++) {
      const at = vAdd(from, vScale(seg, s / steps))
      for (const nb of ctx.nearby(at, geom.radius)) {
        const id = nb.ref.entityId
        // The wielder's own capsule and doll parts are inside every arc it
        // swings; `nearby` excludes only the WEAPON's bodies.
        if (id === w.wielder) continue
        if (st.hits.includes(id)) continue
        const prev = contacts.get(id)
        if (prev && (prev.cut || !cut)) continue
        contacts.set(id, {
          cut, at, dir, ref: nb.ref, hittable: nb.body.hittable(), dynamic: nb.body.isDynamic(), body: nb.body,
        })
      }
    }
    if (!st.prevTracers[i]) st.prevTracers[i] = [now[0], now[1], now[2]]
    else { st.prevTracers[i]![0] = now[0]; st.prevTracers[i]![1] = now[1]; st.prevTracers[i]![2] = now[2] }
  }
  st.tracersSeen = true

  let best: { hit: 0 | 1 | 2; cut: boolean; point: V3; dir: V3; ref: number; surface?: string } = {
    hit: 0, cut: false, point: vAdd(pose.pos, qRotate(pose.rot, geom.edge[0] ?? geom.poll)), dir: w.fwd, ref: -1,
  }
  for (const [id, c] of contacts) {
    const profile = c.cut ? { damage: a.damage, impulse: a.impulse, hitKind: a.hitKind } : a.blunt
    if (!profile) continue // a haft, a flat slap with nothing behind it
    st.hits.push(id)
    // Onto the skin: from the tracer sample toward the target's centre by
    // however far outside its bounding sphere the sample sits.
    let point = c.at
    const centre = c.body.position()
    const r = c.body.boundRadius()
    const toC = vSub(centre, c.at)
    const L = vLen(toC)
    if (r > 0 && L > r) point = vAdd(c.at, vScale(toC, (L - r) / L))
    const damage = Math.round(profile.damage * scale.damage)
    const impulse = profile.impulse * scale.impulse
    if (c.hittable) {
      ctx.requestHit(c.ref, { point, dir: c.dir, amount: damage, impulse, kind: profile.hitKind, source: w.wielder })
      // Flesh outranks a surface hit in the record, and a cut outranks a blunt
      // one: a swing that catches a wall and a body should report the body.
      if (best.hit < 2 || (c.cut && !best.cut)) best = { hit: 2, cut: c.cut, point, dir: c.dir, ref: id }
    } else {
      if (c.dynamic) c.body.applyImpulseAt(vScale(c.dir, impulse), point)
      if (best.hit < 1) best = { hit: 1, cut: c.cut, point, dir: c.dir, ref: id }
    }
  }
  return best
}

/**
 * Where the swing is at tick `t`: which clip, and how far through it.
 *
 * Past the attack's own length this is the recovery, which is the splice the
 * two-part shape exists for.
 */
export function swingAt(a: Strike, t: number): { clip: Clip; p: number } {
  const p = a.from + a.span * Math.min(1, Math.max(0, t / a.ticks))
  // Wrapped only where it has to be — a span that ENDS on the clip's last frame
  // is p 1, and `p - floor(p)` sends that to 0, i.e. the pin would snap back to
  // the clip's first frame on the final tick.
  const w = p % 1
  return { clip: a.clip, p: w === 0 && p > 0 ? 1 : w }
}

/** Scratch — this runs per tick on one held weapon, and the retarget already
 *  makes small temporaries; a fresh Pose per tick on top of that is the one
 *  allocation worth not making. */
const pose = emptyPose()

/**
 * Where the weapon sits at normalised time `p` of `clip`, in the wielder's YAW
 * frame — the whole arc, position and orientation, FK'd off the same keys the
 * drawn body is about to be posed from.
 *
 * The orientation is the forearm's, carried by `foreToWeapon` — see there for
 * why it is NOT derived from the weapon's grip socket (the obvious move, and
 * the wrong one) and why the roll is one number rather than one per attack.
 *
 * `grip` is load-bearing for the POSITION: the pin sets the weapon's ORIGIN,
 * and the origin is wherever it has to be for the grip socket to land in the
 * hand.
 */
export function clipArc(
  clip: Clip,
  p: number,
  grip: V3,
  opts?: { roll?: number; reach?: number },
): { pos: V3; rot: Q4 } {
  retargetToDoll(clip, p, pose, false)
  /**
   * FROM A FIXED SHOULDER, and NOT from one the clip's spine has rotated.
   *
   * The first version carried the shoulder on the clip's own torso turn, on the
   * reasoning that an authored torso is most of where a swing's power reads
   * from. It is — but it is the DRAWN body's torso that has to carry it, and
   * this pin cannot see the drawn body. Applying it here as well double-counts:
   * the target swings out on the clip's spine while the drawn shoulder swings
   * out on the rendered one, and the two do not agree, because the drawn spine
   * is eased, banded, split across two bones and blended over a generated pose.
   *
   * Measured on the shipped arc, that divergence put the grip **0.93 m from the
   * drawn shoulder against a 0.58 m arm** at the peak of the opener — so the
   * IK could not reach it, gave up, and folded the arm to 0.39 of its length
   * while the axe carried on through the air beside a hand that was no longer
   * holding it.
   *
   * So the pin states the arc in the WIELDER'S YAW FRAME, which is the frame it
   * actually lives in, and the drawn torso's rotation is expression layered on
   * top rather than a term in the geometry.
   */
  const armQ = pose.shoulderR as Q4
  const foreQ = qMul(armQ, qAxisAngle([1, 0, 0], pose.elbowR as number))
  let hand = vAdd(
    vAdd(SHOULDER, qRotate(armQ, [0, -UPPER_ARM, 0])),
    qRotate(foreQ, [0, -GRIP_ALONG, 0]),
  )
  // …and never further out than the arm can go. A pin is free to ask for
  // anything; an IK solver is not, and what it does when asked for the
  // impossible is not "reach as far as it can" — it is whatever falls out of
  // the solve, which measured as a fully folded arm. Clamping the ASK is what
  // keeps the drawn hand on the haft, and it costs a couple of centimetres at
  // the very peak of the biggest swing.
  const reach = opts?.reach ?? REACH_MAX
  const out = vSub(hand, SHOULDER)
  const d = vLen(out)
  if (d > reach) hand = vAdd(SHOULDER, vScale(out, reach / d))
  const rot = qMul(foreQ, foreToWeapon(opts?.roll ?? MELEE_ROLL))
  // The PIN sets the weapon's origin, and `grip` is where the palm meets it —
  // so the origin is the hand minus wherever the grip sits on the body.
  return { pos: vSub(hand, qRotate(rot, grip)), rot }
}

/** Advance the tracers without testing — outside the live window the edge is
 *  still moving, and the next window has to sweep from where it really is. */
export function trackEdge(st: SwingState, pose: { pos: V3; rot: Q4 }, geom: EdgeGeom): void {
  const n = geom.edge.length
  for (let i = 0; i <= n; i++) {
    const now = vAdd(pose.pos, qRotate(pose.rot, i < n ? geom.edge[i]! : geom.poll))
    if (!st.prevTracers[i]) st.prevTracers[i] = [now[0], now[1], now[2]]
    else { st.prevTracers[i]![0] = now[0]; st.prevTracers[i]![1] = now[1]; st.prevTracers[i]![2] = now[2] }
  }
  st.tracersSeen = true
}

/** The flags word a melee weapon streams each tick — one definition, so two
 *  weapons cannot publish the same facts differently. */
export const meleeFlags = (
  st: SwingState,
  guard: boolean,
  down: boolean,
  charge = 0,
  bash = false,
): number =>
  (st.t >= 0 ? MeleeFlags.SWING : 0) |
  (guard ? MeleeFlags.GUARD : 0) |
  (st.t >= 0 && down ? MeleeFlags.DOWN : 0) |
  (st.t >= 0 && bash ? MeleeFlags.BASH : 0) |
  chargeBits(charge)

/** The clips this kit's weapons swing. Named here rather than reached for by
 *  string in each weapon, so a missing bake fails in one place. */
export const MELEE_CLIPS = {
  /**
   * THE CARRY STANCE — how a body stands when it is holding something it swings.
   *
   * Measured (§1): both hands down and out, legs 6°, spine 1°. That looks like
   * nothing and it is exactly the right nothing — a stance that moves the legs
   * would fight the stride and the foot IK, and what this clip actually
   * supplies is the OFF arm, set down and away instead of swinging with the
   * idle. The lead arm never sees it: the wield IK owns that one.
   */
  idle: CLIPS.swordIdle!,
  guard: CLIPS.defend!,
} as const

/**
 * THE SWING, and the one place the weapon's pin and its holder's pose both
 * read it from.
 *
 * ── THE CARRY IS FRAME 0 OF THE SWING ─────────────────────────────────────
 *
 * The rest pose is not authored beside the strike any more, it IS the strike's
 * own first frame — and the whole melee set agrees on what that frame is.
 * Measured, the haft at p 0 hangs along (0.37, −0.77, −0.52) for
 * `SwordRegularA`, (0.39, −0.76, −0.52) for `SwordAttack` and (0.39, −0.77,
 * −0.50) for `SwordIdle`: down, forward, a little outboard. The animator drew
 * one carry and opened every attack from it.
 *
 * Three problems stop existing rather than get solved: the first tick of a
 * swing is the last tick of standing still, so the handover cannot drift and
 * needs no blend; there is no second orientation to keep in step; and the pose
 * cannot be optimised away from what was drawn — which is exactly how the
 * carry this replaces came to present the axe forward like a rifle. It scored
 * 5.8° of wrist and looked wrong, because the metric was never the thing
 * anybody wanted.
 *
 * ── WHY THIS CLIP AND NOT `SwordAttack` ───────────────────────────────────
 *
 * `SwordAttack` was the obvious pick: 1.5 s, opens and closes on the carry,
 * and its own strike frame is authored. It cannot be used, and the reason is
 * one number. Its head never comes closer than **0.65 m to the centreline**,
 * at any p — at its furthest-forward frame it is still 0.80 m out to the
 * wielder's right. The edge reaches a target centre 0.62 m away (`EDGE_RADIUS`
 * 0.3 plus a zombie's 0.32 capsule), so a body standing where the player is
 * LOOKING is never touched by it. It is a wide outboard flourish.
 *
 * `SwordRegularA` opens from the same frame and crosses to −0.15, passing 0.39
 * m off the centreline at 0.98 m of reach. Same carry, and it lands.
 *
 * `SwordRegularA`, whole: from the carry, wind in low and right, then a rising
 * cleave forward and across. Live is p 0.44…0.68, where the head crosses from
 * 0.63 to 0.98 m in front of the body at up to 18 m/s.
 *
 * It lives here rather than in the weapon's folder because the holder's pose
 * policy needs the same numbers and content may not import another entity's
 * folder (P1). A category kit is the answer to that; a second copy is not.
 */
export const MELEE_SWING: MeleeSeg = { clip: CLIPS.swordRegularA!, from: 0, span: 1 }

/**
 * THE QUICK CUT — the down clip, edge first (ADR 0089).
 *
 * `SwordRegularARec` p 0.30…0.80 is a fall: 0.97 m from high-centre to
 * low-right, coming IN 0.27 m as it drops, landing within 0.03 m of the carry
 * and turning its haft from pointing up to pointing down. It used to be the
 * attack FROM the block, played poll-first because the roll belonged to the
 * up-cut. With the roll turned it is the hatchet's quick chop from the carry:
 * the walk from the hanging carry up to its high opening (`blendIn`) IS the
 * wind-up, and the fall is the attack.
 */
export const MELEE_DOWN: MeleeSeg = { clip: CLIPS.swordRegularARec!, from: 0.3, span: 0.5 }

/**
 * THE BODY UNDER THE OVERHEAD — `TreeChoppingLoop`, whose head path was
 * rejected (it is an axe buried in a stump) and whose BODY is exactly a
 * chopper's: spine 57°, legs 29°, closing its own loop. The strike lands at
 * p 0.15, so the raise before it wraps from 0.80 through 1.0; the segment is
 * stated past 1 and the sampler wraps. The pin does not walk this — the
 * overhead's arc is authored — so its buried head costs nothing.
 */
export const MELEE_CHOP_BODY: MeleeSeg = { clip: CLIPS.treeChoppingLoop!, from: 0.8, span: 0.4 }
/** …and the same loop's raised frame, held: the cocked stance's body. */
export const MELEE_COCKED_P = 0.92
