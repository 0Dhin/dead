import {
  box,
  clamp,
  dSin,
  defineEntity,
  qAxisAngle,
  qConj,
  qMul,
  qNlerp,
  qRotate,
  smoothstep,
  vAdd,
  vLerp,
  vScale,
  vSub,
  type Ctx,
  type Q4,
  type V3,
  type WielderCtx,
} from '@schizo/engine'
import { BLACK_DEEP, TOSS_SPEED, recordShot, shotState, type ShotState } from '../kit'
import {
  HAFT_GRIP_ROT,
  MELEE_DOWN,
  MELEE_STANCE_MASK,
  MELEE_SWING,
  MeleeFlags,
  REST_REACH,
  SHOULDER,
  chargeOf,
  clipArc,
  meleeFlags,
  swingAt,
  swingState,
  sweepHit,
  turnAbout,
  type Strike,
  type SwingState,
} from '../melee'

/**
 * THE AXE — the first up-close weapon, and the base every one-handed item after
 * it stands on (docs/melee.md).
 *
 * Local frame: the haft runs along +Y with the head at the top, the cutting
 * face looks along −Z, and the origin sits at the collider's centre. That is
 * not the guns' convention and it should not be: a gun's business direction is
 * its barrel, and an axe's is perpendicular to its handle.
 *
 * ── WHAT MAKES THIS DIFFERENT FROM A GUN, IN ONE LINE ─────────────────────
 *
 * `fireShot` is aim-true, so a gun's drawn pose is decoration. **This weapon's
 * arc IS its hitbox.** Everything below follows: the pin walks the same clip
 * the drawn body is posed from (`melee.clipArc`), the edge sweeps the segment
 * it actually travelled rather than testing a point, and the body is told a
 * swing is happening so it can commit to it (ADR 0074).
 */

// --- The weapon, physically. A one-handed felling axe: 0.78 m from butt to
// crown, most of its 1.4 kg in the head. The numbers below are the model's, and
// the sim box is a collision proxy for a dropped or thrown axe, not the shape
// that cuts — what cuts is HEAD_POINT sweeping an arc.
const GRIP: V3 = [0, -0.26, 0] // the haft passes through the fist, so the palm centres ON it
/** The head's centre of MASS — what the strike sweeps, and where effects hang.
 *  Forward of the haft line because the head is single-bitted now: the steel is
 *  0.19 forward and 0.09 back, so a point on the haft would drag the sweep
 *  behind the blade that is doing the cutting. */
const HEAD_POINT: V3 = [0, 0.312, -0.07]
/**
 * How far off that point the edge still connects.
 *
 * This is the HEAD's own half-extent plus a little slop, and it can be that
 * honest because the sweep asks the collider question directly at every step
 * (`melee.sweepHit`) — the target's own size is the query's business, not this
 * number's. The head spans 0.28 from edge to poll and 0.29 tall at the bit, so
 * 0.3 is the steel plus the width of a wrist.
 */
const EDGE_RADIUS = 0.3

/**
 * THE CARRY — the strike's own first frame, and nothing else.
 *
 * This was two authored constants and a live sweep, and both of them existed
 * to work around a clip that was not being asked. `SwordAttack` opens from a
 * rest and closes back onto it, and that rest is a hanging carry: measured, the
 * haft points (0.39, −0.76, −0.52) — down, forward, a little outboard.
 *
 * So there is no carry pose in this file any more. The pin reads frame 0 of the
 * thing it is about to swing, which makes three problems stop existing rather
 * than get solved:
 *
 *  · the first tick of a swing IS the last tick of standing still, so the
 *    handover cannot drift and needs no blend;
 *  · there is no second orientation to keep in step with the first;
 *  · and the pose cannot be "optimised" away from what the animator drew, which
 *    is exactly how the previous carry ended up presenting the axe forward like
 *    a rifle — it hit 5.8° of wrist and looked wrong, because the metric was
 *    never the thing anybody wanted.
 *
 * Read at `REST_REACH`, not the swing's clamp: `melee.REACH_MAX` is short
 * because a swinging chest carries the shoulder away from a target the pin
 * cannot see move, and standing still no chest does.
 */
/**
 * …and the one thing added to it: a roll about the haft's own axis.
 *
 * Rolling a hanging axe cannot move its head — the haft is the axis — so this
 * changes which way the blade faces and nothing else about the silhouette. It
 * is therefore the one degree of freedom that can be solved for the WRIST
 * without costing the pose anything, which is the trade the carry it replaces
 * got backwards: that one solved all three axes for the wrist, scored 5.8°,
 * and pointed the axe forward like a rifle.
 *
 * Swept live against the drawn hand (`site/test/axe-swing-pose.test.ts`); the
 * clip's own roll reads 113° mean.
 */
const CARRY_ROLL_TRIM = -1.9

/**
 * …and where the hanging arm POINTS, from a pose session (docs/studio.md).
 *
 * The ask was the grip 0.161 m lower and 0.144 m further back. Only part of it
 * is possible and the reason is the arm: that position measures **0.587 m from
 * the shoulder against an arm of 0.580**, so it is not a pose the limb has —
 * asking for it would lock the arm straight and take the hand off the haft,
 * which is the failure `axe-swing-pose.test.ts` exists to catch.
 *
 * What IS possible is the DIRECTION, which is a turn about the arm root and
 * therefore free of the reach question entirely: 0.347 rad about the axis
 * between where the grip hung and where it was dragged. That lands the whole
 * of the "further back" — 0.150 m against 0.144 asked.
 *
 * The "lower" is what the arm cannot pay for. `REST_REACH` opened 0.47 → 0.48
 * and stops there, because the ASKED reach and the DRAWN one are not the same
 * number: the drawn chest sits the shoulder somewhere the pin only assumes, so
 * an asked 0.48 measures 0.94 of the limb and an asked 0.485 measures exactly
 * the 0.95 at which `axe-swing-pose.test.ts` calls the elbow locked. That buys
 * 0.058 m of the 0.161 m of drop.
 *
 * The remaining 0.103 m is not tuning that was skipped; it is arm.
 */
const CARRY_SWING = 0.347
const CARRY_SWING_AXIS: V3 = [-0.92, -0.238, -0.311]

/** The carry's own orientation, for the survey and the tests. */
export const carryRot = (): Q4 => restLocal().rot

const restLocal = (reach = REST_REACH): { pos: V3; rot: Q4 } => {
  const a = clipArc(MELEE_SWING.clip, MELEE_SWING.from, GRIP, { reach })
  const rot = qMul(a.rot, qAxisAngle([0, 1, 0], CARRY_ROLL_TRIM))
  // Rolling about the haft moves the grip socket off the palm, so the origin
  // moves back to put it where the clip had it.
  const palm = vAdd(a.pos, qRotate(a.rot, GRIP))
  // …then swing the whole thing about the arm root, which is where the hand
  // hangs rather than how the axe sits in it — see `CARRY_SWING`.
  return turnAbout(
    { pos: vSub(palm, qRotate(rot, GRIP)), rot },
    SHOULDER,
    CARRY_SWING_AXIS,
    CARRY_SWING,
  )
}

/**
 * THE CARRY, MOVING — a hanging weight trails the body that is carrying it.
 *
 * The pin states the axe in the wielder's YAW frame, which welds it to the
 * hips: stand still and that is right, run and the axe is a prop bolted to a
 * moving body. What it cannot have is the gait's own rhythm — the stride phase
 * is a RENDER quantity (`RigInst.phase`, integrated from speed at frame rate)
 * and nothing streams it into a script, so an arm-swing keyed off a phase this
 * side would beat against the drawn legs rather than with them. Out-of-step is
 * worse than still.
 *
 * Inertia has no such problem, because it is not a rhythm. The head swings back
 * when the body accelerates and settles when it stops, and that reads as mass
 * whatever the legs are doing — the same idiom as the viewmodel's own lag.
 */
const CARRY_LAG_GAIN = 0.07 // rad per m/s — a sprint is ~6 m/s, so ~24° of trail
const CARRY_LAG_MAX = 0.45
const CARRY_LAG_EASE = 0.12 // ~90% in 18 ticks: a swing settling, not a snap

/**
 * THE GUARD (RMB) — authored, in the two halves the carry taught.
 *
 * It has been two things already and both were wrong for the same reason. The
 * first was authored for its own sake ("head up, across the centreline, edge
 * turned out") with no relationship to the swings either side of it. The second
 * was the up-stroke's own LAST frame, which made catching the axe there free —
 * and put the guard where a SWING ends, which is high, far forward and reaching,
 * not where a person holds a weapon to cover themselves.
 *
 * There is no clip to take it from: `Defend` is the set's guard and it barely
 * moves the weapon hand at all, because it guards with the off arm. So this is
 * authored — and authored the way the carry is, in two independent halves:
 *
 *  · WHERE THE HAFT POINTS is the readable half and it is not a matter of
 *    taste. A guard covers the body and the face, so the haft crosses them:
 *    up and to the LEFT, head above the shoulder on the off side, with the
 *    fist held in near the chest rather than out at arm's length.
 *  · HOW IT IS ROLLED about that line is the third degree of freedom, it moves
 *    the head not at all, and so it is the one axis free to be swept for the
 *    wrist.
 *
 * It sits deliberately LOWER than the down-stroke's first frame. The gap is the
 * wind-up: pressing LMB lifts the axe from here up and further across before it
 * falls, which is the load a chop needs and the clip has no frames for.
 */
const GUARD_PALM: V3 = [0.258, 0.285, -0.383] // yaw frame: out, chest height, in close
/** …and the haft's line from there — up and across to the off side. Stated as
 *  the two rotations that build it so the pitch and the cross can be tuned
 *  separately; `site/test/axe-swing-pose.test.ts` pins where it lands. */
const GUARD_PITCH = -0.14 // rad about X: the head tips a little FORWARD of vertical
const GUARD_CROSS = 0.85 // rad about Z: how far across the body the haft lies
/**
 * Roll about that line — free to be swept, because rolling a haft about its own
 * axis cannot move the head.
 *
 * It is a HALF-TURN and not zero, and the reason is that the guard is the one
 * hold in this weapon authored ABSOLUTELY rather than derived from `clipArc`:
 * no clip in the bank holds an axe up, so this pose is built out of two named
 * angles instead. Everything else inherits `MELEE_ROLL` through the arc and
 * cancels it again through `HAFT_GRIP_ROT`; this pose inherits neither, so a
 * half-turn of `MELEE_ROLL` lands as a half-turn of WRIST here — 180° of ask
 * against a 137.5° cone, i.e. a visibly cranked hand held all through a block.
 * This cancels it exactly (measured: the drawn wrist is unmoved at 34°), and it
 * keeps the blade facing the way the strokes either side of it face, so nothing
 * snaps on the way in or out.
 */
const GUARD_ROLL = Math.PI
const READY_ROT: Q4 = qMul(
  qAxisAngle([0, 0, 1], GUARD_CROSS),
  qMul(qAxisAngle([1, 0, 0], GUARD_PITCH), qAxisAngle([0, 1, 0], GUARD_ROLL)),
)
/** The guard's head position, for the survey and the tests. */
export const guardHead = (): V3 => {
  const g = guardLocal()
  const h = vAdd(g.pos, qRotate(g.rot, HEAD_POINT))
  return [-h[2]!, h[1]!, h[0]!]
}

const guardLocal = (): { pos: V3; rot: Q4 } => ({
  pos: vSub(GUARD_PALM, qRotate(READY_ROT, GRIP)),
  rot: READY_ROT,
})
const READY_EASE = 0.22 // ~90% in 10 ticks: a lift, not a snap
/** How far up the guard has to be for LMB to mean the CHOP rather than the
 *  opener. Past halfway: the player has committed to the raise. */
const GUARD_ARMED = 0.5

/** Beat between chains while the button stays down — long enough that holding
 *  reads as a rhythm rather than a blur, short enough to feel automatic. */
const REARM_TICKS = 20
const DRAW_TICKS = 16 // equip sweep from where it lay (~0.27 s) — an axe is heavier than a pistol

// --- The action namespace (per-def, like every weapon's).
export const ACTION_SWING = 1
export const ACTION_CHOP = 3
/** The swing CONNECTED — the meaty one, and the edge the view's impact plays
 *  on. Separate from the swing itself because a miss and a hit are different
 *  sounds, and a whiff that sounds like a kill is the worst lie a weapon
 *  tells. */
export const ACTION_IMPACT = 2

/**
 * THE TWO STRIKES, and the loop they make.
 *
 * The axe swings UP out of a hanging carry and DOWN out of a raised guard, and
 * each one ends where the other begins. That is not a scheme laid over the
 * clips — it is what the clips already do, and finding it is what made a second
 * strike worth having when a chain of three had just been thrown away:
 *
 *      carry ──LMB──▶ UP ──▶ finishes HIGH ──RMB held──▶ guard
 *        ▲                                                 │
 *        └──────────────── DOWN ◀──────────── LMB ─────────┘
 *
 * The guard is the up-strike's own last frame, so catching the axe there costs
 * no blend at all; the down-strike returns to within 0.01 m of the carry, which
 * is the up-strike's first frame. Both joins are the source's, not ours.
 *
 * What the player is timing is the RMB: hold it before the up-strike lands and
 * the arm stays up for the chop, let it go and the axe falls back to the carry
 * ready to swing up again.
 *
 * Damage against a 100 hp zombie with `HEADSHOT_LETHAL`: the opener takes two
 * body hits, the chop takes one and a half. Impulse against the pawn's
 * `STAGGER_IMPULSE` of 40 — the opener sits just over it and the chop well
 * over, because the chop is what a correctly-timed guard is FOR.
 */
export const STRIKE_UP: Strike = {
  ...MELEE_SWING,
  ticks: 25, // the clip's own 0.42 s — the source's timing is already a strike's
  // Live where the head is actually out in front: p 0.44→0.68, peaking at 1.05
  // m once the pin's own turn is counted. Wider than the strike frame on
  // purpose — a hit that reads as landing must not depend on a single tick.
  hitFrom: 11,
  hitTo: 17,
  // Out of a hanging carry the load is back, down and in.
  windPull: [0.07, -0.09, 0.26],
  leadPitch: 0.7, // the head comes UP into a rising cut
  blendIn: 6, // it opens ON the carry, so there is almost nothing to cross
  blendOut: 6,
  damage: 55,
  impulse: 45,
  action: ACTION_SWING,
  hitKind: 'axe',
}

/**
 * …and the chop, whose shaping is all different because it starts from a raised
 * guard rather than a hanging carry.
 *
 * `blendIn` is longer than the opener's and `windPull` points UP and across,
 * and between them they are the wind-up: the guard holds the axe crossed and
 * about chest-high, the clip's own arc opens higher and further out, and the
 * axe travels up and over before it falls. The clip has no frames for that —
 * it opens at its own high point — so the load is the pin's to supply, and it
 * is the "lift a little further, cock back" a chop needs to read as loaded.
 */
export const STRIKE_DOWN: Strike = {
  ...MELEE_DOWN,
  ticks: 26, // 0.48 s of clip over 0.43 s — near its own pace, which is a fall
  // The fall is p 0.40…0.70 of the clip: 0.97 m of descent that comes IN 0.27 m
  // as it drops, so the arc closes toward the body instead of dropping at arm's
  // length. It lands within 0.03 m of the carry, which is where the loop began.
  hitFrom: 5,
  hitTo: 21,
  // Out of a raised guard the load goes UP and BACK — the axe lifts past the
  // guard and cocks before it falls. Over EIGHT ticks, not the three `hitFrom`
  // would give: this clip's arc opens already extended, so without a wind-up
  // that outlasts its approach the chop reads as a punch straight out followed
  // by a drop.
  //
  // The small OUTBOARD component is what keeps it a cock rather than a fold.
  // Pulled straight back the fist ends 0.12 m from the shoulder — inside the
  // body, arm at 26% — where over the shoulder it stays at 0.39.
  // A LIFT, not a cock, and short. The guard holds the axe in at the chest
  // while the clip's arc opens high and forward, so a long blend across that
  // gap sends the axe out and around before it falls — measured as the
  // "circular, outward" motion it read as. Five ticks straight up to the top of
  // the arc, and then the fall IS the attack.
  windPull: [0.0, 0.1, 0.0],
  windTicks: 5,
  leadPitch: -0.7, // …and DOWN into a falling one
  blendIn: 5,
  blendOut: 8, // it lands on the carry, so there is little left to walk
  damage: 80,
  impulse: 60, // well over STAGGER_IMPULSE 40: the chop is what timing buys
  action: ACTION_CHOP,
  hitKind: 'axe-heavy',
}

/** Which arc is running — one lookup, so nothing has to remember the mapping. */
const strikeOf = (st: { down: boolean }): Strike => (st.down ? STRIKE_DOWN : STRIKE_UP)

interface AxeState extends ShotState, SwingState {
  /** Eased carry↔ready raise (RMB). Holder-only, like the guns' recoil. */
  readyW: number
  /** Eased inertial trail on the CARRY, in the yaw frame — pitch (from forward
   *  speed) and roll (from lateral). Holder-only, like the guns' recoil. */
  lagPitch: number
  lagRoll: number
  /** Ticks before a HELD button may swing again. -1 while a swing is running
   *  or when nothing is pending. */
  rearm: number
  /** The running swing is the DOWN-stroke. Latched at the press, because the
   *  guard eases out under it and the arc must not change identity halfway. */
  down: boolean
  /** Pin blend out of wherever the weapon was — the draw sweep and the arc
   *  handover share it, because they are the same problem. */
  blendTicks: number
  blendLen: number
  blendFrom: V3
  blendFromRot: Q4
  prevUse: boolean
  lastUseTick: number
  /** How far the held attack has raised the arm, 0…1. Reset the moment the
   *  button goes, so a release always spends what it built. */
  charge: number
  /** …and the value the RUNNING swing was released at. Latched for the same
   *  reason `down` is: `charge` starts refilling the instant the player holds
   *  the button again, and an arc whose lift changed halfway is not an arc. */
  charged: number
}

// --- THE CHARGE (attack held) -------------------------------------------
/**
 * How long the arm takes to raise all the way, in ticks.
 *
 * 34 (0.57 s) is the number a charge has to be two things at once: long enough
 * that a full-height blow is a DECISION the player made and a zombie had time
 * to close on, short enough that holding it is not a wait. The quick attack is
 * unaffected either way — a tap releases at 1/34 of a lift, which is 2° of arm
 * and reads as the same opener it always was.
 */
const CHARGE_TICKS = 34
/**
 * …and how far it raises, as a turn about the SHOULDER — the same pivot the
 * swing's yaw uses, and for the same reason: about the arm root the shoulder→
 * grip distance is invariant, so the raise costs the IK nothing and the hand
 * stays on the haft. About the centreline it would not, which this file has
 * already learned once.
 *
 * 0.75 rad, and this one was settled by LOOKING rather than by the sweep — the
 * case docs/weapon-hold.md exists for.
 *
 * The wrist sweep wanted 1.55, very nearly a right angle, and on the numbers it
 * was the best thing tried. On screen it is a straight arm held overhead with
 * the axe pointing at the sky: not the raise in the picture, which tops out
 * roughly horizontal, and not a pose anybody swings from. 0.75 is that picture.
 *
 * Going back to the sweep with the smaller lift is what showed the numbers had
 * been read wrong the first time, and the mistake is worth naming: the roll and
 * the lift INTERACT, so a roll swept at one lift says nothing about another.
 * Judged at its own best roll, 0.75 beats 1.55 on both counts that matter —
 * 0.085 m off the haft against 0.21, and a 41° wrist against 81°.
 *
 * It cannot make the stroke LEVEL, and that is geometry rather than tuning: as
 * the window opens the head is 0.386 m from the shoulder while the finish it
 * converges on is 0.50 m above it, so no rotation about the arm root reaches.
 * What it buys is an opening 0.4 m higher and a climb of 0.59 m against the
 * tap's 0.81 — a line into the neck instead of one up through the belly.
 */
const CHARGE_LIFT = 0.75
/**
 * The arm BENDS as it comes up, because a raised arm holding an axe is not a
 * straight one — a straight arm at shoulder height reads as a signpost, and it
 * is also the pose the wrist cone likes least. Asking for less reach is the
 * whole mechanism: the rig IKs to the pin, so a shorter ask folds the elbow.
 *
 * 0.40 against the carry's 0.47 is about 15° of elbow, which is a loaded arm
 * rather than a bent one.
 */
const CHARGE_REACH = 0.4
/**
 * …and the ROLL about the haft that comes with the raise.
 *
 * The lift alone turns the weapon RIGIDLY, which is right for where the axe
 * ends up and wrong for how the hand gets there: measured, a rigid raise wrung
 * the drawn wrist to 90° and pulled the hand 0.22 m off the haft, because the
 * IK re-solves the forearm's twist as the arm comes up and the grip socket no
 * longer points where the palm does.
 *
 * Rolling about the haft cannot move the head — the haft is the axis — so this
 * is the same free degree of freedom the carry's own trim uses, and it is swept
 * the same way, live against the drawn hand. At `CHARGE_LIFT` 0.75, holding:
 * −0.6→0.130 m/51°, −0.2→0.118/34, 0.2→0.102/29, 0.6→0.085/41, 1.0→0.071/61.
 *
 * Re-swept once the COCK existed, and it moved a long way — 0.6 was right for
 * a plain raise and is wrong for one that stands the axe up. Holding, with the
 * cock: 0→0.119 m/110°, 0.3→0.112/101, 0.6→0.104/94, 0.9→0.095/90,
 * 1.2→0.086/89, 1.5→0.079/91, 1.8→0.074/96. The wrist bottoms at 1.2 while the
 * grip is still improving, and the wrist is the metric that shows on a pose
 * held for half a second.
 *
 * Sweep the roll AT THE LIFT AND COCK you mean to ship. They interact, and a
 * roll carried over from a different pose is what made 1.55 look like the only
 * raise the arm could hold — see `CHARGE_LIFT`.
 *
 * What is left is the charged SWING, which still pins the wrist at the cone's
 * 137.5° whatever the roll, though the hand stays on the haft through it
 * (0.131 m, inside the 0.16 the uncharged strokes are held to). That one is the
 * lead arm's own solve rather than anything this file can ask for.
 * See docs/melee.md, "Still open".
 */
const CHARGE_ROLL = 1.2

/**
 * WHERE THE RAISE STOPS BEING A RAISE — the knee in the charge.
 *
 * Up to here the arm simply comes up and the axe rides it, still hanging
 * outboard the way it hangs at rest. Past it the pose becomes a WIND-UP: the
 * elbow folds further and draws back and down, and the axe turns upright in the
 * hand instead of lying sideways. That second half is what makes a full charge
 * read as loaded rather than as an arm sticking out.
 *
 * 0.45 because the first half has a different job — it is the aim, and it wants
 * to be a plain readable sweep from hip to shoulder with the head where the
 * player is pointing it. Cocking from the very start would hide the height the
 * charge is choosing behind a pose change.
 */
const CHARGE_KNEE = 0.45
/** How far the axe turns upright past the knee, about the GRIP so the hand
 *  stays where the arm put it: measured, the haft lies at −0.31 up (outboard
 *  and still falling) at the top of a plain raise, and this is what stands it
 *  up. */
const CHARGE_UPRIGHT = 1.75
/** …and the draw BACK and DOWN that comes with it. Small, because the elbow
 *  fold does most of the work — this is the part the fold cannot say, which is
 *  which way the cocked hand went. */
const CHARGE_COCK: V3 = [0, -0.06, 0.1]
/** The elbow folds further past the knee than the raise alone asks for. */
const CHARGE_REACH_TOP = 0.33

/** The second phase's weight, from the raise's own. */
const kneeOf = (lift: number): number =>
  lift <= CHARGE_KNEE ? 0 : smoothstep((lift - CHARGE_KNEE) / (1 - CHARGE_KNEE))

/** The raise, as one turn plus that roll and the cock — shared by the hold and
 *  the swing so the two cannot drift apart. */
const applyLift = (
  p: { pos: V3; rot: Q4 },
  lift: number,
  knee = kneeOf(lift),
): { pos: V3; rot: Q4 } => {
  if (lift === 0 && knee === 0) return p
  const turned = turnAbout(p, SHOULDER, [0, 0, 1], CHARGE_LIFT * lift)
  // (a zero roll would be the identity here; it is swept nonzero)
  // About the PALM, so the roll turns the axe in the hand rather than moving
  // the hand — the same reason the carry's trail is a rotation about the palm.
  const palm = vAdd(turned.pos, qRotate(turned.rot, GRIP))
  let rot = qMul(turned.rot, qAxisAngle([0, 1, 0], CHARGE_ROLL * lift))
  let pos = vSub(palm, qRotate(rot, GRIP))
  // …and past the knee, the cock: the axe stands up in the hand and the hand
  // draws back and down. The turn is about the GRIP for the same reason the
  // lead is — the arm has already decided where the fist is, and it is the axe
  // that turns in it.
  const k = knee
  if (k > 0) {
    const up = qMul(qAxisAngle([0, 0, 1], CHARGE_UPRIGHT * k), rot)
    pos = vSub(vAdd(pos, qRotate(rot, GRIP)), qRotate(up, GRIP))
    rot = up
    pos = vAdd(pos, vScale(CHARGE_COCK, k))
  }
  return { pos, rot }
}
/** What a full charge is WORTH — the reason to hold rather than to tap. */
const CHARGE_DAMAGE = 1.7
const CHARGE_IMPULSE = 1.45

/**
 * THE CARRY, RAISED — where the axe waits while the attack is held.
 *
 * A rigid turn of the carry about the arm root, so this is the same pose the
 * player already knows with the arm lifted out of it; nothing is re-authored
 * and nothing can drift from the swing that follows, because the swing starts
 * by applying exactly this turn to its own first frame.
 */
export const chargeRestPose = (charge: number): { pos: V3; rot: Q4 } => {
  if (charge <= 0) return restLocal()
  const w = smoothstep(charge)
  // The elbow folds twice: once with the raise, and again past the knee, where
  // a cocked arm is a closed one.
  const reach =
    REST_REACH +
    (CHARGE_REACH - REST_REACH) * w +
    (CHARGE_REACH_TOP - CHARGE_REACH) * kneeOf(w)
  return applyLift(restLocal(reach), w)
}

/**
 * The pose the weapon holds when it is not swinging: the carry, trailed by its
 * own inertia and lifted toward the ready. Shared by the holder's own drive and
 * the derived placement on a remote replica, so both agree.
 *
 * `lagPitch`/`lagRoll` turn the axe ABOUT THE PALM rather than moving it, which
 * is what a hanging weight does — the hand stays where the arm put it and the
 * head is what swings. Doing it as a translation instead would drag the grip
 * out of the fist and make the arm chase it.
 */
function restPose(
  readyW: number,
  lagPitch: number,
  lagRoll: number,
  charge = 0,
): { pos: V3; rot: Q4 } {
  const rest = chargeRestPose(charge)
  // The trail turns the axe ABOUT THE PALM rather than moving it, which is what
  // a hanging weight does: the hand stays where the arm put it and the head is
  // what swings. As a translation it would drag the grip out of the fist and
  // make the arm chase it.
  const palm = vAdd(rest.pos, qRotate(rest.rot, GRIP))
  const rot = qMul(qMul(qAxisAngle([1, 0, 0], lagPitch), qAxisAngle([0, 0, 1], lagRoll)), rest.rot)
  const carry = { pos: vSub(palm, qRotate(rot, GRIP)), rot }
  if (readyW <= 0) return carry
  const g = guardLocal()
  const w = smoothstep(readyW)
  return { pos: vLerp(carry.pos, g.pos, w), rot: qNlerp(carry.rot, g.rot, w) }
}

/**
 * ANTICIPATION — the axe loads before it comes forward, because the clips do
 * not. Each strike carries its own (`Strike.windPull`); see there for why the
 * two point opposite ways.
 *
 * Measured on the head, `SwordRegularA`'s first ten ticks move it 0.13 m at
 * 1.2–4.0 m/s: the hand drifts down and the arm straightens while the axe
 * essentially sits still, and then everything happens at once. There is no
 * anticipation in the source to time, only an absence to fill.
 *
 * It rides a HUMP rather than a ramp, which is what keeps the rest poses
 * honest: the offset is zero on the tick the swing opens and back to zero
 * before the clip's own acceleration starts, so nothing is displaced during the
 * live window and a swing still begins exactly where standing still ended.
 */

/**
 * …and the TURN, which is a correction rather than a flourish.
 *
 * The pin states the arc in the wielder's YAW frame — the hips — while the arm
 * swinging it hangs off a CHEST that turns into the blow. `melee-clips.view.ts`
 * gives that chest 0.7 of the clip's own spine and it measures ~28°, and the pin
 * cannot see any of it: the drawn body rotates into the swing and the weapon
 * does not go with it.
 *
 * That divergence is most of why the arc reads as passing beside the player
 * rather than in front of them. Measured at the strike's peak, the head sits
 * 0.36 m out to the right at 1.09 m forward; turned with the chest it crosses
 * to −0.09 and reaches 1.14. Swept live against the drawn hand rather than set
 * to the chest's number, because what matters is whether the arm can still
 * reach what the pin asks for.
 */
const SWING_YAW = 0.32

/**
 * …and the TILT that decides how much of the stroke is height and how much is
 * width. A turn about the arm root's FORWARD axis, ramped in over the swing so
 * the opening is untouched and only the finish moves.
 *
 * The clip finishes its own arc 0.50 m ABOVE the shoulder, which is over the
 * head — a blow that passes through where a skull was rather than across it,
 * and a recovery that has to fall a long way back to the carry. 0.61 rad swings
 * the finish down and left to 0.14 m above the shoulder and 0.41 m across the
 * centreline: a little over shoulder height, which is the height a one-handed
 * axe actually finishes at.
 *
 * About `SHOULDER`, like every other turn in this file, so the reach the arm is
 * asked for does not change — and RAMPED rather than held, because at t 0 the
 * stroke has to still be sitting on the carry.
 */
const SWING_ACROSS = 0.705

/**
 * THE LIVE WINDOW'S OWN FALL — 1 at `hitFrom`, 0 at `hitTo`, smooth between.
 *
 * The shared half of two envelopes that are otherwise different shapes: the
 * lead's HUMP climbs through the wind-up and then lets go, and the charge's
 * lift HOLDS through the wind-up and then lets go. Only the first half differs,
 * and stating the let-go once is what keeps them the same let-go — they both
 * describe the same physical fact, which is an arm spending what it wound up
 * over the length of the blow.
 */
const fallAcrossWindow = (a: Strike, t: number): number =>
  t <= a.hitFrom ? 1
  : t >= a.hitTo ? 0
  : 1 - smoothstep((t - a.hitFrom) / (a.hitTo - a.hitFrom))

/**
 * WHERE THE WEAPON IS AT TICK `t` OF THE SWING — the ONE definition, so the
 * holder's drive and a remote replica's derived placement cannot disagree.
 *
 * They did once: each composed the arc itself, and every knob added here would
 * have had to be added there too.
 */
export function strikePose(a: Strike, t: number, charge = 0): { pos: V3; rot: Q4 } {
  const seg = swingAt(a, t)
  const arc = clipArc(seg.clip, seg.p, GRIP)
  const yawW =
    t < a.hitFrom ? smoothstep(t / a.hitFrom)
    : t <= a.hitTo ? 1
    : 1 - smoothstep(Math.min(1, (t - a.hitTo) / Math.max(1, a.ticks - a.hitTo)))
  const yawed = turnAbout(arc, SHOULDER, [0, 1, 0], SWING_YAW * yawW)
  let pos = yawed.pos
  let rot = yawed.rot
  // The tilt that trades height for width — see `SWING_ACROSS`. Ramps to full
  // by `hitTo` and HOLDS, because letting it unwind would lift the axe back
  // over the head during the recovery, which is the shape it exists to remove.
  //
  // Applied HERE and not with the charge's lift at the end, even though both
  // are turns about `SHOULDER` about the same axis and folding them into one
  // angle is the obvious simplification. It was tried: the two compose
  // differently either side of the lead and the draw-back, and the merged arc
  // runs up to 0.16 m further across at mid-swing (lat 0.694 → 0.537 at t 11)
  // while landing in exactly the same place. That is a feel change wearing a
  // refactor's clothes, so it is not one — but the merged version is arguably
  // the more coherent design (a body turn should carry what the hand is
  // already holding), and it is the first thing to try in the next tuning
  // pass, with eyes on it. See docs/melee.md, "Still open".
  {
    const acrossW = smoothstep(Math.min(1, t / a.hitTo))
    const tilted = turnAbout({ pos, rot }, SHOULDER, [0, 0, 1], SWING_ACROSS * acrossW)
    pos = tilted.pos
    rot = tilted.rot
  }
  // THE LEAD — tip the head toward the stroke before the clip's own forearm
  // gets there. About the GRIP: the hand is where the arm put it, and it is the
  // axe that turns in it.
  const lead = a.leadPitch ?? 0
  if (lead !== 0 && t < a.hitTo) {
    // A HUMP, not a ramp, and for the same reason `windPull` is one: at zero it
    // has to leave both rest poses alone. Held from the first tick instead, the
    // up-cut no longer opened on the carry and the chop started 0.46 m lower
    // than its own arc — tipping the head about the grip MOVES the head, so a
    // lead that is on at t 0 is a lead that has eaten the swing's own height.
    const w = t <= a.hitFrom ? smoothstep(t / a.hitFrom) : fallAcrossWindow(a, t)
    const tip = qAxisAngle([1, 0, 0], lead * w)
    const palm = vAdd(pos, qRotate(rot, GRIP))
    rot = qMul(tip, rot)
    pos = vSub(palm, qRotate(rot, GRIP))
  }
  const wind = a.windTicks ?? a.hitFrom
  if (t < wind) {
    // …and the draw-back, on a half-sine that opens and closes at zero.
    const w = dSin((Math.PI * t) / wind)
    pos = vAdd(pos, vScale(a.windPull, w))
  }
  // THE CHARGE'S LIFT — held through the wind-up, unwound across the live
  // window. That shape is the whole mechanic, and it is worth being exact about
  // why it is not simply a rotation of the arc:
  //
  // Holding it flat would raise the START and the FINISH together, so a charged
  // swing would be the same stroke happening higher up and would sail over
  // everything. Unwinding it to zero by `hitTo` pins the finish where the clip
  // puts it and lets only the opening move, so the arcs FAN from a common end
  // point — a tap rises steeply from the hip, a full charge comes across at
  // neck height, and every hold between them is a different line into the same
  // recovery.
  //
  // Held through the wind-up first, because the swing has to start from where
  // the player was actually holding the axe. Unwinding from t 0 would drop the
  // arm during the anticipation and throw the raise away before the blow used
  // it.
  //
  // The unwind is a smoothstep and that was SWEPT, not assumed. At full charge
  // the head dips 0.11 m early in the window, because the lift falls away
  // faster than the clip's own arc rises to replace it. Holding the lift longer
  // before unwinding makes it worse rather than better (the same drop, steeper:
  // −0.12 at 0.4 of the window, −0.14 at 0.6), and so does unwinding faster
  // (−0.16 for a square-root fall, −0.16 for a cubic). Smoothstep's −0.064 per
  // tick is the shallowest of everything tried, and what is left reads as the
  // blade dipping before it drives up into the neck.
  //
  // And applied LAST — after the lead and after the draw-back — because it is
  // an ARM raising, which carries everything hanging off it rigidly. Rotating
  // the raw arc instead let the lift's turn about Z fight the lead's tip about
  // X: measured, a quarter charge then opened 0.011 m LOWER than no charge at
  // all, which is a fan the player cannot learn to aim. Leaving the draw-back
  // outside it was the same bug in the reach, worth 0.0085 m of hand off the
  // haft. At zero charge this is the identity, so the tap is untouched.
  if (charge > 0) {
    const liftW = fallAcrossWindow(a, t)
    // The COCK unwinds faster than the raise does, and over the wind-up rather
    // than the window: a wound-up arm uncocks INTO the blow, so by the time the
    // edge is travelling the axe is back along the stroke rather than still
    // stood up beside the ear. Carried at full through the wind-up instead, the
    // drawn hand came 0.26 m off the haft against 0.13 without it — the arm was
    // being asked to swing from a pose it had already left.
    const w = smoothstep(charge)
    const uncock = a.hitFrom > 0 ? 1 - smoothstep(Math.min(1, t / a.hitFrom)) : 0
    const lifted = applyLift({ pos, rot }, w * liftW, kneeOf(w) * uncock)
    pos = lifted.pos
    rot = lifted.rot
  }
  return { pos, rot }
}

/** Yaw-frame pose → world, against the wielder's body. */
const toWorld = (w: WielderCtx, p: { pos: V3; rot: Q4 }): { pos: V3; rot: Q4 } => ({
  pos: vAdd(w.bodyPos, qRotate(w.yaw, p.pos)),
  rot: qMul(w.yaw, p.rot),
})

export default defineEntity({
  // A hip slot, and that IS the cost. `tool` has been in `PLAYER_SLOTS` since
  // the gear work and never had a taker; taking it means the axe and a sidearm
  // compete for the same belt, which is what "it takes a weapon slot" should
  // mean. The rot lays it head-down in the holster.
  attach: { fits: ['tool'], rot: qAxisAngle([1, 0, 0], 2.7) },
  wieldable: {
    // Not a barrel — the bit. Effects and the shot record hang off it, which
    // for this weapon is where the damage came from rather than where it left.
    muzzle: HEAD_POINT,
    // ONE HAND. `support`/`supportRest` are deliberately absent, and the source
    // agrees: measured, every clip in the melee set leaves the off hand free
    // (hand separation runs a 0.4–1.5 m spread where a real two-handed hold
    // sits at a constant 0.19).
    grip: GRIP,
    gripRot: HAFT_GRIP_ROT,
    // The swing window (ADR 0074) — the body cannot see this weapon's script
    // state, and an axe swung by a body standing still is the failure this bit
    // exists to prevent.
    swingFlag: MeleeFlags.SWING,
    // …and the bits the BODY poses from: guarding, and which swing is running.
    stanceMask: MELEE_STANCE_MASK,
    // The impact rides the one-shot lane the way a gun's shot does, so a
    // teammate's hit reads and sounds without anything new on the wire.
    fireAction: ACTION_IMPACT,
    // No `mount`: an axe seats against nothing. Leaving it off is what keeps
    // the rig out of `mountWeapon` entirely — the pin owns the pose, which for
    // a weapon whose arc is its hitbox is the only correct owner.
    //
    // FIRST PERSON is authored, like every weapon's: the third-person carry
    // hangs the axe below the camera where it cannot be seen at all.
    viewmodel: {
      pos: [0.3, -0.42, -0.62],
      aimPos: [0.16, -0.3, -0.66],
      rot: qMul(qAxisAngle([1, 0, 0], 0.45), qAxisAngle([0, 0, 1], -0.35)),
      aimRot: qMul(qAxisAngle([1, 0, 0], 0.15), qAxisAngle([0, 0, 1], -0.5)),
      // One hand on a haft is one hand; there is no support socket to draw.
      hideSupport: true,
    },
    // Rest carry + holster, in the wielder's yaw frame. The carry is the
    // clip's, resolved once at module load so the pawn's own hang/mantle pin
    // (which reads these) puts the axe where the swing would start.
    holdAnchor: restPose(0, 0, 0).pos,
    holdTilt: 0,
    // Behind the right hip, head down, clear of the pawn capsule (r 0.32) —
    // the same clearance rule the deagle's holster records.
    holsterAnchor: [0.28, -0.1, 0.3],
    holsterTilt: 2.7,
  },
  parts: {
    body: {
      // The whole weapon's envelope: head width, full length, head depth. A
      // collision proxy for a dropped or thrown axe — never the thing that
      // cuts, which is HEAD_POINT sweeping its arc.
      geometry: box(0.1, 0.78, 0.11),
      density: 1,
      extraMass: 1.4, // prim volume is nothing; this is a one-handed axe's real heft
      friction: 0.7,
      color: BLACK_DEEP,
    },
  },
  state: (): AxeState & Record<string, unknown> => ({
    ...shotState(),
    ...swingState(),
    readyW: 0,
    lagPitch: 0,
    lagRoll: 0,
    rearm: -1,
    down: false,
    charge: 0,
    charged: 0,
    blendTicks: 0,
    blendLen: 1,
    blendFrom: [0, 0, 0],
    blendFromRot: [0, 0, 0, 1],
    prevUse: false,
    lastUseTick: -999,
  }),
  onUse: (ctx: Ctx, w: WielderCtx): void => {
    const st = ctx.state as unknown as AxeState
    const axe = ctx.part('body')

    if (w.drop) {
      axe.setVelocity(vAdd(w.vel, vAdd(vScale(w.fwd, TOSS_SPEED * 0.8), [0, 2.2, 0])))
      axe.setAngvel([4, 0, 1]) // a thrown axe tumbles; that is most of what makes it read as one
      st.prevUse = false
      st.t = -1
      return
    }

    if (w.stow) {
      // A notification, not a drive: settle and return. A swing in flight is
      // abandoned rather than finished — the hands are being asked for.
      st.t = -1
      st.rearm = -1
      ctx.setAnim(0, 0)
      st.prevUse = false
      return
    }

    // Fresh equip: sweep from wherever it lay. Same shape as the guns' draw,
    // and it rides the same blend the arc handovers use.
    if (ctx.tick - st.lastUseTick > 1) {
      st.blendTicks = DRAW_TICKS
      st.blendLen = DRAW_TICKS
      st.blendFrom = axe.position()
      st.blendFromRot = axe.rotation()
      st.readyW = 0
      st.t = -1
      st.rearm = -1
      st.headSeen = false
      st.lagPitch = 0
      st.lagRoll = 0
      st.prevUse = w.use
    }
    st.lastUseTick = ctx.tick

    st.prevUse = w.use

    // --- Start or end the swing.
    if (st.t < 0) {
      if (st.rearm > 0) st.rearm--
      const armed = st.blendTicks === 0 && st.rearm <= 0
      // HELD RAISES, RELEASED SWINGS — and that replaces the old auto-repeat,
      // where holding the button swung again every `rearm` ticks. The two
      // cannot coexist: a hold that re-fires can never also be a hold that
      // loads, because the first repeat spends the charge the player is still
      // building. What the repeat was FOR — a panicking player who holds the
      // button and expects blows — the charge answers better, since the held
      // button now visibly does something the whole time it is held.
      //
      // The raise is NOT gated on `armed`, and that is a bug this had before it
      // was watched in the studio: charging behind the re-arm beat meant a
      // player who held the button through a swing's recovery lost the first
      // twenty ticks of their next charge, silently, having done nothing wrong.
      // Measured at the time — a hold begun at t 785 was still only 0.35 at
      // t 818. The beat is there to stop a machine-gun mash, which is about
      // when a blow may LAND, not about when an arm may start lifting.
      if (w.use) st.charge = Math.min(1, st.charge + 1 / CHARGE_TICKS)
      else if (st.charge > 0 && armed) {
        // WHICH strike is the guard's answer: raised, LMB chops; hanging, LMB
        // swings up. Latched into `st.down` for the whole arc, because the
        // guard weight eases out underneath it the moment the swing begins.
        startSwing(ctx, st, axe, st.readyW > GUARD_ARMED, st.charge)
        st.charge = 0
      }
      // …and a release that lands DURING the beat keeps its charge rather than
      // dropping it, so the swing fires the moment the weapon is free. Letting
      // it evaporate instead punishes the player for the recovery of a blow
      // they already committed to.
    } else {
      st.t++
      if (st.t >= strikeOf(st).ticks) {
        st.t = -1
        st.rearm = REARM_TICKS
        // …and ease the pin home rather than snapping to the carry, which is
        // what a swing ending used to do: `blendTicks` was armed on the way IN
        // to an arc and never on the way out.
        st.blendFrom = axe.position()
        st.blendFromRot = axe.rotation()
        st.blendTicks = strikeOf(st).blendOut
        st.blendLen = strikeOf(st).blendOut
      }
    }

    // --- The guard (RMB), and it eases WHILE A SWING RUNS, which is the whole
    //     timing game. The weight only moves the rest pose, so nothing fights
    //     the arc — but it means a player who commits to the guard before the
    //     up-stroke lands finds the arm already up when it ends, ready to chop,
    //     and one who lets go finds the axe falling back to the carry.
    st.readyW += ((w.aim ? 1 : 0) - st.readyW) * READY_EASE
    if (st.readyW < 1e-4) st.readyW = 0
    else if (st.readyW > 1 - 1e-4) st.readyW = 1

    // The charge rides the flags so a replica raises its arm to the same height
    // — the RUNNING swing's latched value while one is live, the building one
    // otherwise.
    ctx.setAnim(
      0,
      meleeFlags(st, st.readyW > GUARD_ARMED, st.down, st.t >= 0 ? st.charged : st.charge),
    )

    // --- The carry's inertial trail. Yaw-LOCAL velocity, so the axe trails the
    //     direction the body is actually going rather than a world axis; eased,
    //     so it settles instead of tracking. Zero while swinging — the arc owns
    //     the weapon and a trail fighting it would drag the blade off its path.
    const vLocal = qRotate(qConj(w.yaw), w.vel)
    const wantPitch = st.t < 0 ? clamp(vLocal[2] * CARRY_LAG_GAIN, -CARRY_LAG_MAX, CARRY_LAG_MAX) : 0
    const wantRoll = st.t < 0 ? clamp(-vLocal[0] * CARRY_LAG_GAIN, -CARRY_LAG_MAX, CARRY_LAG_MAX) : 0
    st.lagPitch += (wantPitch - st.lagPitch) * CARRY_LAG_EASE
    st.lagRoll += (wantRoll - st.lagRoll) * CARRY_LAG_EASE

    // --- The pin. Swinging, the weapon walks the same clip the drawn body is
    //     about to be posed from; otherwise it holds the carry.
    const local =
      st.t >= 0
        ? strikePose(strikeOf(st), st.t, st.charged)
        : restPose(st.readyW, st.lagPitch, st.lagRoll, st.charge)
    const world = toWorld(w, local)
    let pos = world.pos
    let rot = world.rot
    if (st.blendTicks > 0) {
      st.blendTicks--
      const d = smoothstep(1 - st.blendTicks / st.blendLen)
      pos = vLerp(st.blendFrom, pos, d)
      rot = qNlerp(st.blendFromRot, rot, d)
    }
    axe.setPosition(pos)
    axe.setRotation(rot)
    // The wielder's velocity, not the pin's delta — the same reason the guns
    // give: a real per-tick velocity makes the step overshoot a pin that is
    // being set every tick, and the body shakes.
    axe.setVelocity(w.vel)
    axe.setAngvel([0, 0, 0])

    // --- The strike. Every tick of the live window, because the edge is
    //     somewhere new on each of them.
    if (st.t >= 0) {
      const a = strikeOf(st)
      const head = vAdd(pos, qRotate(rot, HEAD_POINT))
      if (st.t >= a.hitFrom && st.t <= a.hitTo) {
        // What the hold was worth. Scaled here rather than baked into the
        // `Strike` because the arc is the same arc — only the blow landing at
        // the end of it is heavier.
        const res = sweepHit(
          ctx,
          w,
          st,
          head,
          EDGE_RADIUS,
          st.charged > 0
            ? {
                ...a,
                damage: a.damage * (1 + (CHARGE_DAMAGE - 1) * st.charged),
                impulse: a.impulse * (1 + (CHARGE_IMPULSE - 1) * st.charged),
              }
            : a,
        )
        if (res.hit > 0) {
          // The shot record is the generic weapon→feedback contract
          // (`WeaponStateView`): filling it in buys the impact burst, the flesh
          // bleed, the hitmarker and the kill watch with nothing weapon-shaped
          // about them. What it does NOT buy is a tracer — the view opts out
          // (`ShotSpec.tracer: false`), because an axe has a hit and no muzzle.
          recordShot(st, ctx.tick, {
            from: vAdd(pos, qRotate(rot, GRIP)),
            to: res.point,
            hit: res.hit,
            ref: res.ref,
            surface: res.surface,
            normal: [0, 1, 0],
            still: false,
          })
          ctx.triggerAnim(ACTION_IMPACT)
        }
      } else {
        // Outside the window the edge is still moving, and the next window has
        // to start from where it actually is — not from where it was when the
        // last one closed.
        st.prevHead = head
        st.headSeen = true
      }
    }
  },
  // A remote replica derives the axe from the wielder's own smoothed body
  // rather than physics-simulating a streamed pin between packets. The SWING is
  // replicated (that is what `swingFlag` is), so a teammate's arc is the same
  // arc — but the tick-accurate clock is not, so the pose comes off the eased
  // flag rather than off a countdown this replica does not have.
  onDerivePlacement: (ctx: Ctx, w: WielderCtx): { pos: V3; rot: Q4 } => {
    // Nothing reads the holder's own swing state here on purpose: on a replica
    // it is a stale local copy (the real script runs on the holder), which is
    // the whole reason the flags ride the wire. Everything below comes from
    // `itemFlags` or from this replica's own scratchpad.
    const swinging = ((w.itemFlags ?? 0) & MeleeFlags.SWING) !== 0
    const prev = typeof ctx.state.remoteT === 'number' ? (ctx.state.remoteT as number) : -1
    const down = ((w.itemFlags ?? 0) & MeleeFlags.DOWN) !== 0
    const a = down ? STRIKE_DOWN : STRIKE_UP
    const t = swinging ? (prev < 0 ? 0 : Math.min(prev + 1, a.ticks)) : -1
    ctx.state.remoteT = t
    const rw = typeof ctx.state.remoteReady === 'number' ? (ctx.state.remoteReady as number) : 0
    const ready = ((w.itemFlags ?? 0) & MeleeFlags.GUARD) !== 0
    const nextReady = rw + ((ready ? 1 : 0) - rw) * READY_EASE
    ctx.state.remoteReady = nextReady < 1e-3 ? 0 : nextReady > 1 - 1e-3 ? 1 : nextReady
    const charge = chargeOf(w.itemFlags ?? 0)
    if (t < 0) return toWorld(w, restPose(ctx.state.remoteReady as number, 0, 0, charge))
    return toWorld(w, strikePose(a, t, charge))
  },
})

/** Enter attack `i` of the chain: announce it, arm a fresh hit set, and blend
 *  the pin out of wherever the weapon currently is. */
function startSwing(
  ctx: Ctx,
  st: AxeState,
  axe: { position(): V3; rotation(): Q4 },
  down: boolean,
  charge: number,
): void {
  st.down = down
  // The CHOP is not chargeable: it is launched from the guard, which is already
  // a raised arm, and a lift on top of it would drive the hand through the
  // shoulder. Holding the button before a chop simply chops.
  st.charged = down ? 0 : charge
  const blend = strikeOf(st).blendIn
  st.t = 0
  st.rearm = -1
  // A fresh set per swing is what makes one target take one hit however many
  // ticks the window is open.
  st.hits.length = 0
  st.headSeen = false
  st.blendFrom = axe.position()
  st.blendFromRot = axe.rotation()
  st.blendTicks = blend
  st.blendLen = blend
  ctx.triggerAnim(strikeOf(st).action)
}
