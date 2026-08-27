import { AnimState, Buttons, DT, type BodyCap, type Ctx, type InputFrame, type V3 } from '@schizo/engine'
import { type PlayerState } from '../state'
import { packTones } from '../muscle'
import { stowedOrPinned, yawFacingWall } from '../shared'

/**
 * How much muscle the LEGS keep while hanging — the rest is gravity's.
 *
 * A hang used to hold every lane at tone 1.00, which means "the rig owns this
 * bone entirely": the sim actively muscled the legs into the drive pose while
 * the capsule dangled, and the drawn legs came from a static table with a 2.9°
 * sine on them. Measured over 384 hanging ticks, the drawn foot moved 88 mm
 * relative to the body — and 88 of those 88 were that one sine, unchanged
 * whether the body was still or shimmying two metres along the ledge.
 *
 * Dropping the LEG lanes hands the legs to the doll, which is hanging off a
 * pinned pelvis with a knee that already has a cone: they fall, they swing when
 * the body moves, and they scuff the wall they are against, for free and
 * without a single authored frame (ADR 0063).
 *
 * NOT zero. A dead leg reads as unconscious; a hanging climber's legs carry a
 * little tone and the knee does not fully collapse. 0.25 keeps that much and
 * gives gravity the rest. The ARMS and SPINE stay at 1 on purpose — the arms
 * are IK'd onto the real lip and the rig owns them, which is also what makes
 * the render gate a matter of tone rather than a second switch.
 */
const HANG_LEG_TONE = 0.25

/**
 * …and how much they keep while TRAVELLING the lip.
 *
 * A body that is merely hanging holds its legs together on its own: measured
 * over a still hang, the hip splays −3°…−1° and the feet sit 229–268 mm apart
 * against hips 190 mm apart. That is a dangle, and it is right.
 *
 * A SHIMMY is what came loose. The body translates sideways and the slack legs
 * pendulum after it with nothing to oppose them: splay −26°…+14°, and the feet
 * ranging from 86 mm (crossed) to 533 mm (spread) — a scissor, not a swing,
 * and the "legs move in ways they wouldn't" report.
 *
 * So the legs TENSE to move and relax to hang, which is also what a climber
 * does. 0.35 takes the foot gap to 195–346 mm: the legs still swing as a pair,
 * they just stop crossing and splaying. Higher locks them — at 0.45 the gap is
 * an 11 mm range, which is a mannequin.
 */
const HANG_LEG_TONE_MOVE = 0.35
/** Per-tick ease between the two. The tone system recovers UP on its own but a
 *  cap DROPS instantly, so without this letting go of the stick slackens the
 *  legs on one tick. ~0.2 s each way. */
const HANG_TENSE_EASE = 0.08

/**
 * Hang: pinned under the lip, facing the wall. A/D shimmies while the ledge
 * continues, S/Ctrl drops, Space/W mantles given headroom.
 *
 * Returns true when it owns this tick (the driver runs the epilogue + returns).
 */
export const driveHang = (
  ctx: Ctx,
  st: PlayerState,
  body: BodyCap,
  inp: InputFrame,
  pressed: (b: number) => boolean,
): boolean => {
  const {
    CAPSULE_HALF,
    HANG_DROP,
    HANG_WALL_GAP,
    LEAP_BACK,
    LEAP_REGRAB,
    LEAP_SIDE,
    LEAP_UP,
    MANTLE_CLEAR,
    MANTLE_IN,
    MANTLE_TICKS,
    REGRAB_TICKS,
    SHIMMY_SPEED,
  } = st.t
  if (!st.hang) return false
  const h = st.hang
  const n = h.normal
  const yawQ2 = yawFacingWall(n)
  // Brief on-wall settle: the climb can't fire until it counts down, so a
  // catch made while still holding W doesn't instantly roll into a mantle.
  if (st.hangHold > 0) st.hangHold--
  const canMantle = st.hangHold <= 0
  // Shimmy: strafe along the ledge tangent, only while both the lip top
  // and the wall face still exist at the new spot.
  const d = inp.move[0]
  if (d !== 0) {
    const step = SHIMMY_SPEED * DT * d
    const cand: V3 = [h.point[0] + n[2] * step, h.point[1], h.point[2] - n[0] * step]
    const over: V3 = [cand[0] - n[0] * 0.12, cand[1] + 0.3, cand[2] - n[2] * 0.12]
    const top = ctx.raycast(over, [0, -1, 0], 0.6, { excludeSensors: true })
    // Face check rides just under the lip top — thin lips have no wall
    // below them, and the ray must actually span its own start offset.
    const face = ctx.raycast(
      [cand[0] + n[0] * 0.6, cand[1] - 0.07, cand[2] + n[2] * 0.6],
      [-n[0], 0, -n[2]], 0.7, { excludeSensors: true },
    )
    // Body-height obstruction along the strafe: at an inner corner the lip
    // and face probes keep hitting the HUNG wall (they run parallel to the
    // side wall), so without this the capsule shimmies into the side wall.
    // Cast from the capsule center along the tangent past its leading edge.
    const sgn = d > 0 ? 1 : -1
    const center: V3 = [
      h.point[0] + n[0] * HANG_WALL_GAP,
      h.point[1] - HANG_DROP,
      h.point[2] + n[2] * HANG_WALL_GAP,
    ]
    const sideBlock = ctx.raycast(
      center, [sgn * n[2], 0, -sgn * n[0]],
      Math.abs(step) + 0.37, { excludeSensors: true }, // step + capsule r + skin
    )
    if (
      top && !top.body.isDynamic() && top.normal[1] > 0.75 &&
      Math.abs(top.point[1] - h.point[1]) < 0.12 &&
      face && !face.body.isDynamic() &&
      !(sideBlock && !sideBlock.body.isDynamic())
    ) {
      h.point = [cand[0], top.point[1], cand[2]]
    }
  }
  const pos: V3 = [
    h.point[0] + n[0] * HANG_WALL_GAP,
    h.point[1] - HANG_DROP,
    h.point[2] + n[2] * HANG_WALL_GAP,
  ]
  body.setPosition(pos)
  body.setVelocity([0, 0, 0])
  body.setRotation(yawQ2)
  stowedOrPinned(ctx, st, pos, yawQ2, [0, 0, 0])

  // Mantle needs standing headroom over the landing point. A ray from
  // inside solid geometry reports an immediate hit, so shallow lips
  // (nothing to stand on) correctly refuse.
  const tryMantle = (): boolean => {
    const to: V3 = [h.point[0] - n[0] * MANTLE_IN, h.point[1] + CAPSULE_HALF + MANTLE_CLEAR, h.point[2] - n[2] * MANTLE_IN]
    const room = ctx.raycast([to[0], h.point[1] + 0.05, to[2]], [0, 1, 0], 1.85, { excludeSensors: true })
    if (room) return false
    st.mantle = {
      from: body.position(), to, t: 0, dur: MANTLE_TICKS,
      kind: 'mantle', exit: [-n[0] * 1.6, 0, -n[2] * 1.6], hump: 0,
    }
    st.hang = null
    // THE MANTLE TAKES ITS LEGS BACK, on the tick it starts. A climb is a
    // rig-driven sequence — pull, crest, stand — and the doll trailing behind
    // it would fight the pose. Left to recover on its own the legs would still
    // be a quarter physical two thirds of the way up, because the ramp is
    // `1/DOLL_RECOVER_TICKS` a tick and a mantle is shorter than that.
    st.doll.tone.legL = 1
    st.doll.tone.legR = 1
    return true
  }
  if (pressed(Buttons.JUMP)) {
    // Space LEAPS: sideways with A/D (the lip traverse), backward off
    // the wall with S, and straight up when there's nothing to mantle —
    // rising back through the catch window re-grabs the next hold.
    if (Math.abs(inp.move[0]) > 0.5) {
      st.hang = null
      st.regrab = LEAP_REGRAB
      const s = inp.move[0]
      // Full vertical impulse: the staggered-lip traverse is up AND over.
      body.setVelocity([n[2] * s * LEAP_SIDE + n[0] * 0.3, LEAP_UP, -n[0] * s * LEAP_SIDE + n[2] * 0.3])
    } else if (inp.move[2] > 0.5) {
      st.hang = null
      st.regrab = REGRAB_TICKS
      body.setVelocity([n[0] * LEAP_BACK[0], LEAP_BACK[1], n[2] * LEAP_BACK[0]])
    } else if (canMantle && !tryMantle()) {
      st.hang = null
      st.regrab = LEAP_REGRAB
      body.setVelocity([n[0] * 0.15, LEAP_UP, n[2] * 0.15])
    }
  } else if (canMantle && inp.move[2] < -0.5) {
    tryMantle()
  } else if (inp.move[2] > 0.5 || pressed(Buttons.CROUCH)) {
    // Drop: a nudge off the wall, and don't instantly re-catch.
    st.hang = null
    st.regrab = REGRAB_TICKS
    body.setVelocity([n[0] * 1.5, 0, n[2] * 1.5])
  }
  // THE LEGS ARE GRAVITY'S while we hang. Capped the way every other regime
  // caps a lane (doll.ts recovers each toward 1 by `1/DOLL_RECOVER_TICKS` a
  // tick, so a cap re-applied here holds and simply stops holding when the
  // hang ends — nothing has to remember to put it back).
  //
  // Written AFTER `driveDoll`, which runs first in the pawn's tick, so it
  // lands on the next one. A hang is hundreds of ticks and the recovery ramp
  // is 27 of them; one tick of lag at each end is not observable.
  // WHAT IS LOAD-BEARING STAYS THE RIG'S, AND ONLY THE LEGS ARE FREE.
  //
  // A hanging body carries its whole weight through two hands, a pair of arms
  // and a braced torso. That chain is under maximal tension and is precisely
  // the part that does NOT go slack when something hits you — if it did, you
  // would not be hanging any more. The legs are the only thing with nothing
  // to do.
  //
  // So this PINS the upper chain rather than merely leaving it alone. Leaving
  // it alone was not the same thing: `dollImpact` drops the struck region's
  // tone on any hit, and a zombie swipe took the SPINE lane to 0.09. The arms
  // are positioned by their parent (ADR 0061), so a chest blended nine tenths
  // of the way toward a physical torso swinging on the end of a pin dragged
  // the whole grip with it — measured, the drawn hand went 246 mm INSIDE the
  // wall it was gripping.
  //
  // The head is deliberately left free: it is a leaf, nothing hangs off it,
  // and a flinch there is the reaction worth keeping.
  st.doll.tone.armL = 1
  st.doll.tone.armR = 1
  st.doll.tone.spine = 1
  // …and the LEGS are gravity's, tensing to travel. Capped the way every other
  // regime caps a lane (doll.ts recovers each toward 1 by
  // `1/DOLL_RECOVER_TICKS` a tick, so a cap re-applied here holds and simply
  // stops holding when the hang ends — nothing has to remember to put it back).
  // …and the world may STOP them. Ghosted legs swing through whatever is under
  // the lip, which is fine over a drop and wrong against a wall — and a hang is
  // usually against a wall. Asked every tick because the request lapses
  // (doll.ts consumes it), so it cannot outlive the hang.
  st.doll.legsSolid = true
  st.hangTense += (Math.min(1, Math.abs(d)) - st.hangTense) * HANG_TENSE_EASE
  const legCap = HANG_LEG_TONE + (HANG_LEG_TONE_MOVE - HANG_LEG_TONE) * st.hangTense
  st.doll.tone.legL = Math.min(st.doll.tone.legL, legCap)
  st.doll.tone.legR = Math.min(st.doll.tone.legR, legCap)
  // …and PUBLISH the corrected word on THIS tick rather than the next one.
  // `driveDoll` runs first in the pawn's tick and has already sent whatever
  // `onHit` left behind, so without this there is a single frame where the
  // wire says the grip went slack. One frame is enough: the rig eases a tone
  // change at 0.43 of the gap per frame and the arm it eases toward is
  // dangling, which is 124 mm of the 246.
  ctx.setTone(packTones(st.doll.tone))
  ctx.setAnim(AnimState.HANG, 0, inp.pitch)
  return true
}
