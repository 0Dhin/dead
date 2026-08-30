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
const REACH_MAX = 0.48
/**
 * …and the ceiling for a pose that is NOT an arc, which is a different number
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
export const REST_REACH = 0.48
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
 * THE ROLL about the haft — which face leads, and WHICH STRIKE gets it.
 *
 * A single-bitted axe cannot cut edge-first on both an up-stroke and a
 * down-stroke, and that is geometry rather than a tuning failure. Measured,
 * the two strokes travel at a dot of −0.98 — antiparallel to within a degree
 * or two — so the face that leads one necessarily trails the other. Swept
 * SIGNED over every descending stretch in the bank, not one scores positive at
 * the roll the up-cut wants; they run −0.50 to −0.96, and the rolls that would
 * fix them sit 120–170° away, which is a hand being re-cranked onto the haft
 * rather than a wrist turning over.
 *
 * So it is a choice, and the choice is the UP-CUT's, for a reason that is
 * visible before any blow is struck: this roll is also the one that decides
 * which way the edge faces AT REST. At the half-turn from here the carry stood
 * with its edge pointing BACKWARD and outboard (fwd −0.51, lat 0.86) — the
 * player walked around behind their own axe. Here the edge leads the carry
 * forward, and the up-cut that opens ON the carry inherits it: +0.93 for the
 * rise, and the chop falls poll-first.
 *
 * That the two questions turn out to be ONE question is the whole reason this
 * constant is a single number: the carry, the rise and the fall cannot be
 * rolled independently without re-cranking the hand between them.
 *
 * The chop is not left looking wrong by it — `Strike.leadPitch` turns its head
 * down into the fall, so it reads as a heavy poll-first hammer blow rather than
 * a blade dragged backwards. Giving it the edge as well would take a poll
 * spike, which is a different weapon.
 *
 * A double-bitted head made the sign stop mattering and both read 0.99. It also
 * made the axe a double-bitted axe, which is not the weapon this is.
 *
 * `WieldSpec.gripRot` is derived from exactly this (`HAFT_GRIP_ROT`), so the
 * weapon sits in the hand the same way whatever it is doing, and standing still
 * costs the wrist nothing. That derivation is also why this constant is not
 * free to move alone: anything that authors a hold ABSOLUTELY rather than off
 * `clipArc` — the guard is the only one — carries its own compensating roll, or
 * a half-turn here becomes a half-turn of wrist there. See `GUARD_ROLL`.
 *
 * Swept, not reasoned (weapon-hold.md's rule, and the third time this file has
 * obeyed it): the score is the alignment between the cutting face and the
 * head's own direction of travel over every live tick, signed, because the head
 * has one bit. `site/test/axe-arc-survey.test.ts` runs the sweep.
 *
 * It briefly carried a per-attack TURN on top, bounded to a wrist's worth,
 * because three attacks wanted rolls a radian apart. One strike wants one roll,
 * and the turn went out with the chain.
 */
export const MELEE_ROLL = -2.5 // the roll that faces the edge forward at rest, and so leads the rise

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
 * `WieldSpec.swingFlag` and the rig eases `PoseClipCtx.swing` off it. `READY`
 * is the weapon's own, read by nothing outside its folder yet.
 *
 * There were two more, `ALT` and `HEAVY`, published through a
 * `WieldSpec.swingKindMask` so the holder's clip policy could tell three
 * swings apart. One strike does not need to be told apart from itself, and an
 * unread channel is a channel that rots — so the mask went back out of the
 * framework with them. The pattern is written down in ADR 0074 for whenever a
 * second strike earns it.
 */
export const MeleeFlags = {
  /** A swing is running — wind-up, strike and recovery alike. */
  SWING: 1 << 0,
  /** The weapon is up in a guard. Not exclusive with `SWING`: the guard is
   *  where the DOWN strike is launched from and returns to. */
  GUARD: 1 << 1,
  /** …and the running swing is the DOWNWARD one rather than the opener. */
  DOWN: 1 << 2,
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
 * is right for the carry is wrong for the guard. This is the list, and it is
 * deliberately the same granularity as the constants that own each one
 * (docs/studio.md's "which constants own the edit" table) — a finer split would
 * emit numbers with nowhere to go, and a coarser one would emit numbers that
 * are right for half the poses they cover.
 */
export type MeleeSlot = 'carry' | 'charge' | 'guard' | 'strike' | 'chop'

/**
 * …and the ONE place that decides which. Read off the replicated flags rather
 * than any script state, so the body's pose lane and the studio's editor
 * cannot disagree about which pose is on screen — they are looking at the same
 * word, and a slot the two computed separately is a slot that drifts.
 *
 * `swinging` is separate because `SWING` is not in `MELEE_STANCE_MASK` (the
 * framework eases that one into its own weight), so a pose lane holds it as a
 * number and this cannot read it out of the stance.
 */
export const meleeSlot = (stance: number, swinging: boolean): MeleeSlot =>
  swinging ? ((stance & MeleeFlags.DOWN) !== 0 ? 'chop' : 'strike')
  : (stance & MeleeFlags.GUARD) !== 0 ? 'guard'
  : chargeOf(stance) > 0 ? 'charge'
  : 'carry'

/**
 * The charge is in the STANCE mask, so a body pose can read how far the arm is
 * raised without the framework learning what a charge is: `stanceMask` is a
 * plain mask over `animFlags` and the rig hands the masked word straight to
 * `PoseClipCtx.stance`.
 */
export const MELEE_STANCE_MASK = MeleeFlags.GUARD | MeleeFlags.DOWN | CHARGE_MASK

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
  /** Ticks the attack plays over — the game's timing, not the clip's. */
  ticks: number
  /** Ticks INTO the attack over which the edge is live. */
  hitFrom: number
  hitTo: number
  /**
   * Where the pin is pulled before the clip's own acceleration, in the yaw
   * frame — the anticipation, on a hump that opens and closes at zero.
   *
   * Per-strike because the two are loaded in opposite directions: the opener
   * draws back and DOWN out of a hanging carry, and the chop lifts UP and back
   * out of a raised guard.
   */
  windPull: V3
  /**
   * …and how long it takes, in ticks (default: up to `hitFrom`).
   *
   * Its own number because a strike whose clip opens ALREADY WOUND has no
   * frames of its own to load over: the chop's arc begins at full extension, so
   * `hitFrom` is 5 and a hump that short is a blip, not a wind-up. Measured,
   * that read as the axe being punched straight out from the guard and then
   * dropped — the load has to outlast the clip's own approach.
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
   * its live window while travelling up, and the chop carries its head UP
   * (+0.31) through the first third of its fall. Both read as the axe being
   * dragged broadside before it catches up.
   *
   * So this is the catch-up, and it EASES OUT across the live window: full at
   * the first live tick, gone by the last, because by then the clip's own
   * forearm has rotated into the stroke and any more would over-turn it.
   */
  leadPitch?: number
  /** Ticks the pin takes to reach this arc from wherever the weapon was, and to
   *  settle back on the rest pose when it ends. Per-strike because the gaps are
   *  different sizes: the opener starts on the carry (no gap at all) while the
   *  chop starts across the body from the guard. */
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
  /** Last tick's head position, so the strike sweeps a segment rather than
   *  testing a point. Meaningless until `headSeen`. */
  prevHead: V3
  headSeen: boolean
}

export const swingState = (): SwingState => ({
  t: -1,
  hits: [],
  prevHead: [0, 0, 0],
  headSeen: false,
})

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

/**
 * THE SWEPT HIT (docs/melee.md §5).
 *
 * A point test at the head would MISS. Measured off the source clips, the
 * weapon hand reaches 11.1 m/s on the opener and 18.4 on the follow-up, and the
 * head — further out on the same arc — moves faster again: at 60 Hz that is
 * over half a metre of head travel in one tick, against a body radius of about
 * 0.3. So the edge sweeps the segment it actually travelled.
 *
 * `nearby` is answered from the broadphase and SORTED BY BODY ID, which is
 * exactly the guarantee a melee sweep needs — every replica has to iterate the
 * same threats in the same order or two machines pick different first targets.
 *
 * Routing is `fireShot`'s, deliberately: `hittable()` targets take the
 * sequenced hit op so their own authority reacts, plain dynamics take the
 * impulse directly. One rule for what a landed blow does, whoever landed it.
 */
export function sweepHit(
  ctx: Ctx,
  w: WielderCtx,
  st: SwingState,
  head: V3,
  radius: number,
  a: Strike,
): { hit: 0 | 1 | 2; point: V3; ref: number; surface?: string } {
  const from = st.headSeen ? st.prevHead : head
  const seg = vSub(head, from)
  const span = vLen(seg)
  const dir = span > 1e-4 ? vScale(seg, 1 / span) : w.fwd
  let best: { hit: 0 | 1 | 2; point: V3; ref: number; surface?: string } = {
    hit: 0,
    point: head,
    ref: -1,
  }
  /**
   * SUB-STEPPED, and that is what makes this a swept CAPSULE rather than a big
   * sphere with a hand-rolled rejection bolted on.
   *
   * One query over the whole segment cannot work: `nearby` answers from
   * COLLIDERS (generously, and correctly — a body's size is its own business),
   * so a single sphere covering a half-metre of travel also covers everything
   * beside it, and the obvious fix — reject by distance from the body's CENTRE
   * to the segment — silently changes the question. Centres are not where
   * bodies are: measured, it threw away a zombie whose torso the blade passed
   * straight through, because the torso's centre was 0.67 m from the line while
   * its surface was 0.2 m inside the blade.
   *
   * So the segment is walked in steps no longer than the blade, and each step
   * asks the collider question directly. Two or three queries on the fastest
   * tick of the fastest attack; the broadphase is built for this.
   */
  const steps = Math.max(1, Math.ceil(span / Math.max(0.05, radius * 0.8)))
  for (let i = 1; i <= steps; i++) {
    const at = vAdd(from, vScale(seg, i / steps))
    for (const n of ctx.nearby(at, radius)) {
      const id = n.ref.entityId
      // The wielder's own capsule and doll parts are inside every arc it
      // swings; `nearby` excludes only the WEAPON's bodies, so this is the
      // exclusion that stops an axe from cutting the hand holding it.
      if (id === w.wielder) continue
      if (st.hits.includes(id)) continue
      st.hits.push(id)
      if (n.body.hittable()) {
        ctx.requestHit(n.ref, {
          point: at,
          dir,
          amount: a.damage,
          impulse: a.impulse,
          kind: a.hitKind,
          source: w.wielder,
        })
        // Flesh outranks a surface hit in the record: a swing that catches a
        // wall and a body should report the body, which is what the feedback
        // keys on.
        best = { hit: 2, point: at, ref: id }
      } else if (best.hit < 2) {
        if (n.body.isDynamic()) n.body.applyImpulseAt(vScale(dir, a.impulse), at)
        best = { hit: 1, point: at, ref: id }
      }
    }
  }
  st.prevHead = head
  st.headSeen = true
  return best
}

/** The flags word a melee weapon streams each tick — one definition, so two
 *  weapons cannot publish the same facts differently. */
export const meleeFlags = (
  st: SwingState,
  guard: boolean,
  down: boolean,
  charge = 0,
): number =>
  (st.t >= 0 ? MeleeFlags.SWING : 0) |
  (guard ? MeleeFlags.GUARD : 0) |
  (st.t >= 0 && down ? MeleeFlags.DOWN : 0) |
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
 * THE DOWN-STROKE — the chop launched from a raised guard, and the other half
 * of the loop.
 *
 * `MeleeHook` p 0…0.155, and the reason is the direction it travels. The
 * up-stroke ends high and LEFT, the carry sits low and RIGHT, and the stroke
 * between them therefore has to fall from top-left to bottom-right or it is
 * fighting the loop it belongs to. Measured, this one does exactly that: the
 * head goes (0.46, 0.97, −0.21) → (0.53, 0.20, 1.02), dropping 0.77 m while
 * crossing 1.23 m of the body, at 0.65–0.84 m in front the whole way.
 *
 * What it replaces (`SwordRegularCombo` p 0.505…0.58) descended just as far and
 * went the WRONG WAY across — right to left, finishing on the far side from the
 * carry, so the return blend then had to drag the axe 0.75 m back. It also led
 * with the poll for most of its window; this one scores 0.99 on edge alignment
 * at its own roll.
 *
 * The plan rejected this clip twice, both times off the HAND: "a boxer's hook,
 * not a weapon arc". The head, out past the fist, sweeps the front — but the
 * hand really does finish behind the shoulder line, and that is what sets the
 * span. Past p ~0.16 the rig cannot put the drawn hand where the pin asks (the
 * midline guard will not take a fist that far in and back) and it comes 0.35 m
 * off the haft. `blendOut` carries the last of the fall instead, which is the
 * arm bringing the axe home and is a pose the rig can hold.
 */
export const MELEE_DOWN: MeleeSeg = { clip: CLIPS.swordRegularARec!, from: 0.3, span: 0.5 }
