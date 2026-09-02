import {
  box,
  clamp,
  defineEntity,
  qAxisAngle,
  qConj,
  qMul,
  qNlerp,
  qRotate,
  smoothstep,
  vAdd,
  vLen,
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
  MELEE_COCKED,
  MELEE_DOWN,
  MELEE_HEAVY,
  MELEE_RIPOSTE,
  MELEE_STANCE_MASK,
  MELEE_SWING,
  MeleeFlags,
  REACH_MAX,
  REST_REACH,
  SHOULDER,
  chargeOf,
  clipArc,
  meleeFlags,
  swingAt,
  swingState,
  sweepEdge,
  trackEdge,
  turnAbout,
  type EdgeGeom,
  type Strike,
  type SwingState,
} from '../melee'
import { applyAxeOverlay, AXE_TUNE, guardRot } from './tune'

/**
 * THE AXE — the first up-close weapon, and the base every one-handed item after
 * it stands on (docs/melee.md, ADR 0089).
 *
 * Local frame: the haft runs along +Y with the head at the top, the cutting
 * face looks along −Z, and the origin sits at the collider's centre. That is
 * not the guns' convention and it should not be: a gun's business direction is
 * its barrel, and an axe's is perpendicular to its handle.
 *
 * ── WHAT MAKES THIS DIFFERENT FROM A GUN, IN ONE LINE ─────────────────────
 *
 * `fireShot` is aim-true, so a gun's drawn pose is decoration. **This weapon's
 * arc IS its hitbox.** Everything below follows: the pin walks a segment of a
 * mocap clip — every strike, since ADR 0090, because an authored arc put the
 * arm where no arm goes and a clip frame cannot — the EDGE sweeps the segment
 * it actually travelled and only cuts when it leads, and the body is told a
 * swing is happening so it can commit to it (ADR 0074).
 *
 * ── THE THREE VERBS (ADR 0089, re-sourced by ADR 0090) ────────────────────
 *
 *   tap LMB        → the QUICK CUT: a forehand chop down and across, from the
 *                    carry. The descending clip, edge first.
 *   hold LMB       → the arm rises into a COCKED stance, the wind-up clip's
 *                    own frame — fist across the chest, head over the left
 *                    shoulder; release → the OVERHEAD, the same fall as the
 *                    quick cut opened higher and played faster, turned to the
 *                    best target in front and lifted onto that target's head.
 *                    A full charge is the killing blow.
 *   hold RMB       → the GUARD. The pawn stops most of a frontal hit while it
 *                    is up (`WielderCtx.guard`).
 *   LMB in guard   → the RIPOSTE: the hook clip's forehand out of the block.
 *                    Low damage, an impulse over the stagger shelf.
 *
 * Every cut descends or goes across, so one roll serves them all and the edge
 * leads every one; the rising motion between strikes is a wind-up and hits
 * nothing (`MELEE_ROLL`).
 */

// --- The weapon, physically. A one-handed felling axe: 0.78 m from butt to
// crown, most of its 1.4 kg in the head. The sim box is a collision proxy for a
// dropped or thrown axe, not the shape that cuts — what cuts is the EDGE below.
/** Same array as `AXE_TUNE.grip` — the studio slides it and the IK follows. */
const GRIP: V3 = AXE_TUNE.grip
/** The head's centre of MASS — where effects hang and what the studio draws.
 *  Forward of the haft line because the head is single-bitted. */
export const HEAD_POINT: V3 = [0, 0.312, -0.07]
/**
 * THE EDGE (ADR 0089) — the cutting geometry, off the model (`view.ts`): the
 * bit's far face sits at z −0.205 and spans y 0.175…0.455, so heel, middle and
 * toe are three tracers along it; the poll's face is at z +0.086. The bit
 * faces −Z. Each tracer asks the broadphase with a 0.13 m ball — the steel's
 * depth plus a little, against the whole-head 0.30 the old sweep used, which
 * let the flat, the poll and the top of the haft all "cut".
 */
export const EDGE: EdgeGeom = {
  edge: [
    [0, 0.19, -0.205],
    [0, 0.315, -0.205],
    [0, 0.44, -0.205],
  ],
  poll: [0, 0.3, 0.086],
  edgeNormal: [0, 0, -1],
  radius: 0.13,
}

/**
 * THE CARRY — frame 0 of the source's opener, plus a roll and a turn about the
 * arm root. There is no second authored rest: the first tick of a swing is the
 * last tick of standing still.
 */
const restLocal = (reach = REST_REACH): { pos: V3; rot: Q4 } => {
  const a = clipArc(MELEE_SWING.clip, MELEE_SWING.from, GRIP, { reach })
  const rot = qMul(a.rot, qAxisAngle([0, 1, 0], AXE_TUNE.carryRollTrim))
  const palm = vAdd(a.pos, qRotate(a.rot, GRIP))
  return turnAbout(
    { pos: vSub(palm, qRotate(rot, GRIP)), rot },
    SHOULDER,
    AXE_TUNE.carrySwingAxis,
    AXE_TUNE.carrySwing,
  )
}

/** THE CARRY, MOVING — a hanging weight trails the body carrying it (inertia,
 *  not rhythm: the stride phase is a render quantity nothing streams here). */
const CARRY_LAG_GAIN = 0.07 // rad per m/s — a sprint is ~6 m/s, so ~24° of trail
const CARRY_LAG_MAX = 0.45
const CARRY_LAG_EASE = 0.12 // ~90% in 18 ticks: a swing settling, not a snap

/** Beat between swings while the button stays down — long enough that holding
 *  reads as a rhythm rather than a blur, short enough to feel automatic. */
const REARM_TICKS = 20
const DRAW_TICKS = 16 // equip sweep from where it lay (~0.27 s) — an axe is heavier than a pistol

// --- The action namespace (per-def, like every weapon's).
export const ACTION_SWING = 1
/** A cut CONNECTED — the meaty one. */
export const ACTION_IMPACT = 2
/** A heavy swing left the shoulder — a bigger whoosh than the quick one. */
export const ACTION_HEAVY = 3
/** The poll or the flat connected — a thud, not a cut. */
export const ACTION_BLUNT = 4

/** The last slice of a live window does not cut (Mordhau's rule, 15 %): a
 *  hit means the edge on its way through, never the handle at the end. */
const DEAD_TAIL = 0.15

/**
 * THE QUICK CUT — the descending clip, from the carry, edge first.
 *
 * `SwordRegularARec` p 0.30…0.80 falls 0.97 m from high-centre to low-right.
 * The walk up to its opening (`blendIn`) is the raise, and the fall is the
 * attack. Damage-wise it is two body hits or one to the head; its impulse
 * sits just over the stagger shelf.
 *
 * ── WHY THE WIND-UP HAS ITS OWN TICKS (ADR 0092) ──────────────────────────
 *
 * It shipped without them, and the shape that produced is worth stating
 * because every number here is set against it. The raise and the fall shared
 * one 26-tick clock, so the seven-tick blend had to cover the whole 1.72 m
 * from the hanging carry up to the clip's high opening — 32.3 m/s at its
 * peak — and the cut that followed fell 0.88 m at 5.0. **The wind-up was
 * 6.4× the speed of the strike**, and on a one-bitted axe the rise is the
 * stroke that leads with the POLL (`MELEE_ROLL`): mean bit·travel −0.50
 * over those ticks. What a player sees is the fastest thing on screen, so
 * the attack read as a backhand slap with the hammer face — reported as
 * exactly that, before any of this was measured.
 *
 * `hold` splits the clock. The raise gets 14 ticks to cover its 1.72 m and
 * the fall gets 10 to cover the clip's own 1.57, which inverts the ratio:
 * the strike is now the fast half, which is the whole of what makes a swing
 * read as a swing. Total 24 ticks against 26 — a hair SHORTER than what it
 * replaces, so the tap is no less responsive for being legible.
 *
 * `hitFrom` sits four ticks past the hold rather than on it: the clip's own
 * first frames are the head tipping over the top, and an edge that is live
 * before it is falling is an edge that cuts on the anticipation.
 */
export const STRIKE_QUICK: Strike = {
  ...MELEE_DOWN,
  ticks: 26,
  hold: 16, // the wind-up's own ticks — see above
  hitFrom: 19,
  hitTo: 24,
  windPull: [0, 0, 0],
  /**
   * Swept speed-weighted over the raise's own ticks — one where the head has
   * barely moved cannot read as anything, which is what an eye does — and
   * then priced at the DRAWN body, because a roll about the haft is free for
   * the head and is not free for the wrist:
   *
   *     windRoll        0    −1.00   −1.10   −1.25   −1.50
   *     bit·travel   −0.71   −0.23   −0.20   −0.10   +0.02
   *     wrist mean     75°     75°     76°     79°     83°
   *     frames at the
   *     cone          0.03    0.01    0.05    0.18    0.26
   *
   * −1.50 is where the blade goes up perfectly edge-on and it is not worth
   * having: a quarter of the tap's frames pin at `GRIP_WRIST_MAX`, which is
   * a hand cranked onto the haft for the length of every swing. −1.00 is the
   * whole of what is free — it is BETTER than no roll at the cone, because
   * the same turn that squares the blade also unwinds some of the carry's —
   * and it still takes the poll read from −0.71 to −0.23. The rest of the
   * distance is bought with the wind-up's own ticks instead, above.
   */
  windRoll: -1,
  blendIn: 16, // …and the walk up to the opening, over exactly those ticks
  blendOut: 8,
  damage: 55,
  impulse: 45,
  blunt: { damage: 15, impulse: 30, hitKind: 'blunt' },
  stop: 5,
  action: ACTION_SWING,
  hitKind: 'axe',
}

/**
 * THE OVERHEAD (ADR 0090) — the quick cut's own fall, opened a frame earlier
 * and played half again as fast, out of the cocked still. `MELEE_HEAVY` is
 * `SwordRegularARec` p 0.25…0.80: 18 ticks against the quick's 26 over a
 * longer span, so the head moves up to 0.13 m a tick and the sweep's
 * sub-stepping earns its keep. The aim (below) turns and lifts it onto a
 * head. Its blend-in is the THROW: four ticks from the fist across the chest
 * to the raised opening, around the shoulder.
 */
export const STRIKE_HEAVY: Strike = {
  ...MELEE_HEAVY,
  ticks: 14,
  hold: 6, // the throw's own ticks, on the quick cut's argument (ADR 0092)
  hitFrom: 8,
  hitTo: 13,
  windPull: [0, 0, 0],
  blendIn: 6,
  blendOut: 9,
  damage: 120,
  impulse: 60,
  blunt: { damage: 25, impulse: 45, hitKind: 'blunt' },
  stop: 12,
  action: ACTION_HEAVY,
  hitKind: 'axe',
}

/**
 * THE RIPOSTE — the attack from the block (ADR 0090): `MeleeHook`'s punch
 * out of a chest-high guard, a forehand across the front. A cut, but a
 * short one, and its point is the SHOVE: the impulse sits over the pawn's
 * `STAGGER_IMPULSE`, so what it buys is the space to swing something bigger.
 * `leadRoll` is the wrist turning the bit into the hook's travel — a punch
 * rolls the forearm ~63° off it (edge · travel 0.45, under the gate), and
 * without the wrist the gate would call the hit blunt.
 */
export const STRIKE_RIPOSTE: Strike = {
  ...MELEE_RIPOSTE,
  ticks: 12,
  hitFrom: 3, // the fist is still gathering at 2 — the head barely moves, and a still edge has no lead
  hitTo: 10,
  offset: [0, -0.3, 0], // see MELEE_RIPOSTE: the punch, brought down to the face
  windPull: [0, 0, 0],
  // Swept over the live window: −1.0 reads 0.94 on its worst tick, −0.8
  // reads 0.89, 0 reads 0.38 (a blunt hit under the gate), +0.4 turns the
  // poll in. 46° of wrist is what a hand does turning a hatchet's bit into
  // a hook.
  leadRoll: -0.8,
  blendIn: 3, // dropped, the hook opens within 0.03 m of the guard's own palm
  blendOut: 8, // …and settles back onto the guard from far right and low
  damage: 35,
  impulse: 55,
  blunt: { damage: 15, impulse: 45, hitKind: 'blunt' },
  stop: 4,
  action: ACTION_SWING,
  hitKind: 'axe',
}

type Kind = 'quick' | 'heavy' | 'riposte'
const strikeOf = (st: { kind: Kind }): Strike =>
  st.kind === 'heavy' ? STRIKE_HEAVY : st.kind === 'riposte' ? STRIKE_RIPOSTE : STRIKE_QUICK

const READY_EASE = 0.22 // ~90% in 10 ticks: a lift, not a snap
/** Past halfway the player has committed to the block, so LMB means the bash. */
const GUARD_ARMED = 0.5
/** How much of a frontal hit the raised guard stops (`WielderCtx.guard`). */
const GUARD_BLOCK = 0.65

const guardLocal = (): { pos: V3; rot: Q4 } => {
  const rot = guardRot()
  return { pos: vSub(AXE_TUNE.guardPalm, qRotate(rot, GRIP)), rot }
}

interface AxeState extends ShotState, SwingState {
  /** Eased carry↔block raise (RMB). Holder-only, like the guns' recoil. */
  readyW: number
  /** Which strike is running. Latched at the press: the arc must not change
   *  identity halfway. */
  kind: Kind
  /** Eased inertial trail on the CARRY, in the yaw frame. Holder-only. */
  lagPitch: number
  lagRoll: number
  /** Ticks before a HELD button may swing again. -1 while a swing is running
   *  or when nothing is pending. */
  rearm: number
  /** Pin blend out of wherever the weapon was, in the YAW frame — the draw
   *  sweep and the arc handovers share it, because they are the same problem. */
  blendTicks: number
  blendLen: number
  blendFrom: V3
  blendFromRot: Q4
  prevUse: boolean
  lastUseTick: number
  /** How far the held attack has raised the arm, 0…1. */
  charge: number
  /** …and the value the RUNNING swing was released at. */
  charged: number
  /** The overhead's aim, latched at release: a yaw about the shoulder onto
   *  the target's bearing, and a lift onto its head (ADR 0089). Zero for an
   *  overhead that found nothing to aim at. */
  warpQ: Q4
  warpDy: number
  warpDz: number
}

// --- THE CHARGE (attack held) -------------------------------------------
/**
 * How long the arm takes to come up into the cocked stance, in ticks. 34
 * (0.57 s) is long enough that a full overhead is a DECISION a zombie had time
 * to close on, short enough that holding it is not a wait. A tap releases at
 * 1/34 of a raise, which is the quick cut.
 */
const CHARGE_TICKS = 34
/** Below this much charge a release is the quick cut, not a stunted overhead:
 *  the cut a tap wants, and a hold that changed its mind. */
const CHARGE_COMMIT = 0.3
/** What a full charge is WORTH on top of the overhead's own table. */
const CHARGE_DAMAGE = 1.25
const CHARGE_IMPULSE = 1.2

// --- THE AIM (ADR 0089): the overhead turns to the best target and warps
//     its line onto that target's head. Bounded, so a good aim is rewarded and
//     a rough one is helped, and nothing pulls the wielder anywhere — New
//     World's homing-miss bug is what a pull-in longer than reach produces.
const AIM_RANGE = 1.8 // m from the body centre a target may be picked from
const AIM_CONE = 0.7 // cos 45°: how far off the look a target may stand
const AIM_YAW_COS = 0.9397 // cos 20°: the most the line turns to meet it
const AIM_YAW_SIN = 0.342
const AIM_LIFT_MAX = 0.25 // m the strike key lifts or drops onto the head
const AIM_REACH_MAX = 0.12 // m the strike key reaches further forward
/** Where the overhead puts the HEAD in the middle of its live window,
 *  unaimed, yaw frame — what the aim measures its turn and lift from. */
const strikeHeadOf = (a: Strike): V3 => {
  const p = strikePose(a, Math.round((a.hitFrom + a.hitTo) / 2))
  return vAdd(p.pos, qRotate(p.rot, HEAD_POINT))
}

/** THE STEP-IN: a one-shot forward velocity on the overhead's release, scaled
 *  by charge, so the edge reaches past a zombie's own swipe for once. The
 *  pawn applies it once and its movement blend settles it — a lunge. */
const LUNGE_SPEED = 3.2

/**
 * WHERE THE RAISE PASSES ON ITS WAY TO THE COCK, and why it has to pass
 * anywhere at all (ADR 0092).
 *
 * The hold used to go straight from the carry to `MELEE_COCKED`, around the
 * shoulder, in one blend. Both ends are honest poses and the path between
 * them is not: `palmBlend` walks the DIRECTION from the arm root, the carry
 * hangs straight down and the cock sits up and to the LEFT, so the short way
 * round is down → left → up. Measured on the shipped raise, the axe head
 * held knee height (y −0.42) while it crossed from 0.62 m outboard to dead
 * centre — it swept across the front of the legs before it rose at all, and
 * the palm did not leave hip height until the hold was 40% in. Reported as
 * the arm raising in the wrong direction, which is exactly what it was.
 *
 * The via is the QUICK CUT'S OWN OPENING FRAME: the axe up in front, head at
 * shoulder height on the carrying side. So a hold's first half IS a tap's
 * raise — which is the right thing for a button that cannot yet know which
 * it is going to be — and only the second half carries the fist across to
 * the left shoulder, at head height, where a bat is cocked. The body agrees
 * without being told: `melee-clips.view.ts` fades the cocked clip in over
 * `band(charge, 0.45, 0.95)`, the same second half.
 */
const CHARGE_VIA = 0.5

/**
 * The cocked stance, raised from the carry by charge through that via:
 * `MELEE_COCKED`, a mocap frame — the fist across the chest before the left
 * shoulder, the head high over that shoulder and in front of the body. Both
 * legs go AROUND the shoulder (`palmBlend`), so the palm stays in front of
 * the shoulder plane and inside the arm's reach the whole way, pinned by
 * `axe.test.ts`.
 */
export const chargeRestPose = (charge: number): { pos: V3; rot: Q4 } => {
  const rest = restLocal()
  if (charge <= 0) return rest
  const w = smoothstep(charge)
  const via = clipArc(MELEE_DOWN.clip, MELEE_DOWN.from, GRIP)
  return w <= CHARGE_VIA
    ? palmBlend(rest, via, w / CHARGE_VIA)
    : palmBlend(via, clipArc(MELEE_COCKED.clip, MELEE_COCKED.from, GRIP), (w - CHARGE_VIA) / (1 - CHARGE_VIA))
}

/**
 * The pose the weapon holds when it is not swinging: the carry, trailed by its
 * own inertia, raised by charge, lifted into the guard. Shared by the holder's
 * own drive and the derived placement on a remote replica, so both agree.
 */
export function restPose(
  lagPitch: number,
  lagRoll: number,
  charge = 0,
  readyW = 0,
): { pos: V3; rot: Q4 } {
  const rest = chargeRestPose(charge)
  const palm = vAdd(rest.pos, qRotate(rest.rot, GRIP))
  const rot = qMul(qMul(qAxisAngle([1, 0, 0], lagPitch), qAxisAngle([0, 0, 1], lagRoll)), rest.rot)
  const carry = { pos: vSub(palm, qRotate(rot, GRIP)), rot }
  if (readyW <= 0) return carry
  const g = guardLocal()
  const w = smoothstep(readyW)
  return { pos: vLerp(carry.pos, g.pos, w), rot: qNlerp(carry.rot, g.rot, w) }
}

/** The pin the sim would write for this weapon state — so the studio can draw
 *  the live tune without a re-seek (ADR 0075). Same function `onUse` calls. */
export function axeLocal(st: {
  t: number
  charged: number
  charge: number
  lagPitch: number
  lagRoll: number
  readyW?: number
  kind?: Kind
  warpQ?: Q4
  warpDy?: number
  warpDz?: number
}): { pos: V3; rot: Q4 } {
  return st.t >= 0
    ? strikePose(strikeOf({ kind: st.kind ?? 'quick' }), st.t, st.charged, st.warpQ, st.warpDy, st.warpDz)
    : restPose(st.lagPitch, st.lagRoll, st.charge, st.readyW ?? 0)
}

type StrikeTune = {
  windPull: V3
  windTicks: number | undefined
  windRoll: number | undefined
  leadPitch: number | undefined
  leadRoll: number | undefined
  stop: number | undefined
  blendIn: number
  blendOut: number
}
const snapshotStrike = (s: Strike): StrikeTune => ({
  windPull: [s.windPull[0], s.windPull[1], s.windPull[2]],
  windTicks: s.windTicks,
  windRoll: s.windRoll,
  leadPitch: s.leadPitch,
  leadRoll: s.leadRoll,
  stop: s.stop,
  blendIn: s.blendIn,
  blendOut: s.blendOut,
})
export const STRIKE_QUICK_ORIGIN = snapshotStrike(STRIKE_QUICK)
export const STRIKE_HEAVY_ORIGIN = snapshotStrike(STRIKE_HEAVY)
export const STRIKE_RIPOSTE_ORIGIN = snapshotStrike(STRIKE_RIPOSTE)
export function restoreStrikeTune(s: Strike, o: StrikeTune): void {
  s.windPull = [o.windPull[0], o.windPull[1], o.windPull[2]]
  s.windTicks = o.windTicks
  s.windRoll = o.windRoll
  s.leadPitch = o.leadPitch
  s.leadRoll = o.leadRoll
  s.stop = o.stop
  s.blendIn = o.blendIn
  s.blendOut = o.blendOut
}

/**
 * WHERE THE WEAPON IS AT TICK `t` OF THE SWING — the ONE definition, so the
 * holder's drive and a remote replica's derived placement cannot disagree.
 *
 * A clip strike walks the clip and turns it into the blow about the arm root
 * (`swingYaw`); an authored strike walks its keys, with the overhead's aim —
 * a yaw about the shoulder and a lift of its strike keys — applied on top.
 */
export function strikePose(
  a: Strike,
  t: number,
  charge = 0,
  warpQ: Q4 = [0, 0, 0, 1],
  warpDy = 0,
  warpDz = 0,
): { pos: V3; rot: Q4 } {
  const seg = swingAt(a, t)
  const arc = clipArc(seg.clip, seg.p, GRIP)
  /**
   * THE CHEST'S TURN INTO THE BLOW — and its ramp, which changed twice for
   * two different reasons (ADR 0092).
   *
   * It now starts at the end of the WIND-UP rather than at tick 0. A strike
   * with no hold is the old expression exactly; with one, the difference is
   * the point: a body turns into a cut, it does not turn while it is lifting
   * the axe. Measured, carrying the yaw through the raise put the head 0.27 m
   * further across the body at the top — 0.27 m the wind-up then had to fling
   * it, on the stroke whose wind-up was already the fastest thing on screen.
   *
   * And it no longer UNWINDS inside the strike. It used to fall back to zero
   * over `ticks - hitTo`, which is an envelope whose length is an accident of
   * where the live window happens to close: at four ticks it was a follow-
   * through and at one it was a 0.19 m sideways snap on the final frame. The
   * return home already has an owner — `blendOut`, which walks the whole pose
   * back to the carry around the shoulder — so the turn is simply held to the
   * end and handed over. One fewer envelope, and the recovery is the same
   * shape however the window is tuned.
   */
  const wind = a.hold ?? 0
  const yawW = smoothstep(Math.max(0, t - wind) / Math.max(1, a.hitFrom - wind))
  const yawed = turnAbout(arc, SHOULDER, [0, 1, 0], AXE_TUNE.swingYaw * yawW)
  let pos = yawed.pos
  let rot = yawed.rot
  const lead = a.leadPitch ?? 0
  const roll = a.leadRoll ?? 0
  if (lead !== 0 || roll !== 0) {
    // Two envelopes. The PITCH is a catch-up — full at the first live tick,
    // gone by the last, because by then the clip's own forearm has rotated
    // into the stroke. The ROLL is a wrist HELD through the cut: in over the
    // wind-up, full across the live window, released over the recovery.
    const wIn = a.hitFrom > 0 ? smoothstep(Math.min(1, t / a.hitFrom)) : 1
    const wLead = t <= a.hitFrom ? wIn : t < a.hitTo ? 1 - smoothstep((t - a.hitFrom) / (a.hitTo - a.hitFrom)) : 0
    const wRoll = t <= a.hitTo ? wIn : 1 - smoothstep(Math.min(1, (t - a.hitTo) / Math.max(1, a.ticks - a.hitTo)))
    const palm = vAdd(pos, qRotate(rot, GRIP))
    if (lead !== 0) rot = qMul(qAxisAngle([1, 0, 0], lead * wLead), rot)
    // About the weapon's OWN haft — a post-multiply — so the grip, which sits
    // on that axis, is where it was and only the bit turns.
    if (roll !== 0) rot = qMul(rot, qAxisAngle([0, 1, 0], roll * wRoll))
    pos = vSub(palm, qRotate(rot, GRIP))
  }
  // THE WIND-UP'S ROLL (ADR 0092): the bit carried edge-on up through the
  // raise, unwound over the ticks between the hold and the first live one.
  // About the weapon's OWN haft, post-multiplied, so the palm the raise put
  // there does not move and only the head turns.
  const wr = a.windRoll ?? 0
  if (wr !== 0 && t < a.hitFrom) {
    const w = t <= wind ? 1 : 1 - smoothstep((t - wind) / Math.max(1, a.hitFrom - wind))
    if (w > 0) {
      const palm = vAdd(pos, qRotate(rot, GRIP))
      rot = qMul(rot, qAxisAngle([0, 1, 0], wr * w))
      pos = vSub(palm, qRotate(rot, GRIP))
    }
  }
  const pullTicks = a.windTicks ?? a.hitFrom
  if (t < pullTicks && (a.windPull[0] !== 0 || a.windPull[1] !== 0 || a.windPull[2] !== 0)) {
    // A half-sine hump that opens and closes at zero — but without dSin here:
    // the quick cut ships with no pull, so this stays a plain triangle.
    const w = t < pullTicks / 2 ? t / (pullTicks / 2) : 1 - (t - pullTicks / 2) / (pullTicks / 2)
    pos = vAdd(pos, vScale(a.windPull, w))
  }
  void charge
  if (a.offset) {
    // …re-clamped to the arm afterwards: a shift is an ask like any other.
    let palm = vAdd(vAdd(pos, a.offset), qRotate(rot, GRIP))
    const out = vSub(palm, SHOULDER)
    const d = vLen(out)
    if (d > REACH_MAX) palm = vAdd(SHOULDER, vScale(out, REACH_MAX / d))
    pos = vSub(palm, qRotate(rot, GRIP))
  }
  let p = applyAxeOverlay({ pos, rot }, AXE_TUNE.overlayQuick, t, a.ticks, GRIP)
  // THE AIM (ADR 0089), on any strike that carries one: the lift and reach
  // ride the same ramp as the chest's turn, so the opening is the clip's and
  // the aim is fully in by the first live tick; the turn onto the target's
  // bearing is about the SHOULDER, so the reach ask is unchanged.
  if (warpDy !== 0 || warpDz !== 0) {
    // On the SAME ramp as `warpQ` below — over the whole run-up to the first
    // live tick — and deliberately not on the chest's `yawW`, which since the
    // hold landed is only the two or three ticks of the tip-over. Tried that
    // way and measured: the lift arriving over two ticks turns the head fast
    // enough that the tracers' own travel is the TURN rather than the fall,
    // and the edge gate called the first contact of an aimed overhead blunt.
    // An aim is a quiet correction to where the blow is going; it is not a
    // movement, and it must not be the biggest one on the tick it lands.
    const w = a.hitFrom > 0 ? smoothstep(Math.min(1, t / a.hitFrom)) : 1
    p = { pos: [p.pos[0], p.pos[1] + warpDy * w, p.pos[2] - warpDz * w], rot: p.rot }
  }
  if (warpQ[3] !== 1) {
    const w = a.hitFrom > 0 ? smoothstep(Math.min(1, t / a.hitFrom)) : 1
    const q = qNlerp([0, 0, 0, 1], warpQ, w)
    p = { pos: vAdd(SHOULDER, qRotate(q, vSub(p.pos, SHOULDER))), rot: qMul(q, p.rot) }
  }
  return p
}

/** Yaw-frame pose → world, against the wielder's body. */
const toWorld = (w: WielderCtx, p: { pos: V3; rot: Q4 }): { pos: V3; rot: Q4 } => ({
  pos: vAdd(w.bodyPos, qRotate(w.yaw, p.pos)),
  rot: qMul(w.yaw, p.rot),
})
const toLocal = (w: WielderCtx, pos: V3, rot: Q4): { pos: V3; rot: Q4 } => {
  const inv = qConj(w.yaw)
  return { pos: qRotate(inv, vSub(pos, w.bodyPos)), rot: qMul(inv, rot) }
}

/** Remember where the weapon IS, in the yaw frame, as the pose to blend out
 *  of. The frame matters: a blend held in world space is a pin that lags a
 *  turning body for its whole length. */
const captureBlend = (st: AxeState, w: WielderCtx, axe: { position(): V3; rotation(): Q4 }): void => {
  const l = toLocal(w, axe.position(), axe.rotation())
  st.blendFrom = l.pos
  st.blendFromRot = l.rot
}

/**
 * Blend two pins by their PALMS about the arm root — direction and distance
 * from the shoulder separately — and re-derive the origin from the blended
 * orientation so the hand stays on the haft throughout.
 *
 * Why not a straight lerp: the hip and the ear are on opposite sides of the
 * shoulder, and the line between them runs THROUGH it. Measured on the quick
 * cut's raise, a straight blend brought the palm to 0.15 m of the arm root
 * three ticks in and the IK folded the arm into the chest
 * (`axe-swing-pose`); the charge's raise had the same dip at half-hold.
 * Around the shoulder, the reach runs monotonically from one ask to the other.
 */
const palmBlend = (a: { pos: V3; rot: Q4 }, b: { pos: V3; rot: Q4 }, w: number): { pos: V3; rot: Q4 } => {
  const pa = vAdd(a.pos, qRotate(a.rot, GRIP))
  const pb = vAdd(b.pos, qRotate(b.rot, GRIP))
  const oa = vSub(pa, SHOULDER)
  const ob = vSub(pb, SHOULDER)
  const la = vLen(oa)
  const lb = vLen(ob)
  const ua: V3 = la > 1e-6 ? vScale(oa, 1 / la) : [0, -1, 0]
  const ub: V3 = lb > 1e-6 ? vScale(ob, 1 / lb) : ua
  const mix = vLerp(ua, ub, w)
  const ml = vLen(mix)
  const dir = ml > 1e-6 ? vScale(mix, 1 / ml) : ub
  const palm = vAdd(SHOULDER, vScale(dir, la + (lb - la) * w))
  // The ORIENTATION rides the arm: each end pose is carried rigidly about
  // the shoulder to where the palm now is, and the blend is between those
  // two carried poses. A plain nlerp between the ends turned the weapon in
  // place while the arm swung under it, and the drawn wrist — conforming to
  // a weapon that was not turning with its forearm — measured 132° through
  // the charge's raise with the hand 0.19 m off the haft for six ticks.
  const ra = qMul(arcBetween(ua, dir), a.rot)
  const rb = qMul(arcBetween(ub, dir), b.rot)
  const rot = qNlerp(ra, rb, w)
  return { pos: vSub(palm, qRotate(rot, GRIP)), rot }
}

/** Shortest-arc quaternion between two directions, sqrt only (det-safe). */
const arcBetween = (a: V3, b: V3): Q4 => {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
  if (d > 0.999999) return [0, 0, 0, 1]
  const c: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
  const w = 1 + d
  const l = Math.sqrt(c[0] * c[0] + c[1] * c[1] + c[2] * c[2] + w * w)
  return l > 1e-9 ? [c[0] / l, c[1] / l, c[2] / l, w / l] : [0, 0, 0, 1]
}

/**
 * THE AIM (ADR 0089). Pick the best hittable body in front of the wielder,
 * read where its HEAD is, and latch the yaw and lift that put the overhead's
 * strike key on it — clamped to a cone the arm can honour. Deterministic:
 * `nearby` is sorted by body id, and everything read is sim state.
 */
function aimOverhead(ctx: Ctx, w: WielderCtx, st: AxeState): void {
  st.warpQ = [0, 0, 0, 1]
  st.warpDy = 0
  st.warpDz = 0
  const fwdH = unitH(w.fwd)
  const centre = vAdd(w.bodyPos, vScale(fwdH, AIM_RANGE * 0.5))
  let best: { head: V3; cos: number } | null = null
  for (const nb of ctx.nearby(centre, AIM_RANGE)) {
    if (nb.ref.entityId === w.wielder || !nb.body.hittable()) continue
    const headCap = ctx.body({ entityId: nb.ref.entityId, part: 'head' })
    const head = headCap ? headCap.position() : vAdd(nb.body.position(), [0, 0.5, 0])
    const to = unitH(vSub(head, w.bodyPos))
    const cos = to[0] * fwdH[0] + to[2] * fwdH[2]
    if (cos < AIM_CONE) continue
    if (!best || cos > best.cos) best = { head, cos }
  }
  if (!best) return
  // The bearing, in the yaw frame: from the shoulder to the head, flattened.
  const local = qRotate(qConj(w.yaw), vSub(best.head, w.bodyPos))
  const sh = strikeHeadOf(STRIKE_HEAVY)
  const from = unitH(vSub(sh, SHOULDER))
  let to = unitH(vSub(local, SHOULDER))
  const cos = from[0] * to[0] + from[2] * to[2]
  if (cos < AIM_YAW_COS) {
    // Clamp to 20°: the direction 20° from `from` toward `to`.
    const perp = unitH([to[0] - from[0] * cos, 0, to[2] - from[2] * cos])
    to = [from[0] * AIM_YAW_COS + perp[0] * AIM_YAW_SIN, 0, from[2] * AIM_YAW_COS + perp[2] * AIM_YAW_SIN]
  }
  st.warpQ = arcBetween(from, to)
  st.warpDy = clamp(local[1] - sh[1], -AIM_LIFT_MAX, AIM_LIFT_MAX)
  // Forward: how much further out the head stands than the strike key reaches
  // along the bearing (positive = reach further).
  const reachHave = Math.sqrt((sh[0] - SHOULDER[0]) ** 2 + (sh[2] - SHOULDER[2]) ** 2)
  const reachWant = Math.sqrt((local[0] - SHOULDER[0]) ** 2 + (local[2] - SHOULDER[2]) ** 2)
  st.warpDz = clamp(reachWant - reachHave, -AIM_REACH_MAX, AIM_REACH_MAX)
}

const unitH = (v: V3): V3 => {
  const l = Math.sqrt(v[0] * v[0] + v[2] * v[2])
  return l > 1e-6 ? [v[0] / l, 0, v[2] / l] : [0, 0, -1]
}

export default defineEntity({
  attach: { fits: ['tool'], rot: qAxisAngle([1, 0, 0], 2.7) },
  wieldable: {
    // Not a barrel — the bit. Effects and the shot record hang off it.
    muzzle: HEAD_POINT,
    grip: AXE_TUNE.grip,
    gripRot: HAFT_GRIP_ROT,
    swingFlag: MeleeFlags.SWING,
    stanceMask: MELEE_STANCE_MASK,
    fireAction: ACTION_IMPACT,
    // No `mount`: an axe seats against nothing — the pin owns the pose.
    viewmodel: {
      pos: [0.3, -0.42, -0.62],
      aimPos: [0.16, -0.3, -0.66],
      rot: qMul(qAxisAngle([1, 0, 0], 0.45), qAxisAngle([0, 0, 1], -0.35)),
      aimRot: qMul(qAxisAngle([1, 0, 0], 0.15), qAxisAngle([0, 0, 1], -0.5)),
      hideSupport: true,
    },
    holdAnchor: restPose(0, 0, 0).pos,
    holdTilt: 0,
    holsterAnchor: [0.28, -0.1, 0.3],
    holsterTilt: 2.7,
  },
  parts: {
    body: {
      geometry: box(0.1, 0.78, 0.11),
      density: 1,
      extraMass: 1.4,
      friction: 0.7,
      color: BLACK_DEEP,
    },
  },
  state: (): AxeState & Record<string, unknown> => ({
    ...shotState(),
    ...swingState(),
    readyW: 0,
    kind: 'quick',
    lagPitch: 0,
    lagRoll: 0,
    rearm: -1,
    charge: 0,
    charged: 0,
    warpQ: [0, 0, 0, 1],
    warpDy: 0,
    warpDz: 0,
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
      axe.setAngvel([4, 0, 1])
      st.prevUse = false
      st.t = -1
      st.stop = 0
      st.readyW = 0
      return
    }

    if (w.stow) {
      st.t = -1
      st.stop = 0
      st.rearm = -1
      st.readyW = 0
      ctx.setAnim(0, 0)
      st.prevUse = false
      return
    }

    // Fresh equip: sweep from wherever it lay, on the same blend the arc
    // handovers use.
    if (ctx.tick - st.lastUseTick > 1) {
      st.blendTicks = DRAW_TICKS
      st.blendLen = DRAW_TICKS
      captureBlend(st, w, axe)
      st.readyW = 0
      st.t = -1
      st.stop = 0
      st.rearm = -1
      st.tracersSeen = false
      st.lagPitch = 0
      st.lagRoll = 0
      st.prevUse = w.use
    }
    st.lastUseTick = ctx.tick

    const released = !w.use && st.prevUse
    st.prevUse = w.use

    // --- Start or end the swing.
    if (st.t < 0) {
      if (st.rearm > 0) st.rearm--
      const armed = st.blendTicks === 0 && st.rearm <= 0
      const guarding = st.readyW > GUARD_ARMED
      // HELD RAISES, RELEASED SWINGS. The raise is not gated on `armed` (a
      // hold through a recovery must not lose its first twenty ticks), and a
      // release that lands during the beat keeps its charge until free.
      if (guarding) {
        // A block is a still; LMB from it is the riposte.
        st.charge = 0
        if (released && armed) startSwing(ctx, w, st, axe, 'riposte', 0)
      } else if (w.use) {
        st.charge = Math.min(1, st.charge + 1 / CHARGE_TICKS)
      } else if (st.charge > 0 && armed) {
        // Below the commit point a release is the quick cut — a tap, or a
        // hold that changed its mind. Past it, the overhead, aimed.
        if (st.charge >= CHARGE_COMMIT) startSwing(ctx, w, st, axe, 'heavy', st.charge)
        else startSwing(ctx, w, st, axe, 'quick', 0)
        st.charge = 0
      }
    } else if (st.stop > 0) {
      // HIT-STOP (ADR 0089): the pin holds where the edge landed. The body
      // clip keeps its own clock, so the torso goes on turning while the
      // weapon hangs in the body — the drag read, for free, because the
      // drawn arm is IK'd to the pin.
      st.stop--
    } else {
      st.t++
      const a = strikeOf(st)
      if (st.t >= a.ticks) {
        st.t = -1
        st.rearm = REARM_TICKS
        captureBlend(st, w, axe)
        st.blendTicks = a.blendOut
        st.blendLen = a.blendOut
      }
    }

    // --- The block (RMB): eases while a swing runs so the arm is waiting
    //     when the blow ends. Past the commit it asks the pawn to stop most
    //     of a frontal hit.
    st.readyW += ((w.aim ? 1 : 0) - st.readyW) * READY_EASE
    if (st.readyW < 1e-4) st.readyW = 0
    else if (st.readyW > 1 - 1e-4) st.readyW = 1
    if (st.readyW > GUARD_ARMED && st.t < 0) w.guard = GUARD_BLOCK * smoothstep(st.readyW)

    ctx.setAnim(
      0,
      meleeFlags(
        st,
        st.readyW > GUARD_ARMED,
        st.t >= 0 && st.kind === 'quick',
        st.t >= 0 ? (st.kind === 'heavy' ? st.charged : 0) : st.charge,
        st.t >= 0 && st.kind === 'riposte',
      ),
    )

    // --- The carry's inertial trail. Zero while swinging — the arc owns it.
    const vLocal = qRotate(qConj(w.yaw), w.vel)
    const wantPitch = st.t < 0 ? clamp(vLocal[2] * CARRY_LAG_GAIN, -CARRY_LAG_MAX, CARRY_LAG_MAX) : 0
    const wantRoll = st.t < 0 ? clamp(-vLocal[0] * CARRY_LAG_GAIN, -CARRY_LAG_MAX, CARRY_LAG_MAX) : 0
    st.lagPitch += (wantPitch - st.lagPitch) * CARRY_LAG_EASE
    st.lagRoll += (wantRoll - st.lagRoll) * CARRY_LAG_EASE

    // --- The pin.
    let local =
      st.t >= 0
        ? strikePose(strikeOf(st), st.t, st.charged, st.warpQ, st.warpDy, st.warpDz)
        : restPose(st.lagPitch, st.lagRoll, st.charge, st.readyW)
    if (st.blendTicks > 0) {
      st.blendTicks--
      const d = smoothstep(1 - st.blendTicks / st.blendLen)
      local = palmBlend({ pos: st.blendFrom, rot: st.blendFromRot }, local, d)
    }
    const world = toWorld(w, local)
    const pos = world.pos
    const rot = world.rot
    axe.setPosition(pos)
    axe.setRotation(rot)
    axe.setVelocity(w.vel)
    axe.setAngvel([0, 0, 0])

    // --- The strike. Every tick of the live window the edge is somewhere new.
    if (st.t >= 0) {
      const a = strikeOf(st)
      const liveTo = a.hitFrom + (a.hitTo - a.hitFrom) * (1 - DEAD_TAIL)
      if (st.stop === 0 && st.t >= a.hitFrom && st.t <= liveTo) {
        const c = st.kind === 'heavy' ? st.charged : 0
        const res = sweepEdge(ctx, w, st, { pos, rot }, EDGE, a, {
          damage: 1 + (CHARGE_DAMAGE - 1) * c,
          impulse: 1 + (CHARGE_IMPULSE - 1) * c,
        })
        if (res.hit > 0) {
          recordShot(st, ctx.tick, {
            from: vAdd(pos, qRotate(rot, GRIP)),
            to: res.point,
            hit: res.cut ? res.hit : 1,
            ref: res.ref,
            surface: res.surface,
            normal: [0, 1, 0],
            still: false,
          })
          ctx.triggerAnim(res.cut ? ACTION_IMPACT : ACTION_BLUNT)
          // The stop lands on a body, not a wall: pinned in a wall it reads as
          // stuck; pinned in a body it reads as bitten.
          if (res.hit === 2 && (a.stop ?? 0) > 0) st.stop = Math.round((a.stop ?? 0) * (0.5 + 0.5 * c))
        }
      } else {
        trackEdge(st, { pos, rot }, EDGE)
      }
    }
  },
  // A remote replica derives the axe from the wielder's own smoothed body. The
  // swing is replicated (`swingFlag`); the aim's warp is not, so a teammate's
  // overhead is the unaimed line — noted in ADR 0089 as parked-multiplayer debt.
  onDerivePlacement: (ctx: Ctx, w: WielderCtx): { pos: V3; rot: Q4 } => {
    const flags = w.itemFlags ?? 0
    const swinging = (flags & MeleeFlags.SWING) !== 0
    const prev = typeof ctx.state.remoteT === 'number' ? (ctx.state.remoteT as number) : -1
    const kind: Kind = (flags & MeleeFlags.RIPOSTE) !== 0 ? 'riposte' : chargeOf(flags) > 0 ? 'heavy' : 'quick'
    const a = strikeOf({ kind })
    const t = swinging ? (prev < 0 ? 0 : Math.min(prev + 1, a.ticks)) : -1
    ctx.state.remoteT = t
    const rw = typeof ctx.state.remoteReady === 'number' ? (ctx.state.remoteReady as number) : 0
    const ready = (flags & MeleeFlags.GUARD) !== 0
    const nextReady = rw + ((ready ? 1 : 0) - rw) * READY_EASE
    ctx.state.remoteReady = nextReady < 1e-3 ? 0 : nextReady > 1 - 1e-3 ? 1 : nextReady
    const charge = chargeOf(flags)
    if (t < 0) return toWorld(w, restPose(0, 0, charge, ctx.state.remoteReady as number))
    return toWorld(w, strikePose(a, t, charge))
  },
})

/** Arm a fresh hit set, aim the overhead, ask for the step-in, and blend the
 *  pin out of wherever the weapon currently is. */
function startSwing(
  ctx: Ctx,
  w: WielderCtx,
  st: AxeState,
  axe: { position(): V3; rotation(): Q4 },
  kind: Kind,
  charge: number,
): void {
  st.kind = kind
  st.charged = kind === 'heavy' ? charge : 0
  st.warpQ = [0, 0, 0, 1]
  st.warpDy = 0
  st.warpDz = 0
  if (kind === 'heavy') {
    aimOverhead(ctx, w, st)
    w.push = vScale(unitH(w.fwd), LUNGE_SPEED * charge)
  }
  const a = strikeOf(st)
  st.t = 0
  st.stop = 0
  st.rearm = -1
  st.hits.length = 0
  st.tracersSeen = false
  captureBlend(st, w, axe)
  st.blendTicks = a.blendIn
  st.blendLen = a.blendIn
  ctx.triggerAnim(a.action)
}
