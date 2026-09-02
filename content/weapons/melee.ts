import {
  clamp,
  qAxisAngle,
  qConj,
  qMul,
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
 * …and never CLOSER than the arm can fold, for the same reason from the
 * other side (ADR 0090). `MeleeHook` opens with the fist 0.31 m from the
 * shoulder — a punch does — and the drawn arm, asked for that, put its hand
 * 0.30 m off the haft: not folded, WIDE, the solve's pitch/roll split going
 * wrong inside ~0.33 m. Measured against the drawn shoulder, which the
 * chest carries up to 0.16 m from the nominal one the pin is stated
 * against, so the floor is set with room. 0.40 costs the hook's opening
 * nine centimetres of fist-to-chest that nobody can see.
 */
export const REACH_MIN = 0.4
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
 * the same clamp bought 0.05 more extension than it used to — and from 0.48
 * to 0.46 when the grip became the chop's (ADR 0093): the socket turned, the
 * palm pivot turned with it, and the same ask measured 0.96 of the arm at
 * the drawn body against the 0.95 the test allows. 0.46 measures 0.92.
 *
 * Clamping a rest pose to the SWING's number, meanwhile, cost 29% of the arm:
 * the clip puts its hand 0.62 out and 0.42 pulled it to a raised elbow with the
 * hand pushed forward — an axe presented in front of the body instead of
 * hanging beside it, on the pose a player looks at most.
 */
export const REST_REACH_ORIGIN = 0.46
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
/**
 * …and THE RAKE: how far the haft crosses the fist rather than lying along
 * the forearm (ADR 0093).
 *
 * It was 0.22 — "enough to read as gripped, not enough to cost the reach the
 * arc is measured on" — which is a sword's grip: the blade continues the
 * forearm, and the point goes where the arm points. The source clips are
 * sword clips, so that is also what they animate. An axe is not held that
 * way. A hafted weapon hangs across the fist like a hammer, and at the end
 * of a swing the head is out AHEAD of the hand along its own arc with the
 * bit facing the thing it is about to hit; along the forearm, the haft
 * points AT the target and the bit faces the floor beside it. Watched at
 * the quick cut's impact frame: an arm straight out, the axe continuing it
 * like a pointer, the blade hanging under the head — reported as "hitting
 * with the wrong side of the axe head", and it was.
 *
 * Swept on the chop (`MELEE_DOWN`), against how squarely the bit faces a
 * zombie's chest at 1.2 m across the live window and the sim's own edge
 * gate, each at its best roll:
 *
 *     rake         0.22   0.35   0.50   0.65   0.80   1.00
 *     bit·target   0.50   0.64   0.79   0.87   0.90   0.87
 *     edge gate    0.97   0.96   0.93   0.91   0.88   0.83
 *     head lead   +0.13  +0.07   0.00  −0.07  −0.14  −0.22
 *
 * 0.50 is where the blade squarely faces what it is chopping while the
 * head still leads the hand rather than trailing it; past it the bit turns
 * further in but the head falls behind the fist, which is a hammer being
 * dragged rather than swung. One number for every pose, deliberately — the
 * socket (`HAFT_GRIP_ROT`) is derived from it, so the wrist at the carry is
 * whatever the carry's own trim says and not a flex the hand has to hold.
 */
const HAFT_RAKE = 0.5
/**
 * THE ROLL about the haft — which face leads.
 *
 * A single-bitted axe cannot cut edge-first in both directions along a line:
 * a forehand and a backhand travel antiparallel, so the face that leads one
 * trails the other, and the rolls that would serve both sit ~180° apart — a
 * hand re-cranked onto the haft, not a wrist turning over. So a roll is a
 * CHOICE of which strokes cut, and this file records it.
 *
 * It was chosen twice before this. First for the rising cut (ADR 0089's
 * predecessor), then a half-turn from that for the descending one, on the
 * reasoning that a hatchet's strikes descend (ADR 0089). Both were measured
 * on the edge gate alone, and the gate says nothing about which way the bit
 * faces a TARGET: the descending cut scored 0.95 on the gate and −0.58
 * against a zombie's chest, because its travel had a component back toward
 * the wielder and the edge honestly led it — into the floor beside the
 * target. That is the measurement behind "it attacks with the back of the
 * axe head", and no roll fixes it, because it is the stroke.
 *
 * Third time, on the stroke that is actually an axe's (ADR 0093): the
 * forehand CHOP from the right, `treeChoppingLoop`, the one clip in the
 * bank in which an actor swings an axe at something. Swept at `HAFT_RAKE`
 * 0.5 over its live window, this roll leads with the edge on every tick
 * (0.93 at the worst) and faces the target at 0.79. What it gives up is
 * the other direction: a rise, the carry's inertial trail and the riposte's
 * backhand all lead with the POLL, and the riposte is a poll bash by
 * construction because of it — see `MELEE_RIPOSTE`.
 *
 * A half-turn is FREE for the wrist, and that is measured rather than
 * hoped: the socket (`HAFT_GRIP_ROT`) is derived from this constant, so the
 * carry's wrist depends only on `carryRollTrim` while the blade direction
 * depends on the sum. Anything that authors a hold ABSOLUTELY rather than
 * off `clipArc` — the guard — carries its own compensating roll
 * (`guardRoll`), swept at the drawn body, because a turn here is a turn of
 * wrist there.
 *
 * Swept, not reasoned: `site/test/axe-arc-survey.test.ts` scores the
 * alignment between the cutting face and the head's own direction of travel
 * over every live tick, signed, because the head has one bit — and the edge
 * gate in `sweepEdge` below is that same test applied per hit rather than
 * per clip, so a stroke that leads with the poll registers as the blunt hit
 * it is.
 */
export const MELEE_ROLL = 3.1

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
  /** The running swing is the RIPOSTE from the guard (ADR 0090): the hook
   *  clip's forehand out of the block, a cut that shoves. */
  RIPOSTE: 1 << 6,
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
export const MELEE_STANCE_MASK = MeleeFlags.GUARD | MeleeFlags.DOWN | MeleeFlags.RIPOSTE | CHARGE_MASK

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
   * What a hit that is NOT edge-first is worth: the poll, the flat, a stroke
   * whose edge trails its travel. A hammer blow — impulse over damage. Absent,
   * a blunt contact registers nothing (a haft is not a weapon).
   */
  blunt?: { damage: number; impulse: number; hitKind: string }
  /** Ticks the pin STOPS on a cut that lands — pinned in the body while the
   *  torso keeps turning (ADR 0089's pin-and-drag hit-stop). 0 = none. */
  stop?: number
  /**
   * A constant shift of the whole stroke in the yaw frame, metres. The
   * riposte is cut from a PUNCH thrown at a face, and an axe on that fist
   * cuts the air over a standing zombie's head; dropping the stroke a hand's
   * breadth puts the bit at the face. Applied before the overlay, so an
   * overlay key still measures from the clip.
   */
  offset?: V3
  /**
   * How far from the arm root this stroke's grip may be pinned, overriding
   * `REACH_MAX` (ADR 0093). The chop's clip is two-handed and its hand is
   * out past the clamp on every frame, and the drawn chest leans into the
   * stroke by 21° carrying the shoulder TOWARD a pin stated against the
   * nominal one — so at the clamp the drawn arm folded to 0.55 of itself at
   * the moment the head met the target, the fist beside the ear. A longer
   * ask puts the pin where the actor's hand was and the drawn arm follows
   * it out. Per stroke, because the carry and the guard have their own
   * ceilings for their own reasons (`REST_REACH`).
   */
  reach?: number
  /** Ticks the attack plays over — the game's timing, not the clip's. */
  ticks: number
  /** Ticks INTO the attack over which the edge is live. */
  hitFrom: number
  hitTo: number
  /**
   * THE WIND-UP'S OWN TICKS — how long the strike waits on its opening frame
   * before the clip starts to walk (ADR 0092).
   *
   * Without it a strike has exactly one clock, and `blendIn` — the walk from
   * wherever the weapon was up to the opening frame — has to run INSIDE it.
   * That is fine when the two poses are close (the overhead's throw out of a
   * cock is 0.3 m) and it is a trap when they are not: the quick cut's carry
   * is 1.72 m of head travel from its opening, so a seven-tick blend flung
   * the head at 32 m/s to open a cut that then fell at 5 — a wind-up six
   * times faster than the strike it was winding up for. The eye reads the
   * fastest thing on screen as the blow, and on a one-bitted axe the rising
   * motion is the one that leads with the POLL (`MELEE_ROLL`), so the attack
   * read as a backhand slap with the hammer.
   *
   * A hold splits the clock: the wind-up gets `blendIn` ticks to cover its
   * own distance and the clip gets the rest to cover the stroke, so the
   * strike can be made the faster of the two — which is the whole of what
   * makes a swing read as a swing. Held ticks are still the attack (the
   * SWING flag is up, the body is committed, the yaw is drawing), they are
   * just not the CUT: `hitFrom` must sit past the hold.
   *
   * Omitted = the old single clock, exactly, so a strike that does not
   * declare one is byte-identical.
   */
  hold?: number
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
  /**
   * …and the same catch-up about the HAFT: a wrist turn, radians, that brings
   * the bit round to face the stroke's travel. The riposte needs it — the
   * hook it is cut from is a punch, and a punching forearm rolls the bit ~55°
   * off its travel through the live window. Same envelope as `leadPitch`;
   * the grip sits on the haft axis, so the hand does not move.
   */
  leadRoll?: number
  /**
   * THE WIND-UP'S OWN ROLL — the wrist that carries the axe EDGE-ON while it
   * is being raised, released into the cut (ADR 0092).
   *
   * One bit means one roll, and one roll means the rise leads with the poll
   * (`MELEE_ROLL` — that trade is deliberate and it is the right half to
   * keep). What it does not have to mean is that the poll leads it FLAT: a
   * hand raising a hatchet turns the head so the blade slices up through the
   * air, plane-first, neither face ploughing. That is a roll about the haft,
   * which is the one axis that cannot move the head — free, and the reason
   * the geometry is stated in this frame at all.
   *
   * Measured over the quick cut's raise, at the roll the cut needs: bit·
   * travel −0.80, i.e. the hammer face into the wind for fourteen ticks,
   * which is what "it attacks with the back of the axe" was reporting.
   *
   * Held through the `hold` and unwound over the ticks between it and
   * `hitFrom`, so the release IS the wrist snapping the bit into the fall —
   * the thing a chop actually does — and nothing of it survives into the
   * live window, where `MELEE_ROLL` is the only authority on which face cuts.
   */
  windRoll?: number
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
 * The `hold` is the wind-up's own ticks (see `Strike.hold`): the clip stands
 * on its opening frame while the pin walks up to it, and the whole span then
 * plays over what is left. Without one this is `t / ticks` exactly.
 */
export function swingAt(a: Strike, t: number): { clip: Clip; p: number } {
  const hold = a.hold ?? 0
  const run = Math.max(1, a.ticks - hold)
  const p = a.from + a.span * Math.min(1, Math.max(0, (t - hold) / run))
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
  else if (d < REACH_MIN && d > 1e-6) hand = vAdd(SHOULDER, vScale(out, REACH_MIN / d))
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
  riposte = false,
): number =>
  (st.t >= 0 ? MeleeFlags.SWING : 0) |
  (guard ? MeleeFlags.GUARD : 0) |
  (st.t >= 0 && down ? MeleeFlags.DOWN : 0) |
  (st.t >= 0 && riposte ? MeleeFlags.RIPOSTE : 0) |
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
 * THE CHOP — the one clip in the bank in which an actor swings an axe at
 * something (ADR 0093), and every strike but the riposte is a slice of it.
 *
 * `treeChoppingLoop`, whole: a ready pose with the axe up and out to the
 * right (p 0.00–0.09, the head at shoulder height 0.9 m outboard, drifting
 * at 2 m/s), then the CHOP (0.09–0.18): a forehand from the right into the
 * front at neck height — the head from 0.86 m outboard to dead centre,
 * 1.03 m out, at 10–15 m/s, bit facing the target at 0.92–0.96 and leading
 * its own travel at 0.97 — then the axe stuck in the tree (0.18–0.35, still)
 * and a slow withdrawal back to the ready. The stroke is 5.7 ticks long at
 * the actor's own pace and needs no speeding up.
 *
 * What it replaces was measured, not judged: `SwordRegularARec`'s fall is
 * a sword being LOWERED after a cut, 5 m/s at the actor's pace, its bit
 * facing −0.58 against a target in front at every rake (`HAFT_RAKE`) — a
 * recovery pressed into service as a strike because it descended and the
 * roll of the day made descents cut.
 *
 * Two things this clip is not, stated. It is two-handed: the actor's arms
 * are both on the haft, so the reach clamp saturates through the whole
 * stroke (the fist sits at `REACH_MAX` on every frame) and the body lane
 * gets an off arm that reaches for a haft it is not holding. And it does not
 * descend: a zombie's head at 0.9 m is what the neck-height line is for, and
 * a chop that starts at shoulder height cannot be lifted onto a head above
 * that — the overhead's aim (`AIM_LIFT_MAX`) does what it can.
 *
 * It lives here rather than in the weapon's folder because the holder's pose
 * policy needs the same numbers and content may not import another entity's
 * folder (P1). A category kit is the answer to that; a second copy is not.
 */
export const MELEE_DOWN: MeleeSeg = { clip: CLIPS.treeChoppingLoop!, from: 0.09, span: 0.1 }

/**
 * THE HEAVY — the same chop opened from the READY frame rather than the
 * chop's own first one, so its first four ticks are the actor's own gather
 * (the head drifting up and out, 2 m/s) before the stroke. The cocked still
 * below is exactly this segment's frame 0, so the release has nothing to
 * throw: the axe is already where the stroke begins.
 */
export const MELEE_HEAVY: MeleeSeg = { clip: CLIPS.treeChoppingLoop!, from: 0, span: 0.19 }

/**
 * THE COCKED STILL — where a held attack waits (ADR 0093): the chop's ready
 * pose, axe up and out to the RIGHT, head at shoulder height, blade facing
 * the front. It used to be `SwordRegularB`'s wind-up with the fist across
 * the chest before the LEFT shoulder (ADR 0090), which watched as a stick
 * held out sideways over the shoulder — the cock of a backhand, on a weapon
 * whose only stroke is a forehand. This is the actor's own ready for the
 * stroke that follows, one frame, held.
 */
export const MELEE_COCKED: MeleeSeg = { clip: CLIPS.treeChoppingLoop!, from: 0, span: 0 }

/**
 * THE RIPOSTE — the attack from the block (ADR 0090): `MeleeHook`'s punch,
 * which opens with the fist at the chest (0.31 m from the shoulder, elbow
 * 121° — a guard) and drives forward-right and down. With an axe along that
 * forearm the head crosses the front from high-left to low-right 0.6–0.9 m
 * out — a backhand out of the guard.
 *
 * A BACKHAND, and that decides what it lands with (ADR 0093). The roll is
 * the chop's, a forehand's, and the two travel antiparallel: swept at
 * `MELEE_ROLL` the hook leads with the poll on every tick of its window
 * (−0.95 at the best wrist a `leadRoll` could add), and the gate calls what
 * it lands BLUNT. So it is one — a poll bash, which is what ADR 0089 first
 * made it and what a shove out of a block is. The wrist turn that used to
 * bring the bit round is gone with the cut it served.
 *
 * The first 0.25: the punch out and the fist arriving far right and low.
 * The stroke is DROPPED 0.3 m by the strike (`Strike.offset`) — a punch is
 * thrown at a face, and an axe on that fist swept the air over a standing
 * zombie's head; dropped, the head runs from that head's height to its
 * knees. The drop also keeps the drawn hand on the haft: at the clip's own
 * height the wrist hit its cone past 0.18 and the hand went 0.31 m wide,
 * and a hand's breadth lower it measures 0.054 all the way (ADR 0090).
 */
export const MELEE_RIPOSTE: MeleeSeg = { clip: CLIPS.meleeHook!, from: 0, span: 0.25 }
