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
  clipArc,
  meleeFlags,
  swingAt,
  swingState,
  sweepHit,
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

/** The carry's own orientation, for the survey and the tests. */
export const carryRot = (): Q4 => restLocal().rot

const restLocal = (): { pos: V3; rot: Q4 } => {
  const a = clipArc(MELEE_SWING.clip, MELEE_SWING.from, GRIP, { reach: REST_REACH })
  const rot = qMul(a.rot, qAxisAngle([0, 1, 0], CARRY_ROLL_TRIM))
  // Rolling about the haft moves the grip socket off the palm, so the origin
  // moves back to put it where the clip had it.
  const palm = vAdd(a.pos, qRotate(a.rot, GRIP))
  return { pos: vSub(palm, qRotate(rot, GRIP)), rot }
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
const GUARD_PALM: V3 = [0.2, 0.15, -0.3] // yaw frame: out, chest height, in close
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
function restPose(readyW: number, lagPitch: number, lagRoll: number): { pos: V3; rot: Q4 } {
  const rest = restLocal()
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
 * WHERE THE WEAPON IS AT TICK `t` OF THE SWING — the ONE definition, so the
 * holder's drive and a remote replica's derived placement cannot disagree.
 *
 * They did once: each composed the arc itself, and every knob added here would
 * have had to be added there too.
 */
export function strikePose(a: Strike, t: number): { pos: V3; rot: Q4 } {
  const seg = swingAt(a, t)
  const arc = clipArc(seg.clip, seg.p, GRIP)
  // The turn ramps in over the wind-up and holds, so the carry is untouched and
  // the blow is delivered square.
  // WINDS IN AND OUT, the way a chest does. Held to the end instead, the swing
  // finishes turned and the blend home has to cross the turn as well as the
  // arc — measured, that put the drawn hand 0.15 m off the haft for the two
  // ticks after the window closed, while the swing itself stayed under 0.08.
  //
  // About the ARM ROOT, not the body's centreline: turning the arc about the
  // centreline swings the weapon away from a shoulder that did not move with
  // it, and the arm is then asked for reach it does not have (0.22 m off the
  // haft at 0.55 rad). About the shoulder the reach is invariant, which is both
  // what the IK needs and what a turning chest does to the arm hanging off it.
  const yawW =
    t < a.hitFrom ? smoothstep(t / a.hitFrom)
    : t <= a.hitTo ? 1
    : 1 - smoothstep(Math.min(1, (t - a.hitTo) / Math.max(1, a.ticks - a.hitTo)))
  const turn = qAxisAngle([0, 1, 0], SWING_YAW * yawW)
  let pos = vAdd(SHOULDER, qRotate(turn, vSub(arc.pos, SHOULDER)))
  let rot = qMul(turn, arc.rot)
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
    const w = t <= a.hitFrom
      ? smoothstep(t / a.hitFrom)
      : 1 - smoothstep((t - a.hitFrom) / (a.hitTo - a.hitFrom))
    const tip = qAxisAngle([1, 0, 0], lead * w)
    const palm = vAdd(pos, qRotate(rot, GRIP))
    rot = qMul(tip, rot)
    pos = vSub(palm, qRotate(rot, GRIP))
  }
  const wind = a.windTicks ?? a.hitFrom
  if (t >= wind) return { pos, rot }
  // …and the draw-back, on a half-sine that opens and closes at zero.
  const w = dSin((Math.PI * t) / wind)
  return { pos: vAdd(pos, vScale(a.windPull, w)), rot }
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

    const press = w.use && !st.prevUse
    st.prevUse = w.use

    // --- Start or end the swing.
    if (st.t < 0) {
      // A press swings immediately. A HELD button swings again once `rearm`
      // runs out, and that counter is the answer to a bug worth naming:
      // starting used to be edge-triggered only, so holding the button gave one
      // swing and then NOTHING until the player let go — which is exactly the
      // input a panicking player gives. Edged-only is still wrong the other way
      // (a weapon that cannot be stopped), so the held path pays a beat for it.
      if (st.rearm > 0) st.rearm--
      if (st.blendTicks === 0 && (press || (w.use && st.rearm === 0))) {
        // WHICH strike is the guard's answer: raised, LMB chops; hanging, LMB
        // swings up. Latched into `st.down` for the whole arc, because the
        // guard weight eases out underneath it the moment the swing begins.
        startSwing(ctx, st, axe, st.readyW > GUARD_ARMED)
      }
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

    ctx.setAnim(0, meleeFlags(st, st.readyW > GUARD_ARMED, st.down))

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
    const local = st.t >= 0 ? strikePose(strikeOf(st), st.t) : restPose(st.readyW, st.lagPitch, st.lagRoll)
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
        const res = sweepHit(ctx, w, st, head, EDGE_RADIUS, a)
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
    if (t < 0) return toWorld(w, restPose(ctx.state.remoteReady as number, 0, 0))
    return toWorld(w, strikePose(a, t))
  },
})

/** Enter attack `i` of the chain: announce it, arm a fresh hit set, and blend
 *  the pin out of wherever the weapon currently is. */
function startSwing(ctx: Ctx, st: AxeState, axe: { position(): V3; rotation(): Q4 }, down: boolean): void {
  st.down = down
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
