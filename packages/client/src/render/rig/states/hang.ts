import { AnimFlags, AnimState, ease, smoothstep, type SimWorld, type V3 } from '@schizo/engine'
import * as THREE from 'three'
import { ANKLE_H, CLIMB_HANG, CLIMB_IN, MIDLINE_FOOT, applyPose, type Euler3, type PoseTable } from '../tuning'
import { blendAngle, solveTwoBone } from '../ik'
import type { RigInst } from '../types'
import type { PoseCtx } from '../ctx'

/**
 * HANG + MANTLE — one module: the two states share the remembered lip
 * (inst.hang.lipX/Y/Z), the HANG_POSE base, and the grip → press-down hand story.
 * The driver keeps `climbBlend` (it is the shared arms-ownership weight for
 * hang AND vault, and the `busy` gate on every other arm pass) and chooses
 * the dispatch slot; this module owns everything hang-specific (inst.hang).
 *
 * The pose table and the climb spans are HERE because they are private to this
 * move, and a droppable move has to carry its own feel (ADR 0005's follow-up).
 * `CLIMB_HANG` is the one that cannot follow: it is a sim↔render SHARED number,
 * mirrored by the pawn's `HANG_DROP` and pinned equal by `pawn-coupling.test.ts`
 * — the pin drops the body, this pose has to reach the lip it was dropped at,
 * and one definition of a shared number is the rule.
 *
 * Three things happen here that a hang did not use to do (ADR 0112): the body
 * LEANS INTO THE WALL so the hands can reach the lip at all; a hand that runs
 * off the END of a ledge grips the corner and feels past it; and the mantle is
 * a pull, a crest with a foot hooked on the top, and a stand — with the feet
 * placed by this module and handed to the foot IK, so the walk starts from
 * where they are drawn.
 */

/** The shape every band here is: 0..1 across two edges, smoothstepped. */
const band = (v: number, lo: number, hi: number): number => smoothstep((v - lo) / (hi - lo))

/**
 * Ledge hang: the torso leans INTO the wall, arms overhead (the lip IK refines
 * them), legs dangling with a soft asymmetric bend, eyes up over the lip.
 *
 * THE LEAN IS WHAT MAKES THE LIP REACHABLE, and it is measured. The sim pins
 * the body centre `HANG_DROP` (1.0 m) under the lip and `HANG_WALL_GAP`
 * (0.37 m) off the face; the shoulders sit 0.557 m up the spine, so a straight
 * arm of 0.573 m has to cover 0.44 m of height and — with the chest held
 * upright, where its 8° of lean-back put the shoulder 0.43 m from the face —
 * nearly half a metre of reach. 0.65 m asked of a 0.57 m arm: the solver
 * clamped along the line, and the hands drew 25 mm under the lip and 50 mm
 * short of it, at full stretch, arms angled forward like a body reaching for
 * a shelf. That was "something seems off with how we are hanging".
 *
 * Pitched forward 0.10 + 0.12 + 0.15 rad down the spine the shoulders come
 * 0.12 m toward the wall and the reach drops to 0.55 m — inside the arm with
 * a bend in the elbow. (A shade less than the first cut's 0.16: the reaching
 * elbow of a shimmy grazed 21 mm into the face at that lean.) It is also what a hanging body does: the chest is the
 * heavy end and it hangs close to the thing the hands are on, the hips swing
 * out under it. The chest front still clears the face by ~0.13 m.
 *
 * THE ARM PITCH IS THE FALLBACK, and it has to be a pose and not a placeholder:
 * the lip IK overrides it on every frame it finds an edge, and what draws on
 * the frame a probe misses is this. It is set to what the IK settles on (read
 * off the studio's `hang + mantle` at t 300), so a miss costs millimetres.
 */
export const HANG_POSE: PoseTable = {
  pelvis: { x: -0.1 },
  thighL: { x: 0.34 }, thighR: { x: 0.22 },
  shinL: { x: -0.8 }, shinR: { x: -0.55 },
  footL: { x: 0.38 }, footR: { x: 0.3 },
  armL: { x: 2.8, z: -0.16 }, armR: { x: 2.8, z: 0.16 },
  foreArmL: { x: 0.45 }, foreArmR: { x: 0.45 },
  belly: { x: -0.12 }, chest: { x: -0.15 }, head: { x: 0.55 },
}

// --- Ledge climb (mantle). The rig derives the climb BEAT from the body's
// height between the hang and standing on top — monotonic, so it never stalls
// or reverses. The span it is measured against is CLIMB_HANG, above.
export const CLIMB_RISE = 1.9 // hang bottom → standing on top, meters (normalizes the beat)
/** Where the hands leave the ledge, on the WALK-IN (`HangState.mantleIn`):
 *  they stay pressed on the top through the crest and come off as the hips
 *  come in under the chest. */
export const CLIMB_HAND_RELEASE = 0.1
export const CLIMB_HAND_OFF = 0.45
/**
 * THE THREE BEATS, on the climb progress. PULL is a hang becoming a haul —
 * chest to the wall, the lead knee driving up, the other toe pushing off the
 * face. CREST is the body folding over the lip onto its hands with the lead
 * foot hooked on the top. STAND is a step-up off that foot, the trailing one
 * landing beside it and the hands coming away. The edges are where the sim's
 * own curve turns (`driveMantle`): the pull ends as the chest reaches the lip,
 * the crest as the hips clear it.
 */
const CREST_IN = 0.2
const CREST_FULL = 0.45
/**
 * The stand rides the WALK-IN, not the height: the sim spends the height
 * before it walks the hips in, and a stand cut on height stood the body up
 * straight at the edge and slid it 0.35 m forward upright — a conveyor. Now
 * the chest stays forward over the top, the hips come in under it, and the
 * body unfolds as it arrives. Fractions of `CLIMB_IN`.
 */
const STAND_IN = 0.05
const STAND_FULL = 0.75
/** When the lead foot HOOKS the ledge top (a leg solve pins it there from
 *  then on), and when the trailing foot lands beside it. Fractions of the
 *  climb; the hook comes with the crest, the landing with the stand. */
const LEAD_HOOK_IN = 0.16
const LEAD_HOOK_FULL = 0.44
const TRAIL_LAND_IN = 0.58
const TRAIL_LAND_FULL = 0.84
/** Where the feet go on the top, from the lip: metres in along the facing
 *  (leg lengths — a stride is a leg) and to the side (a radius). CLOSE to the
 *  edge: the knee comes up onto the lip under the chest, and the body stands
 *  up over it as the hips come in — the sim lands them `MANTLE_IN` in, so the
 *  feet end a little behind the hips, a stance the foot IK keeps. At 0.3/0.46
 *  the feet were out in front of the hips through the whole crest and the
 *  step-up read as a squat rise. */
const LEAD_FOOT_IN = 0.16
const TRAIL_FOOT_IN = 0.28
const FOOT_SIDE = 0.11
/** How far in from the edge the palms slide as the body comes over it: a hand
 *  hooked on a lip becomes a hand flat on the top, and it moves inboard to
 *  press under the shoulders of a chest folded well over the top. Arm lengths. */
const PRESS_IN = 0.22
/** How far past the edge a HANGING hand's grip sits — the fingers hook over,
 *  the heel of the palm rides the edge. It was 0.05, which with the palm pivot
 *  and the reach above put the wrist 8 cm out of the arm's range. */
const GRIP_IN = 0.025

// --- THE SHIMMY (ADR 0063). Travelling the lip had no pose at all: the sim
// slid the pinned capsule sideways and every drawn bone came from the same
// static table, so a body crossed two metres of ledge as a statue on rails.
// Measured over 281 shimmying ticks, the drawn foot moved 88 mm relative to
// the body — all 88 of it the idle pendulum, identical to standing still.
//
// Nothing about it is streamed and nothing needs to be: `driveHang` sets no
// anim flags for it. The body's POSITION is streamed to every replica, and a
// shimmy is exactly a body moving along a wall — so the speed is DERIVED, the
// same argument ADR 0040 makes for the corpse dissolve.

/** m/s of lip travel that counts as a full-strength shimmy. `SHIMMY_SPEED` is
 *  1.3, so the pose is at full weight through an ordinary traverse and eases
 *  in over the first fifth of it. */
const SHIMMY_REF = 1.0
/**
 * m/s of lip travel below which there is no shimmy at all.
 *
 * A DERIVED signal needs a floor, and this one has a sharp answer available:
 * `SHIMMY_SPEED` is 1.3, and the only other thing that moves a pinned hanging
 * body is the sub-millimetre settle as the catch snaps it onto the hold. 0.1
 * is an order under the one and orders over the other.
 *
 * Without it a still hang is not quite still: the catch's own settle leaked
 * into the lean and the hand phase at a magnitude too small to see and large
 * enough to move the golden digest at t170 — which is exactly the class of
 * "nothing changed but the bytes did" this suite exists to refuse.
 */
const SHIMMY_MIN = 0.1
/** 1/s ease on the derived speed. Fast enough that the reach starts with the
 *  input, slow enough that a one-frame probe rejection (the lip checks in
 *  `driveHang` refuse a step at a corner) does not flicker the hands. */
const SHIMMY_EASE = 9
/** Metres of lip per hand-over-hand CYCLE — both hands move once. Phased on
 *  DISTANCE, not time, for the reason every gait here is: the hands advance
 *  because the body did, so they cannot skate when the speed changes. 0.62 m
 *  is a little over one shoulder width, which is the reach a hand actually
 *  makes on a ledge. Rides the ARM (ADR 0007) — reaching along a ledge is what
 *  an arm does, the same factor the grip and the lip probe use. */
const SHIMMY_STRIDE = 0.62
/** Fraction of a cycle a hand spends IN FLIGHT. Under half so both hands are
 *  on the lip most of the time — a climber does not let go with one hand until
 *  the other is set, and two hands off at once reads as a fall. */
const SHIMMY_FLIGHT = 0.36
/**
 * How far along the lip a hand sits from its own base grip, at the extremes of
 * the sawtooth — DERIVED, not tuned, and that is what stops the hands skating.
 *
 * While a hand is planted it must be still IN THE WORLD, so relative to the
 * body it has to drift backward at exactly the body's speed. The planted half
 * of a cycle is `1 − FLIGHT` of `STRIDE` metres of travel, and the sawtooth
 * covers that span from `+REACH` to `−REACH` — so the amplitude is half of it.
 * Any other number and the hold slides along the ledge under the hand, which
 * is the same "feet skating" tell the gait is phased on distance to avoid.
 *
 * The first cut had this as a free 0.9 and multiplied it by `inst.body.radius`
 * — which is a FACTOR, 1 at the canonical body, not a length. So the reach was
 * ±0.9 m and the drawn hand crossed 513 mm in a frame.
 */
const SHIMMY_REACH = (SHIMMY_STRIDE * (1 - SHIMMY_FLIGHT)) / 2
/** …and how far it lifts clear of the lip mid-flight. Small: the hand skims
 *  the edge, it does not salute. */
const SHIMMY_LIFT = 0.055
/** Radians the torso rolls INTO the direction of travel at full speed. The
 *  spine keeps tone 1 through a hang, so this is the rig's to state — the legs
 *  are the doll's and swing on their own. */
const SHIMMY_LEAN = 0.17
/**
 * Radians the torso TWISTS toward whichever hand is reaching.
 *
 * The lean above says which way you are going; this says which hand is doing
 * it, and it is what turns a sliding torso into hand-over-hand. It also does
 * real work rather than only reading: the arm IK solves each hand from the
 * shoulder it hangs off, so twisting the chest CARRIES the reaching shoulder
 * toward the next hold and the arm extends less to get there — which is how a
 * body actually reaches along a ledge.
 *
 * Half the lean's magnitude. The twist alternates at the hand cycle while the
 * lean holds through the whole traverse, so equal amounts would read as the
 * torso doing the shimmy rather than the arms.
 */
const SHIMMY_TWIST = 0.085
/** Where each hand's base grip sits along the lip from the body's centre —
 *  shoulder width, as a fraction of the body's radius. */
const GRIP_HALF_SPREAD = 0.19

// --- THE END OF THE LEDGE (ADR 0112).
//
// The sim stops a shimmy where the lip runs out: the body's own grip point
// has to have top under it, so the capsule parks with its centre at the
// corner. The hands were placed a shoulder's width either side of that point
// regardless, which put the outer one 0.19 m past the end — "hanging up in
// the air not attached to anything". Every replica can see the ledge, so the
// answer is derived like the shimmy: probe under each hand, and where the top
// is missing bisect toward the body for the corner.

/** The probe under a hand's grip: how far above the lip it starts and how far
 *  it looks, both arm lengths, and how far a hit may sit from the remembered
 *  lip height before it is some other surface. */
const LIP_UNDER_UP = 0.3
const LIP_UNDER_DOWN = 0.6
const LIP_UNDER_TOL = 0.12
/** Bisection steps for the corner: five halvings of a 0.19 m reach put the
 *  end within 6 mm, which is under the finger. */
const END_BISECT = 5
/** How far inboard of a corner a hand's palm centre grips the TOP (arm
 *  lengths) — the fingers wrap the edge, the heel of the hand sits on it. The
 *  clamp every hand takes near an end; the corner-side hand goes further. */
const CORNER_IN = 0.04
/**
 * THE ARÊTE GRIP. The corner-side hand does not grip the top inboard of the
 * corner — that is a hand crossing to the body's midline, which the arm's
 * own inward-roll clamp refuses (measured: it stopped 17 cm short of it). It
 * wraps ROUND the corner: palm flat on the side face just below the top,
 * fingers curled over the edge, wrist outside the block. Which is what a
 * climber does with a corner. Arm lengths: how far out past the corner the
 * palm's centre sits, how far in from the front edge along the side face,
 * and how far below the top.
 */
const SIDE_OUT = 0.005
const SIDE_IN = 0.04
const SIDE_DOWN = 0.06
/** 1/s the body settles onto the corner and off it. */
const CORNER_EASE = 8
/**
 * The torso TURNS toward the corner — you look round it — the outer shoulder
 * DROPS, the hips swing out the other way, and the body hangs BACK a little to
 * look. Radians at full weight. The turn is small on purpose: a yaw of the
 * chest carries the INNER shoulder toward the wall, and at 0.32 the inner
 * elbow drew 54 mm inside the face it was hanging on. The look is the head's.
 */
const CORNER_TWIST = 0.1
const CORNER_PEEK = 0.55
const CORNER_DROP = 0.08
const CORNER_HIP = 0.06
const CORNER_LEAN_BACK = 0.1
/**
 * How much further INWARD the corner-side arm may roll (rad). The driver's
 * cone (0.3) stops a reaching hand folding its elbow through the body; an
 * arête grip is a hand crossing to a corner beside the body with the chest
 * rolled toward it, and measured against the cone it stopped 86 mm short of
 * the corner. Overhead there is nothing for the elbow to fold through.
 */
const CORNER_ROLL_IN = 0.6
/** …and how far past the driver's midline clamp it may cross (body radii),
 *  for the same reason: rolled toward the corner, the chest's midline runs
 *  through the corner it is gripping. */
const CORNER_ACROSS = 0.12
// --- …and the REACH past it. The sim says the stick is pushing into the void
// (`AnimFlags.HANG_REACH_*`) — a refused step moves nothing, so this is the
// one thing a replica could not derive. The outer hand lets go of the corner
// and feels along the wall for a hold that is not there, palm patting out and
// down, fingers open, and comes back to the corner. Looped while the stick is
// held: a climber keeps feeling.
const REACH_EASE_IN = 6
const REACH_EASE_OUT = 10
/** Seconds per pat. */
const REACH_PERIOD = 1.1
/** How far past the corner the hand feels, how high it skims over the edge on
 *  the way, and how far DOWN the far side it feels at full stretch — arm
 *  lengths. */
const REACH_OUT = 0.32
const REACH_LIFT = 0.06
const REACH_DROP = 0.14
/** The fingers open to this fraction while feeling. */
const REACH_OPEN = 0.75
/** The palm turns to point its fingers along the wall it is feeling. */
const REACH_HAND_YAW = 1.1
/** …and the torso follows the hand out: a further turn, a glance down along
 *  the wall, a roll onto the inner arm. */
const REACH_TWIST = 0.05
const REACH_PEEK = 0.3
const REACH_GLANCE_DOWN = 0.15
const REACH_ROLL = 0.05

const UP = new THREE.Vector3(0, 1, 0)

/**
 * Where one hand sits along the lip this frame, as a fraction of
 * `SHIMMY_REACH`, and how far it is lifted clear of it.
 *
 * A hand's life relative to the BODY is a sawtooth: planted, it slides
 * backward as the body travels past it; in flight, it swings forward to the
 * next hold. The two hands run half a cycle apart, so one is always set.
 */
const shimmyHand = (phase: number, side: 'L' | 'R'): { along: number; lift: number } => {
  const u = (phase + (side === 'R' ? 0.5 : 0)) % 1
  if (u < SHIMMY_FLIGHT) {
    const k = u / SHIMMY_FLIGHT
    // Ease the swing rather than running it linearly — a hand accelerates off
    // the lip and settles onto the new hold.
    return { along: -1 + 2 * smoothstep(k), lift: Math.sin(Math.PI * k) }
  }
  // Planted: the body slides past a stationary hand, linearly, because the
  // body's own travel is linear. Anything else would drag the hold.
  return { along: 1 - 2 * ((u - SHIMMY_FLIGHT) / (1 - SHIMMY_FLIGHT)), lift: 0 }
}

/**
 * Heights above the body centre to look for the wall face at, as fractions of
 * arm length, nearest the lip first.
 *
 * A hang drops the body `CLIMB_HANG` below the lip, so 0.95 is just under the
 * edge and 0.45 is a good way down a full-height face. Spaced 0.1 of an arm
 * apart, so a face has to be under ~10 cm tall to fall between two of them —
 * and what does is caught by the remembered edge below instead.
 */
const LIP_PROBE_HEIGHTS = [0.95, 0.85, 0.75, 0.65, 0.55, 0.45] as const

/** Is the remembered lip still somewhere this body could be holding? A hang
 *  cannot move away from its own ledge, but a SHIMMY walks along it, and a
 *  stale edge left behind is as wrong as no edge at all. Generous — this is a
 *  sanity bound on memory, not a reach test. */
const LIP_MEMORY_RANGE = 1.2
const withinReach = (inst: RigInst, px: number, py: number, pz: number): boolean => {
  const dx = inst.hang.lipX - px
  const dy = inst.hang.lipY - py
  const dz = inst.hang.lipZ - pz
  const r = LIP_MEMORY_RANGE * inst.body.arm
  return dx * dx + dy * dy + dz * dz < r * r
}

/** What `resolveLip` needs of the world — the one call, bound by the caller. */
export type LipCast = (origin: V3, dir: V3, range: number) => { point: V3; normal: V3 } | null

/**
 * Find the ledge this body is hanging from, and remember it.
 *
 * Split out and given the raycast as an argument so the two ways it used to
 * fail can be tested without staging geometry the studio has no scenario for:
 * a thin hold, and a probe that misses mid-hang. Both drew the same picture —
 * `hangArms` bailing, and the arms falling back to the FK pose.
 *
 * Writes the edge onto `inst.hang` and returns whether there is one to grip.
 */
export function resolveLip(
  inst: RigInst,
  px: number, py: number, pz: number, fx: number, fz: number,
  arm: number, mantling: boolean, cast: LipCast,
): boolean {
  // SEVERAL HEIGHTS, for the reason `driveLedgeCatch` uses three: "thin lips
  // anywhere in the window". This used ONE, at 0.85 arm above the body — which
  // for a canonical hang is 0.15 m under the lip, i.e. exactly grazing the
  // bottom edge of a thin one. A pole or a rail fell straight through the gap.
  let wall: { point: V3; normal: V3 } | null = null
  for (const h of LIP_PROBE_HEIGHTS) {
    wall = cast([px, py + h * arm, pz], [fx, 0, fz], 0.8 * arm)
    if (wall) break
  }
  if (wall) {
    const top = cast(
      [wall.point[0] + fx * 0.1 * arm, py + 1.2 * arm, wall.point[2] + fz * 0.1 * arm],
      [0, -1, 0], 0.8 * arm,
    )
    if (top && top.normal[1] >= 0.6) {
      inst.hang.lipX = wall.point[0]
      inst.hang.lipZ = wall.point[2]
      inst.hang.lipY = top.point[1]
      inst.hang.lipHit = true
      return true
    }
    // A face with no top over it is not a ledge — but it is also not a reason
    // to forget the one we were holding, so fall through to the memory.
  }
  // KEEP THE EDGE WE FOUND. Two cases wanting the same answer: the body has
  // climbed OVER the lip mid-mantle and the forward probe now clears it (grip
  // → press-down, never overhead), or a probe simply missed on this frame. A
  // hang ALWAYS has a ledge — the sim pinned the body to one — so a miss is a
  // fact about the raycast, not about the world, and throwing the grip away
  // for it is what put the arms behind the head.
  //
  // Bounded by REACH, because a shimmy walks the body along the wall: an edge
  // remembered two metres back would stretch the arms exactly as badly the
  // other way.
  if (inst.hang.lipHit && withinReach(inst, px, py, pz)) return true
  inst.hang.lipHit = false
  return false
}

/**
 * How far along the lip, from the remembered edge point, the ledge runs out on
 * one side — `Infinity` if it reaches at least as far as `reach`.
 *
 * `hasLip(s)` says whether there is top under the lip `s` metres along; the
 * body's own point (s = 0) always has, because the sim pinned it there. One
 * probe at the hand's reach answers the common case for free; only a miss pays
 * for the bisection. Exported for the test that stages no corner.
 */
export function findLedgeEnd(hasLip: (s: number) => boolean, reach: number): number {
  if (hasLip(reach)) return Infinity
  let lo = 0
  let hi = reach
  for (let i = 0; i < END_BISECT; i++) {
    const mid = (lo + hi) / 2
    if (hasLip(mid)) lo = mid
    else hi = mid
  }
  return lo
}

/** Blend/clock lifecycle (every frame — blends must ease OUT after exit):
 *  climber-feet brace weight, the corner and the reach, the height-based
 *  mantle progress, and the feet handoff when a climb tops out. */
export function updateHang(
  inst: RigInst, dt: number, hanging: boolean, mantling: boolean, ctx: PoseCtx, flags = 0,
): void {
  const bodyY = ctx.vA.y
  inst.hang.braced = ease(inst.hang.braced, inst.hang.bracedWant && hanging ? 1 : 0, dt, 8)
  // --- THE SHIMMY, derived from the body's own travel along its right axis.
  const h = inst.hang
  let along = 0
  if (hanging && h.has && dt > 0) {
    // The capsule's right in world: the pin faces it at the wall, so its local
    // +x runs along the lip. Read off the streamed rotation, so a replica
    // derives the same number from the same facts.
    ctx.vB.set(1, 0, 0).applyQuaternion(ctx.qB)
    along = (ctx.vA.x - h.lastX) * ctx.vB.x + (ctx.vA.z - h.lastZ) * ctx.vB.z
  }
  h.lastX = ctx.vA.x
  h.lastZ = ctx.vA.z
  h.has = hanging
  // Under the floor there is no shimmy — and `along` is zeroed with it, so the
  // phase does not creep either. A body that is merely hanging holds both.
  if (Math.abs(along) < SHIMMY_MIN * dt) along = 0
  const want = hanging && dt > 0 ? along / dt : 0
  h.shimmy = ease(h.shimmy, want, dt, SHIMMY_EASE)
  // The phase advances on DISTANCE — one cycle per `SHIMMY_STRIDE` of lip —
  // and only while the hands are actually working. A still hang holds its
  // phase rather than winding it, so the next traverse starts where the last
  // one stopped instead of on whatever the wall clock happened to be.
  h.shimmyPhase = (h.shimmyPhase + Math.abs(along) / SHIMMY_STRIDE) % 1
  // --- THE CORNER, off last frame's probes (`hangArms` writes the ends). A
  // corner counts when a hand's own grip would be past it — not when one is
  // merely within the hand's reach, or a body traversing away from an end
  // kept a hand wrapped round it for the next quarter metre of lip. The side
  // LATCHES while the weight eases out, so letting go of a corner keeps
  // turning back from the side it was on.
  const grip = GRIP_HALF_SPREAD * inst.body.radius + CORNER_IN * inst.body.arm
  const overR = h.endR < grip
  const overL = h.endL < grip
  const atEnd = hanging && (overR || overL)
  if (atEnd) h.cornerDir = overR && (!overL || h.endR <= h.endL) ? 1 : -1
  h.cornerW = ease(h.cornerW, atEnd ? 1 : 0, dt, CORNER_EASE)
  // …and the REACH: the sim's word that the stick is pushing past that end.
  // Only into an OUTER corner — a step refused by a side wall or a missing
  // face has no void to feel into, and the probes above will not have found
  // an end there.
  const pushing = (flags & (h.cornerDir > 0 ? AnimFlags.HANG_REACH_R : AnimFlags.HANG_REACH_L)) !== 0
  const wantReach = hanging && pushing && h.cornerW > 0.5
  h.reach = ease(h.reach, wantReach ? 1 : 0, dt, wantReach ? REACH_EASE_IN : REACH_EASE_OUT)
  if (wantReach) h.reachT += dt
  else if (h.reach < 0.02) h.reachT = 0
  if (!hanging) {
    h.endL = h.endR = Infinity
  }
  if (mantling) {
    // Height-based climb progress (0 hang → 1 standing on top). Monotonic —
    // the body only rises through a mantle — so the beats never stall or
    // reverse the way the old body-vs-lip threshold could.
    // Scale the climb span with the body so the mantle beats stay in sync with
    // the size-scaled pawn hang drop — a giant crests over a taller span. The
    // DROP rides the arm, because it mirrors the pawn's HANG_DROP which
    // resolvePawnTuning scales by arm reach (the hands grip the real lip); the
    // RISE is hang-bottom to standing, which is a height.
    const span = CLIMB_RISE * inst.body.height
    const drop = CLIMB_HANG * inst.body.arm
    const rise = Math.max(0, Math.min(1, (bodyY - (inst.hang.lipY - drop)) / span))
    inst.hang.mantlePhase = ease(inst.hang.mantlePhase, rise, dt, 14)
    // …and how far IN the body has walked past the lip, along its facing.
    ctx.vB.set(0, 0, -1).applyQuaternion(ctx.qB)
    const over = (ctx.vA.x - h.lipX) * ctx.vB.x + (ctx.vA.z - h.lipZ) * ctx.vB.z
    h.mantleIn = ease(h.mantleIn, Math.max(0, Math.min(1, over / (CLIMB_IN * inst.body.height))), dt, 14)
  } else {
    // THE FEET HAND OVER (ADR 0112). A climb that topped out placed both feet
    // on the ledge with its own leg solve; the standing foot IK that takes
    // over on this frame is told they are its plants, so its first solve is
    // the pose the climb left — no plant under the hip, no pop. A climb that
    // was cut short (a drop, a hit) placed nothing worth keeping.
    if (h.feetFound && h.mantlePhase > 0.85) {
      for (const [foot, at] of [[inst.footL, h.footLead], [inst.footR, h.footTrail]] as const) {
        foot.plant.copy(at)
        foot.normal.set(0, 1, 0)
        foot.target.copy(at)
        foot.planted = true
        foot.hasTarget = true
        foot.stepT = -1
      }
    }
    h.feetFound = false
    h.mantleIn = 0
    inst.hang.mantlePhase = 0
  }
}

/** Mix a bone axis from three beat poses at weights that sum to 1. */
const mix3 = (
  t: Record<string, Partial<Euler3>>, bone: string, axis: 'x' | 'y' | 'z',
  a: number, b: number, c: number, wa: number, wb: number, wc: number,
): void => {
  const e = t[bone] ?? (t[bone] = {})
  e[axis] = a * wa + b * wb + c * wc
}

/** FK body targets: HANG_POSE + pendulum sway, climber-feet brace mix, the
 *  corner and the reach, and the mantle's three beats (pull → crest → stand). */
export function hangTargets(t: Record<string, Partial<Euler3>>, inst: RigInst, mantling: boolean): void {
  applyPose(t, HANG_POSE)
  // A slow pendulum sway keeps the dangle alive. The LEGS are the doll's now
  // (ADR 0063) and swing on their own, so this is what is left of it: the
  // pelvis, and the leg targets the doll blends away from at 0.75 weight.
  const sw = Math.sin(inst.idle * 0.9) * 0.05
  t.pelvis!.z = sw * 0.5
  t.thighL!.z = sw
  t.thighR!.z = sw
  // THE SHIMMY'S LEAN. A body travelling a ledge hangs off the leading arm and
  // rolls into the direction it is going; the trailing arm straightens. On the
  // SPINE because a hang holds it at tone 1, so the rig owns it outright —
  // whereas an authored leg here would be blended 3/4 away by the doll.
  const sh = Math.max(-1, Math.min(1, inst.hang.shimmy / SHIMMY_REF))
  if (Math.abs(sh) > 0.01) {
    const lean = SHIMMY_LEAN * sh
    t.belly!.z = (t.belly!.z ?? 0) + lean * 0.45
    t.chest!.z = (t.chest!.z ?? 0) + lean * 0.55
    // The head leads — you look where you are going along the ledge, and it is
    // the cheapest thing on a body that says "this is deliberate".
    t.head!.y = (t.head!.y ?? 0) + lean * 0.9
    t.pelvis!.z = (t.pelvis!.z ?? 0) - lean * 0.3 // hips trail the shoulders
    // …and the TWIST toward the reaching hand, on the hand cycle rather than
    // the traverse. `shimmyHand`'s `along` is already the sawtooth: +1 is the
    // hand out ahead, −1 behind, so the difference between the two sides IS
    // which way the shoulders are turned.
    const l = shimmyHand(inst.hang.shimmyPhase, 'L').along
    const r = shimmyHand(inst.hang.shimmyPhase, 'R').along
    const twist = SHIMMY_TWIST * ((r - l) / 2) * Math.abs(sh) * (sh < 0 ? -1 : 1)
    t.belly!.y = (t.belly!.y ?? 0) + twist * 0.4
    t.chest!.y = (t.chest!.y ?? 0) + twist * 0.6
    // The head holds its line while the chest turns under it — you keep
    // looking along the ledge, not at your own shoulder.
    t.head!.y = (t.head!.y ?? 0) - twist * 0.5
  }
  // THE CORNER: turn toward it and look round it, drop the outer shoulder,
  // swing the hips away. +y turns LEFT and +z rolls LEFT on the upright bones,
  // so a corner on the right (dir +1) takes the negative of each.
  const cw = inst.hang.cornerW
  if (cw > 0.01 && !mantling) {
    const d = -inst.hang.cornerDir
    const rw = inst.hang.reach
    t.belly!.y = (t.belly!.y ?? 0) + d * CORNER_TWIST * 0.35 * cw
    t.chest!.y = (t.chest!.y ?? 0) + d * (CORNER_TWIST * 0.65 * cw + REACH_TWIST * rw)
    t.belly!.x = (t.belly!.x ?? 0) + CORNER_LEAN_BACK * 0.6 * cw
    t.chest!.x = (t.chest!.x ?? 0) + CORNER_LEAN_BACK * 0.4 * cw
    t.head!.y = (t.head!.y ?? 0) + d * (CORNER_PEEK * cw + REACH_PEEK * rw)
    t.head!.z = (t.head!.z ?? 0) + d * 0.1 * cw
    t.chest!.z = (t.chest!.z ?? 0) + d * (CORNER_DROP * cw + REACH_ROLL * rw)
    t.pelvis!.z = (t.pelvis!.z ?? 0) - d * CORNER_HIP * cw
    // Feeling for a hold, the eyes go to where the hand is going: down the
    // wall past the corner.
    t.head!.x = (t.head!.x ?? 0) - REACH_GLANCE_DOWN * rw
  }
  // Climber feet: with wall under the knees (probed in hangArms), the
  // legs come up and the toes brace against it. Pads keep the dangle.
  const b = inst.hang.braced
  if (b > 0.01) {
    const mixB = (k: string, target: number): void => {
      const e = t[k]!
      e.x = (e.x ?? 0) * (1 - b) + target * b
    }
    mixB('thighL', 0.92)
    mixB('thighR', 0.74)
    mixB('shinL', -1.22)
    mixB('shinR', -1.02)
    mixB('footL', 0.62)
    mixB('footR', 0.55)
  }
  if (mantling) {
    // THE THREE BEATS, each a pose, mixed by where the body is on its climb.
    // The hands are `hangArms`'s (pressed on the lip through the crest, off
    // over the stand) and the feet are its leg solve's from the hook on; the
    // arm and leg targets here are what those solves blend over — and what
    // draws if a probe misses — so they are the same shapes, not placeholders.
    const mp = inst.hang.mantlePhase
    const crest = band(mp, CREST_IN, CREST_FULL)
    const stand = band(inst.hang.mantleIn, STAND_IN, STAND_FULL)
    const wa = 1 - crest
    const wb = crest * (1 - stand)
    const wc = stand
    // How far INTO the pull: the trailing toe pushes off the face and the
    // lead knee finishes driving up.
    const pull = band(mp, 0, CREST_IN)
    // The stand's last beat: the torso arrives with a touch of arch and
    // settles, the way a body that has just hauled itself up straightens.
    const arch = Math.sin(Math.PI * stand) * 0.05
    // PULL: chest to the wall, hips under it, head over the lip.
    // CREST: the whole body folded forward over the hands and the hooked foot.
    // STAND: upright.
    // The crest folds the whole body over the top — the chest well past the
    // edge, the head up to look where it is going — so the upper body is ON
    // the platform before the hips are.
    mix3(t, 'pelvis', 'x', -0.18, -1.0, 0, wa, wb, wc)
    mix3(t, 'belly', 'x', -0.2, -0.3, -0.02 + arch * 0.4, wa, wb, wc)
    mix3(t, 'chest', 'x', -0.26, -0.25, -0.03 + arch, wa, wb, wc)
    mix3(t, 'head', 'x', 0.5, 0.7, 0.02, wa, wb, wc)
    // The LEAD leg: knee driven up beside the lip, then hooked on top (the
    // solve owns it from LEAD_HOOK_IN), then the step-up.
    mix3(t, 'thighL', 'x', 1.9, 1.9, 0.1, wa, wb, wc)
    mix3(t, 'shinL', 'x', -1.5, -1.3, -0.15, wa, wb, wc)
    mix3(t, 'footL', 'x', 0.5, 0.4, 0.05, wa, wb, wc)
    // The TRAILING leg: the toe pushes off the face — the thigh sweeps back
    // through the pull — then swings up and over, tucked, and lands.
    mix3(t, 'thighR', 'x', 0.25 - 0.45 * pull, 0.95, 0.1, wa, wb, wc)
    mix3(t, 'shinR', 'x', -0.7, -1.5, -0.15, wa, wb, wc)
    mix3(t, 'footR', 'x', 0.35, 0.3, 0.05, wa, wb, wc)
    // The arms follow the solve's own path — up to the lip, then pressing
    // down in front as the shoulders rise past the hands, then swinging on
    // down to the sides as they come away. Stated in the SAME representation
    // the solve returns (2.8 rad is the hang's arm, up and forward; it is
    // also −3.5), because the spring underneath eases the raw number: a
    // target on the far side of the wrap would carry the release round the
    // BACK, which was the "arms thrown up behind him" bug in its first life.
    for (const side of ['L', 'R'] as const) {
      const out = side === 'L' ? -1 : 1
      mix3(t, `arm${side}`, 'x', 2.6, 0.7, 0.15, wa, wb, wc)
      mix3(t, `arm${side}`, 'z', out * 0.2, out * 0.2, out * 0.14, wa, wb, wc)
      mix3(t, `foreArm${side}`, 'x', 1.6, 0.5, 0.4, wa, wb, wc)
    }
    t.pelvis!.z = 0
    t.thighL!.z = 0
    t.thighR!.z = 0
  }
}

/**
 * Where the climb's feet go: the lead foot's hook and the trailing foot's
 * landing, on the top surface in from the remembered lip. Probed once per
 * climb — a foot lands on the real top, not on the lip's height extended
 * inward — and remembered until the climb ends.
 */
function findMantleFeet(world: SimWorld, inst: RigInst, fx: number, fz: number): void {
  const h = inst.hang
  const leg = inst.body.leg
  const side = FOOT_SIDE * inst.body.radius
  // The body's right along the lip.
  const rx = -fz
  const rz = fx
  const place = (out: THREE.Vector3, inward: number, lateral: number): void => {
    const x = h.lipX + fx * inward + rx * lateral
    const z = h.lipZ + fz * inward + rz * lateral
    const top = world.raycast([x, h.lipY + LIP_UNDER_UP * leg, z], [0, -1, 0], LIP_UNDER_DOWN * leg, inst.ent.id, undefined, {
      excludeSensors: true,
    })
    const y = top && top.normal[1] >= 0.6 && Math.abs(top.point[1] - h.lipY) < LIP_UNDER_TOL * leg ? top.point[1] : h.lipY
    out.set(x, y, z)
  }
  place(h.footLead, LEAD_FOOT_IN * leg, -side)
  place(h.footTrail, TRAIL_FOOT_IN * leg, side)
  h.feetFound = true
}

/**
 * Pin one foot to a world point with the leg solve — the foot IK's own solve,
 * against the pelvis frame `mantleLegs` built. Sole flat on a level top.
 */
function pinFoot(ctx: PoseCtx, inst: RigInst, side: 'L' | 'R', at: THREE.Vector3, w: number): void {
  const rig = inst.rig
  const thighDef = rig.bones[`thigh${side}`]
  const shinDef = rig.bones[`shin${side}`]
  const footDef = rig.bones[`foot${side}`]
  if (!thighDef || !shinDef || !footDef) return
  ctx.vT.set(at.x, at.y + ANKLE_H * inst.body.leg, at.z).applyMatrix4(ctx.mPelvisInv)
  const midline = MIDLINE_FOOT * inst.body.radius
  if (side === 'L') ctx.vT.x = Math.min(ctx.vT.x, -midline)
  else ctx.vT.x = Math.max(ctx.vT.x, midline)
  const ik = solveTwoBone(
    ctx.vT.x - thighDef.pivot[0],
    ctx.vT.y - thighDef.pivot[1],
    ctx.vT.z - thighDef.pivot[2],
    -shinDef.pivot[1], -footDef.pivot[1], -1,
    side === 'L' ? -0.85 : -0.1,
    side === 'L' ? 0.1 : 0.85,
    0.2 * inst.body.leg,
    inst.body.leg,
  )
  const pa = inst.angles[rig.bones.thighL.parent!]
  blendAngle(inst.angles, `thigh${side}`, w, ik.pitch, ik.roll, ik.twist)
  blendAngle(inst.angles, `shin${side}`, w, ik.bend)
  blendAngle(inst.angles, `foot${side}`, w, -((pa?.x ?? 0) + ik.pitch + ik.bend))
}

/**
 * THE MANTLE'S FEET: the lead foot hooks the top as the body crests and stays
 * pinned through the step-up; the trailing foot lands beside it as the body
 * stands. Runs after the write-out like the foot IK it stands in for, so a
 * pinned foot is still in the world while the pelvis it hangs off rises.
 */
function mantleLegs(ctx: PoseCtx, world: SimWorld, inst: RigInst, fx: number, fz: number, swayX: number, bobY: number): void {
  const h = inst.hang
  const pinLead = band(h.mantlePhase, LEAD_HOOK_IN, LEAD_HOOK_FULL)
  if (pinLead < 0.01) return
  if (!h.feetFound) findMantleFeet(world, inst, fx, fz)
  const rig = inst.rig
  const rootName = rig.bones.thighL.parent!
  ctx.boneLocal(rig.bones[rootName], inst.angles[rootName], swayX, bobY, ctx.mLocal)
  ctx.mPelvis.multiplyMatrices(ctx.mRoot, ctx.mLocal)
  ctx.mPelvisInv.copy(ctx.mPelvis).invert()
  pinFoot(ctx, inst, 'L', h.footLead, pinLead)
  const pinTrail = band(h.mantlePhase, TRAIL_LAND_IN, TRAIL_LAND_FULL)
  if (pinTrail > 0.01) pinFoot(ctx, inst, 'R', h.footTrail, pinTrail)
}

/**
 * Hanging hands: derive the lip from the pinned body (facing ray → wall,
 * down probe → its top), then hook both hands over the edge shoulder-width
 * apart — palms down, fingers curled past the lip. Every replica derives
 * the same grip from streamed state. During a mantle the body rises past
 * the lip and the SAME reach becomes a press-down: once the forward probe
 * clears the wall we keep pressing on the REMEMBERED edge (grip → press),
 * then fade the hands off over the top so they release to the stand pose —
 * they never fling overhead. `ctx.mRoot`/`ctx.vA` must hold this instance's
 * root frame and body position (the driver's pose pass sets them).
 *
 * At the END of a ledge (ADR 0112) the outer hand grips the corner instead of
 * the air past it, and while the stick pushes past the end it feels along the
 * wall for the next hold. And through a MANTLE this pass also owns the FEET —
 * `mantleLegs`, above.
 */
export function hangArms(ctx: PoseCtx, world: SimWorld, inst: RigInst, swayX: number, bobY: number): void {
  const rig = inst.rig
  const mantling = inst.ent.animState === AnimState.MANTLE
  // Facing + right axis from the streamed rotation, captured as scalars
  // (boneLocal reuses the vector scratch during the chest build below).
  ctx.vN.setFromMatrixColumn(ctx.mRoot, 2).negate()
  ctx.vN.y = 0
  if (ctx.vN.lengthSq() < 1e-4) return
  ctx.vN.normalize()
  const fx = ctx.vN.x
  const fz = ctx.vN.z
  const px = ctx.vA.x
  const py = ctx.vA.y
  const pz = ctx.vA.z
  // Every probe and grip offset below is a body dimension (ADR 0007): the
  // knee brace rides the LEG, the lip search and the grip ride the ARM, since
  // reaching a ledge is what an arm does. Left at canonical size a big body
  // grips a lip it is nowhere near and a small one misses the one it is on.
  const leg = inst.body.leg
  const arm = inst.body.arm
  // Climber option: wall at knee height → the stance braces the feet on
  // it (floating pads have nothing down there — the dangle stays).
  inst.hang.bracedWant =
    !mantling &&
    world.raycast([px, py - 0.3 * leg, pz], [fx, 0, fz], 0.7 * leg, inst.ent.id, undefined, { excludeSensors: true }) !== null
  // Find the ledge we are hanging from (`resolveLip`), and grip it.
  if (!resolveLip(inst, px, py, pz, fx, fz, arm, mantling, (o, d, r) =>
    world.raycast(o, d, r, inst.ent.id, undefined, { excludeSensors: true }))) return
  const h = inst.hang
  const edgeX = h.lipX
  const edgeZ = h.lipZ
  const lipY = h.lipY
  // The feet first: they outlive the hands, which come away over the stand.
  if (mantling) mantleLegs(ctx, world, inst, fx, fz, swayX, bobY)
  // Hands stay pressed on the ledge through the climb, then FADE off over the
  // top so they release to the neutral stand pose instead of clinging.
  let w = inst.climbBlend
  if (mantling) w *= 1 - band(h.mantleIn, CLIMB_HAND_RELEASE, CLIMB_HAND_OFF)
  if (w < 0.01) return
  // The body's right along the lip.
  const rx = -fz
  const rz = fx
  // WHERE THE LEDGE ENDS, under each hand's grip. One probe a side while it
  // finds top; a miss pays for the bisection. Not while mantling: the hands
  // are pressing the top the body is climbing onto, not walking along it.
  if (!mantling) {
    const hasLip = (s: number): boolean => {
      const x = edgeX + rx * s + fx * 0.06 * arm
      const z = edgeZ + rz * s + fz * 0.06 * arm
      const top = world.raycast([x, lipY + LIP_UNDER_UP * arm, z], [0, -1, 0], LIP_UNDER_DOWN * arm, inst.ent.id, undefined, {
        excludeSensors: true,
      })
      return top !== null && top.normal[1] >= 0.6 && Math.abs(top.point[1] - lipY) < LIP_UNDER_TOL * arm
    }
    const spread = GRIP_HALF_SPREAD * inst.body.radius + SHIMMY_REACH * arm
    h.endR = findLedgeEnd(hasLip, spread)
    h.endL = findLedgeEnd((s) => hasLip(-s), spread)
  }

  ctx.buildChestFrame(inst, rig, swayX, bobY)
  // Hand frame, shared by both hands: palm DOWN on the lip (z_h = up),
  // fingertips pointing in over the edge (-y_h = forward). Kept in qD; each
  // hand builds its own yawed copy in qC.
  ctx.vB.set(fz, 0, -fx) // x_h
  ctx.vG.set(-fx, 0, -fz) // y_h
  ctx.vN.set(0, 1, 0) // z_h
  ctx.mLocal.makeBasis(ctx.vB, ctx.vG, ctx.vN)
  ctx.qD.setFromRotationMatrix(ctx.mLocal)

  // Fingers relax from a hook (hanging) toward a flatter press as we crest —
  // and the palms slide in from the edge onto the top as the body comes over.
  const crest = mantling ? band(h.mantlePhase, CREST_IN, CREST_FULL) : 0
  const press = mantling ? smoothstep(Math.min(1, h.mantlePhase * 1.6)) : 0
  const inward = GRIP_IN * arm + PRESS_IN * arm * crest
  // HAND OVER HAND while travelling. Zero-weight when still, so a body just
  // hanging there grips exactly where it always did — the reach and the lift
  // are both multiplied by it, and at 0 the expressions below are the old ones
  // unchanged. Never during a mantle: those hands are pressing the lip to
  // climb, not walking along it.
  const shim = mantling ? 0 : Math.max(-1, Math.min(1, h.shimmy / SHIMMY_REF))
  const shimW = Math.abs(shim)
  const dir = shim < 0 ? -1 : 1
  // The corner and the reach, this frame.
  const cw = mantling ? 0 : h.cornerW
  const cornerSide = h.cornerDir > 0 ? 'R' : 'L'
  const pat = 0.5 - 0.5 * Math.cos((h.reachT / REACH_PERIOD) * Math.PI * 2)
  const reachK = mantling ? 0 : h.reach * pat
  for (const side of ['L' as const, 'R' as const]) {
    const sgn = side === 'L' ? -1 : 1
    // Where this hand is in its own cycle: along the lip, and clear of it.
    const hs = shimmyHand(h.shimmyPhase, side)
    let along = sgn * GRIP_HALF_SPREAD * inst.body.radius + hs.along * SHIMMY_REACH * arm * shimW * dir
    const lift = hs.lift * SHIMMY_LIFT * arm * shimW
    let open = 1 - 0.75 * hs.lift * shimW
    // THE CORNER: a hand past the end of the ledge grips the end of it. The
    // clamp is what keeps the hand on the crate; it applies at full strength
    // however far the body has settled, so a hand arriving at a corner
    // mid-traverse lands on it rather than on the air first.
    const end = side === 'R' ? h.endR : h.endL
    if (end < Infinity) {
      const corner = end - CORNER_IN * arm
      along = side === 'R' ? Math.min(along, corner) : Math.max(along, -corner)
    }
    // Grip: shoulder-width along the lip, a hair in past the edge — plus this
    // hand's own place in the traverse. A hand in flight also comes OFF the
    // wall a little (`lift` on the outward axis as well as up), or it would
    // scrape the face on its way to the next hold.
    let px = edgeX + rx * along + fx * (inward - lift * 0.6)
    let py = lipY + 0.015 * arm + lift
    let pz = edgeZ + rz * along + fz * (inward - lift * 0.6)
    ctx.qC.copy(ctx.qD)
    if (end < Infinity && side === cornerSide && cw > 0.001) {
      // THE ARÊTE GRIP, eased in: the palm on the side face, its back facing
      // out, the wrist below the fingers.
      const out = sgn * (end + SIDE_OUT * arm)
      const sx = edgeX + rx * out + fx * SIDE_IN * arm
      const sy = lipY - SIDE_DOWN * arm
      const sz = edgeZ + rz * out + fz * SIDE_IN * arm
      px += (sx - px) * cw
      py += (sy - py) * cw
      pz += (sz - pz) * cw
      ctx.vN.set(rx * sgn, 0, rz * sgn) // z_h: the back of the hand, outward
      ctx.vG.set(0, -1, 0) // y_h: toward the wrist, down the face
      ctx.vB.crossVectors(ctx.vG, ctx.vN) // x_h
      ctx.mLocal.makeBasis(ctx.vB, ctx.vG, ctx.vN)
      ctx.qC.setFromRotationMatrix(ctx.mLocal).slerp(ctx.qD, 1 - cw)
      // …and the REACH past it: off the corner, out along the line of the
      // lip, over the edge and down the far side, fingers open, palm turned
      // to feel along the face — then back to the corner.
      if (reachK > 0.001) {
        const far = sgn * (end + REACH_OUT * arm)
        const rxp = edgeX + rx * far
        const ryp = lipY + 0.015 * arm + REACH_LIFT * arm * Math.sin(Math.PI * reachK) - REACH_DROP * arm * reachK
        const rzp = edgeZ + rz * far
        px += (rxp - px) * reachK
        py += (ryp - py) * reachK
        pz += (rzp - pz) * reachK
        ctx.qB.setFromAxisAngle(UP, sgn * REACH_HAND_YAW)
        ctx.qA.copy(ctx.qD).premultiply(ctx.qB)
        ctx.qC.slerp(ctx.qA, reachK)
        open *= 1 - REACH_OPEN * reachK
      }
    }
    // The corner-side arm is allowed further across (see CORNER_ROLL_IN).
    const across = side === cornerSide ? cw : 0
    ctx.reachArm(
      inst, rig, side, px, py, pz, w,
      side === 'L' ? -1.5 : -0.3 - CORNER_ROLL_IN * across, side === 'L' ? 0.3 + CORNER_ROLL_IN * across : 1.5,
      CORNER_ACROSS * inst.body.radius * across,
    )
    ctx.conformHand(inst, rig, side, w, 1.9) // hang grips flex past the cone
    // …and the fingers OPEN as the hand leaves the lip. A hook that stayed
    // clenched through the reach is the tell that the hand is being dragged
    // rather than moved.
    blendAngle(inst.angles, `index${side}`, w, (0.6 - 0.5 * press) * open)
    blendAngle(inst.angles, `fingers${side}`, w, (0.7 - 0.5 * press) * open)
    blendAngle(inst.angles, `thumb${side}`, w, (0.3 - 0.1 * press) * open)
  }
}
