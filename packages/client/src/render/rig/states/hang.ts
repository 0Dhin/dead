import { AnimState, ease, smoothstep, type SimWorld } from '@schizo/engine'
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

/** Ledge hang: arms stretched overhead (the lip IK refines them), torso
 *  long, legs dangling with a soft asymmetric bend, eyes up the wall. */
export const HANG_POSE: PoseTable = {
  pelvis: {},
  thighL: { x: 0.34 }, thighR: { x: 0.22 },
  shinL: { x: -0.8 }, shinR: { x: -0.55 },
  footL: { x: 0.38 }, footR: { x: 0.3 },
  armL: { x: -2.75, z: -0.16 }, armR: { x: -2.75, z: 0.16 },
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

/** Blend/clock lifecycle (every frame — blends must ease OUT after exit):
 *  climber-feet brace weight + the height-based mantle progress. */
export function updateHang(inst: RigInst, dt: number, hanging: boolean, mantling: boolean, bodyY: number): void {
  inst.hang.braced = ease(inst.hang.braced, inst.hang.bracedWant && hanging ? 1 : 0, dt, 8)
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
  // A slow pendulum sway keeps the dangle alive.
  const sw = Math.sin(inst.idle * 0.9) * 0.05
  t.pelvis!.z = sw * 0.5
  t.thighL!.z = sw
  t.thighR!.z = sw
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
  // Find the lip while we hang below it (wall face → its top). Once the body
  // has climbed OVER the lip the forward probe clears — then keep pressing on
  // the REMEMBERED edge so the arms travel grip → press-down, not overhead.
  const wall = world.raycast([px, py + 0.85 * arm, pz], [fx, 0, fz], 0.8 * arm, inst.ent.id, undefined, {
    excludeSensors: true,
  })
  let edgeX: number
  let edgeZ: number
  let lipY: number
  if (wall) {
    const top = world.raycast(
      [wall.point[0] + fx * 0.1 * arm, py + 1.2 * arm, wall.point[2] + fz * 0.1 * arm],
      [0, -1, 0], 0.8 * arm, inst.ent.id, undefined, { excludeSensors: true },
    )
    if (!top || top.normal[1] < 0.6) {
      inst.hang.lipHit = false
      return
    }
    edgeX = wall.point[0]
    edgeZ = wall.point[2]
    lipY = top.point[1]
    inst.hang.lipX = edgeX
    inst.hang.lipZ = edgeZ
    inst.hang.lipY = lipY
    inst.hang.lipHit = true
  } else if (mantling && inst.hang.lipHit) {
    edgeX = inst.hang.lipX // body cleared the lip mid-climb — press the remembered edge
    edgeZ = inst.hang.lipZ
    lipY = inst.hang.lipY
  } else {
    inst.hang.lipHit = false
    return
  }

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
  for (const side of ['L', 'R'] as const) {
    const sgn = side === 'L' ? -1 : 1
    // Grip: shoulder-width along the lip, a hair in past the edge.
    ctx.reachArm(
      inst, rig, side,
      edgeX - fz * sgn * 0.19 * inst.body.radius + fx * 0.05 * arm,
      lipY + 0.015 * arm,
      edgeZ + fx * sgn * 0.19 * inst.body.radius + fz * 0.05 * arm,
      w, side === 'L' ? -1.5 : -0.3, side === 'L' ? 0.3 : 1.5,
    )
    ctx.conformHand(inst, rig, side, w, 1.9) // hang grips flex past the cone
    blendAngle(inst.angles, `index${side}`, w, 0.6 - 0.5 * press)
    blendAngle(inst.angles, `fingers${side}`, w, 0.7 - 0.5 * press)
    blendAngle(inst.angles, `thumb${side}`, w, 0.3 - 0.1 * press)
  }
}
