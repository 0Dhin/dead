import { AnimState, ease, smoothstep, type SimWorld, type V3 } from '@schizo/engine'
import { CLIMB_HANG, applyPose, type Euler3, type PoseTable } from '../tuning'
import { blendAngle } from '../ik'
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
 */

/**
 * Ledge hang: arms stretched overhead (the lip IK refines them), torso long,
 * legs dangling with a soft asymmetric bend, eyes up the wall.
 *
 * THE ARM PITCH IS THE FALLBACK, and it has to be a pose and not a placeholder.
 * The lip IK overrides these bones on every frame it finds an edge, so for a
 * long time nobody saw them — and what was underneath was `-2.75`, which puts
 * the hand 433 mm above the shoulder and **425 mm BEHIND the chest**. Overhead,
 * and thrown back over the head. The moment a probe missed — a pole, a rail,
 * anything thin — that is what drew, and it is the "arms going behind our head
 * and body" report. The mantle's own release pose carries a comment about
 * exactly this shape ("the old -2.75 start was the arms thrown up behind him
 * bug"); it was fixed there and left standing here.
 *
 * -4.2 is measured, not taste: it puts the hand 429 mm above the shoulder and
 * 338 mm in front of the chest, against the IK grip's own 424 and 339. So the
 * pose the arms fall back to is now the pose they were reaching for, and a
 * probe that misses costs a few millimetres instead of three quarters of a
 * metre.
 */
export const HANG_POSE: PoseTable = {
  pelvis: {},
  thighL: { x: 0.34 }, thighR: { x: 0.22 },
  shinL: { x: -0.8 }, shinR: { x: -0.55 },
  footL: { x: 0.38 }, footR: { x: 0.3 },
  armL: { x: -4.2, z: -0.16 }, armR: { x: -4.2, z: 0.16 },
  foreArmL: { x: 0.2 }, foreArmR: { x: 0.2 },
  belly: { x: 0.1 }, chest: { x: 0.14 }, head: { x: 0.3 },
}

// --- Ledge climb (mantle). The rig derives the climb BEAT from the body's
// height between the hang and standing on top — monotonic, so it never stalls
// or reverses. The hands stay PRESSED on the lip through the climb (grip →
// press-up) and release to neutral only near the top, so they never fling
// overhead. The span they are measured against is CLIMB_HANG, above.
export const CLIMB_RISE = 1.9 // hang bottom → standing on top, meters (normalizes the beat)
export const CLIMB_HAND_RELEASE = 0.65 // fraction climbed before the hands leave the ledge

// --- THE SHIMMY (ADR 0063). Travelling the lip had no pose at all: the sim
// slid the pinned capsule sideways and every drawn bone came from the same
// static table, so a body crossed two metres of ledge as a statue on rails.
// Measured over 281 shimmying ticks, the drawn foot moved 88 mm relative to
// the body — all 88 of it the idle pendulum, identical to standing still.
//
// Nothing about it is streamed and nothing needs to be: `driveHang` sets no
// anim flags and `AnimFlags` has no bit left (ADR 0040 spent the last one).
// The body's POSITION is streamed to every replica, and a shimmy is exactly a
// body moving along a wall — so the speed is DERIVED, the same argument ADR
// 0040 makes for the corpse dissolve.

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

/** Blend/clock lifecycle (every frame — blends must ease OUT after exit):
 *  climber-feet brace weight + the height-based mantle progress. */
export function updateHang(
  inst: RigInst, dt: number, hanging: boolean, mantling: boolean, ctx: PoseCtx,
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
  if (mantling) {
    // Height-based climb progress (0 hang → 1 standing on top). Monotonic —
    // the body only rises through a mantle — so the beats never stall or
    // reverse the way the old body-vs-lip threshold could.
    // Scale the climb span with the body so the mantle beats stay in sync with
    // the size-scaled pawn hang drop — a giant crests over a taller span. The
    // DROP rides the arm, because it mirrors the pawn's HANG_DROP which
    // resolvePawnTuning scales by arm reach (the hands grip the real lip); the
    // RISE is hang-bottom to standing, which is a height. This comment
    // described the scaling before the scaling existed.
    const span = CLIMB_RISE * inst.body.height
    const drop = CLIMB_HANG * inst.body.arm
    const rise = Math.max(0, Math.min(1, (bodyY - (inst.hang.lipY - drop)) / span))
    inst.hang.mantlePhase = ease(inst.hang.mantlePhase, rise, dt, 14)
  } else inst.hang.mantlePhase = 0
}

/** FK body targets: HANG_POSE + pendulum sway, climber-feet brace mix, and
 *  the mantle's height-keyed beats (pull → over → stand). */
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
  // Climber feet: with wall under the knees (probed in hangArms), the
  // legs come up and the toes brace against it. Pads keep the dangle.
  const b = inst.hang.braced
  if (b > 0.01) {
    const mix = (k: string, target: number): void => {
      const e = t[k]!
      e.x = (e.x ?? 0) * (1 - b) + target * b
    }
    mix('thighL', 0.92)
    mix('thighR', 0.74)
    mix('shinL', -1.22)
    mix('shinR', -1.02)
    mix('footL', 0.62)
    mix('footR', 0.55)
  }
  if (mantling) {
    // Beats from the height-based climb progress (mp): PULL (hip-drive,
    // the lead knee comes up, hands hook the lip), OVER (hips crest and
    // the WHOLE body pitches forward over the edge — the lean is what
    // reads as climbing, not an elevator), STAND (legs unfold). hangArms
    // keeps the HANDS pressed on the ledge through the climb and fades
    // them off near the top; these arm targets are the neutral pose that
    // release eases toward — down by the sides, NEVER overhead (the old
    // -2.75 start was the "arms thrown up behind him" bug).
    const mp = inst.hang.mantlePhase
    const oW = Math.min(1, mp * 1.8)
    const pW = smoothstep(Math.max(0, (mp - 0.5) / 0.5))
    t.thighL = { x: 1.5 - 1.15 * pW }
    t.shinL = { x: -1.35 + 1.2 * pW }
    t.footL = { x: 0.45 - 0.45 * pW }
    t.thighR = { x: 0.75 * oW * (1 - pW) }
    t.shinR = { x: -0.35 - 0.75 * oW * (1 - pW) }
    t.footR = { x: 0.3 * oW * (1 - pW) }
    t.pelvis!.x = -0.55 * oW * (1 - 0.85 * pW)
    t.belly!.x = -0.12 - 0.06 * oW + 0.14 * pW
    t.chest!.x = -0.18 - 0.06 * oW + 0.2 * pW
    t.head!.x = 0.05 + 0.3 * oW * (1 - pW)
    t.armL = { x: 0.05, z: -0.14 }
    t.armR = { x: 0.05, z: 0.14 }
    t.foreArmL = { x: 0.45 }
    t.foreArmR = { x: 0.45 }
  }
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
 */
export function hangArms(ctx: PoseCtx, world: SimWorld, inst: RigInst, swayX: number, bobY: number): void {
  const rig = inst.rig
  const mantling = inst.ent.animState === AnimState.MANTLE
  // Hands stay pressed on the ledge through the climb, then FADE off over the
  // top so they release to the neutral stand pose instead of clinging.
  let w = inst.climbBlend
  if (mantling) {
    w *= 1 - smoothstep(Math.max(0, (inst.hang.mantlePhase - CLIMB_HAND_RELEASE) / (1 - CLIMB_HAND_RELEASE)))
  }
  if (w < 0.01) return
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
  // Climber option: wall at knee height → the stance braces the feet on
  // it (floating pads have nothing down there — the dangle stays).
  // Every probe and grip offset below is a body dimension (ADR 0007): the
  // knee brace rides the LEG, the lip search and the grip ride the ARM, since
  // reaching a ledge is what an arm does. Left at canonical size a big body
  // grips a lip it is nowhere near and a small one misses the one it is on.
  const leg = inst.body.leg
  const arm = inst.body.arm
  inst.hang.bracedWant =
    world.raycast([px, py - 0.3 * leg, pz], [fx, 0, fz], 0.7 * leg, inst.ent.id, undefined, { excludeSensors: true }) !== null
  // Find the ledge we are hanging from (`resolveLip`), and grip it.
  if (!resolveLip(inst, px, py, pz, fx, fz, arm, mantling, (o, d, r) =>
    world.raycast(o, d, r, inst.ent.id, undefined, { excludeSensors: true }))) return
  const edgeX = inst.hang.lipX
  const edgeZ = inst.hang.lipZ
  const lipY = inst.hang.lipY

  ctx.buildChestFrame(inst, rig, swayX, bobY)
  // Hand frame, shared by both hands: palm DOWN on the lip (z_h = up),
  // fingertips pointing in over the edge (-y_h = forward).
  ctx.vB.set(fz, 0, -fx) // x_h
  ctx.vG.set(-fx, 0, -fz) // y_h
  ctx.vN.set(0, 1, 0) // z_h
  ctx.mLocal.makeBasis(ctx.vB, ctx.vG, ctx.vN)
  ctx.qC.setFromRotationMatrix(ctx.mLocal)

  // Fingers relax from a hook (hanging) toward a flatter press as we crest.
  const press = mantling ? smoothstep(Math.min(1, inst.hang.mantlePhase * 1.6)) : 0
  // HAND OVER HAND while travelling. Zero-weight when still, so a body just
  // hanging there grips exactly where it always did — the reach and the lift
  // are both multiplied by it, and at 0 the expressions below are the old ones
  // unchanged. Never during a mantle: those hands are pressing the lip to
  // climb, not walking along it.
  const shim = mantling ? 0 : Math.max(-1, Math.min(1, inst.hang.shimmy / SHIMMY_REF))
  const shimW = Math.abs(shim)
  const dir = shim < 0 ? -1 : 1
  for (const side of ['L' as const, 'R' as const]) {
    const sgn = side === 'L' ? -1 : 1
    // Where this hand is in its own cycle: along the lip, and clear of it.
    const hs = shimmyHand(inst.hang.shimmyPhase, side)
    const along = hs.along * SHIMMY_REACH * arm * shimW * dir
    const lift = hs.lift * SHIMMY_LIFT * arm * shimW
    // Grip: shoulder-width along the lip, a hair in past the edge — plus this
    // hand's own place in the traverse. A hand in flight also comes OFF the
    // wall a little (`lift` on the outward axis as well as up), or it would
    // scrape the face on its way to the next hold.
    ctx.reachArm(
      inst, rig, side,
      edgeX - fz * (sgn * 0.19 * inst.body.radius + along) + fx * (0.05 * arm - lift * 0.6),
      lipY + 0.015 * arm + lift,
      edgeZ + fx * (sgn * 0.19 * inst.body.radius + along) + fz * (0.05 * arm - lift * 0.6),
      w, side === 'L' ? -1.5 : -0.3, side === 'L' ? 0.3 : 1.5,
    )
    ctx.conformHand(inst, rig, side, w, 1.9) // hang grips flex past the cone
    // …and the fingers OPEN as the hand leaves the lip. A hook that stayed
    // clenched through the reach is the tell that the hand is being dragged
    // rather than moved.
    const open = 1 - 0.75 * hs.lift * shimW
    blendAngle(inst.angles, `index${side}`, w, (0.6 - 0.5 * press) * open)
    blendAngle(inst.angles, `fingers${side}`, w, (0.7 - 0.5 * press) * open)
    blendAngle(inst.angles, `thumb${side}`, w, (0.3 - 0.1 * press) * open)
  }
}
