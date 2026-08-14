import { AnimFlags, AnimState, ease, smoothstep, type BodyRec, type EntityInst, type SimWorld } from '@schizo/engine'
import { TOUCH_WALL_NY, type Euler3 } from '../tuning'
import type { RigInst } from '../types'
import type { PoseCtx } from '../ctx'

/**
 * WALLRUN — the run gait keeps PUMPING inside a whole-skeleton root tilt:
 * the tilt is what reads as running ON a wall (spine rolls alone read as a
 * leaning man sliding past). Four pieces, driver-called in pipeline order:
 * blend+side latch → FK overlay over the gait → root tilt (position
 * load-bearing: mutates ctx.vA/qB immediately before mRoot.compose) →
 * trailing palm on the face.
 *
 * The feel constants are HERE, not in `rig/tuning.ts`, because they are
 * private to this move — nothing else in the rig reads one. A move is only
 * droppable-and-portable if its numbers travel with it (ADR 0005's follow-up);
 * a wallrun whose tilt lives in framework tuning is copyable but not
 * copyable-with-its-feel. `TOUCH_WALL_NY` above is the counter-example that
 * stays: the driver's wall-avoid and brace passes read the same threshold, so
 * it is shared, not ours.
 */

// --- Wall-run feel. The whole skeleton tilts about the travel axis — feet ON
// the wall, head out over the drop — and the gait keeps pumping inside that
// tilted frame. Legs press a touch further into the face, soles evert flat
// onto it, the spine arcs back toward level (a curve, not a plank), the outer
// arm flies wide for balance, the head holds the horizon. Sign convention is
// the rig's: +z rolls an upright bone LEFT.
export const WALLRUN_TILT = 0.55 // whole-skeleton roll about the travel axis (rad ~32°)
export const WALLRUN_OUT = 0.1 // root push-out off the face (m) — everted feet PRESS the wall instead of clipping through it
export const WALLRUN_ARC = 0.3 // spine curve back toward level, spread over belly/chest
export const WALLRUN_LEG_IN = 0.18 // legs angle past the body tilt into the face (rad)
export const WALLRUN_FOOT_FLAT = 0.5 // sole eversion onto the face (rad) — feet run the WALL, not the air
export const WALLRUN_ARM_OUT = 0.3 // outer arm splays wide (rad) — the balance read
export const WALLRUN_HEAD_COUNTER = 0.75 // fraction of the tilt the head rolls back level
export const WALLRUN_DRIVE = 0.1 // extra forward torso lean — the run reads DRIVEN, not carried
export const WALLRUN_EASE = 12 // weight ease-in (1/s) — the catch is quick; release runs at 8
export const WALLRUN_HAND_H = 0.35 // palm probe/plant height above body center — shoulder-ish
export const WALLRUN_HAND_RAY = 1.05 // probe reach toward the face (gap 0.42 + arm slack)
export const WALLRUN_HAND_LEAD = 0.22 // palm leads the body along travel — reaching, not dragging
export const WALLRUN_HAND_FOLLOW = 14 // contact-point trail speed (1/s) — the face rushes past
export const WALLRUN_HAND_W = 0.7 // palm weight cap — a trailing fingertip brush; the tilt is the star

/** Blend lifecycle: quick in (it's a catch), softer out. The side LATCHES
 *  while active — the flag drops with the state, and the fade-out needs it. */
export function updateWallrun(inst: RigInst, ent: EntityInst, dt: number): void {
  const wallrunning = ent.animState === AnimState.WALLRUN
  if (wallrunning) inst.wallrun.left = (ent.animFlags & AnimFlags.WALLRUN_L) !== 0
  inst.wallrun.blend = ease(inst.wallrun.blend, wallrunning ? 1 : 0, dt, wallrunning ? WALLRUN_EASE : 8)
}

/**
 * FK overlay over the already-written gait targets (the driver calls
 * gaitTargets first — real speed along the face drives the pump): legs press
 * a touch further into the face, soles evert flat onto it, the spine arcs
 * back toward level, the outer arm flies wide, and the head counters the
 * root tilt to hold the horizon. The wall-side palm trails the face via
 * wallrunArm (arm overlays below).
 */
export function wallrunTargets(t: Record<string, Partial<Euler3>>, inst: RigInst): void {
  const wb = smoothstep(inst.wallrun.blend)
  const s = inst.wallrun.left ? 1 : -1 // wall side in "+z rolls LEFT" bone terms
  // Legs/feet: hanging-bone z rolls read mirrored (vault precedent:
  // -z sweeps a thigh LEFT) — toward a LEFT wall is -z down the legs.
  t.thighL!.z = (t.thighL!.z ?? 0) - s * WALLRUN_LEG_IN * wb
  t.thighR!.z = (t.thighR!.z ?? 0) - s * WALLRUN_LEG_IN * wb
  t.footL!.z = -s * WALLRUN_FOOT_FLAT * wb
  t.footR!.z = -s * WALLRUN_FOOT_FLAT * wb
  // Spine arcs back toward level — a living curve against the root tilt.
  t.pelvis!.z = (t.pelvis!.z ?? 0) + s * WALLRUN_ARC * 0.25 * wb
  t.belly!.z = (t.belly!.z ?? 0) + s * WALLRUN_ARC * 0.35 * wb
  t.belly!.x = (t.belly!.x ?? 0) - WALLRUN_DRIVE * wb * 0.45
  t.chest!.z = (t.chest!.z ?? 0) + s * WALLRUN_ARC * 0.4 * wb
  t.chest!.x = (t.chest!.x ?? 0) - WALLRUN_DRIVE * wb * 0.55
  // Outer arm wide for balance (arm z: - splays LEFT arm out, + the right).
  if (inst.wallrun.left) t.armR!.z = (t.armR!.z ?? 0) + WALLRUN_ARM_OUT * wb
  else t.armL!.z = (t.armL!.z ?? 0) - WALLRUN_ARM_OUT * wb
  // Head rolls back level against the ROOT tilt (which reads as -s·TILT
  // in bone-roll terms: the top tips away from the wall).
  t.head!.z = (t.head!.z ?? 0) + s * WALLRUN_TILT * WALLRUN_HEAD_COUNTER * wb
}

/**
 * Wall-run ROOT TILT: the whole skeleton pivots about the travel axis —
 * feet onto the wall, head out over the drop. This is what reads as
 * running ON a wall; spine rolls alone read as a leaning man sliding
 * past. A small push-out off the face keeps the everted feet PRESSING
 * the wall instead of clipping through it. Render-only, eased by the
 * wall-run weight, so the tilt rolls in on the catch and out on release.
 * Mutates ctx.vA (root position) and ctx.qB (root rotation) IN PLACE —
 * must run immediately before the driver's mRoot.compose.
 */
export function wallrunRootTilt(ctx: PoseCtx, inst: RigInst): void {
  if (inst.wallrun.blend <= 0.001) return
  const wb = smoothstep(inst.wallrun.blend)
  const away = inst.wallrun.left ? 1 : -1 // +right is away from a LEFT wall
  ctx.vB.set(1, 0, 0).applyQuaternion(ctx.qB) // yaw-frame right (pre-tilt)
  ctx.vA.addScaledVector(ctx.vB, away * WALLRUN_OUT * inst.body.radius * wb)
  ctx.vG.set(0, 0, -1).applyQuaternion(ctx.qB) // travel axis (facing = run dir)
  // +angle about the travel axis tips the top toward the RIGHT — so a
  // right-side wall needs the negative (top tips left, away from it).
  ctx.qA.setFromAxisAngle(ctx.vG, (inst.wallrun.left ? 1 : -1) * WALLRUN_TILT * wb)
  ctx.qB.premultiply(ctx.qA)
}

/**
 * Wall-run palm: probe toward the face (which side is the replicated
 * WALLRUN_L flag, latched on the instance), ease the contact against the
 * rushing wall, LEAD it along travel — the hand reaches onto the face, never
 * drags behind — and land it with the shared hand-on-wall IK, fingers tilted
 * by the run direction. Derived per replica (probe + IK), zero netcode.
 */
export function wallrunArm(
  ctx: PoseCtx, world: SimWorld, inst: RigInst, rec: BodyRec,
  free: boolean, vx: number, vz: number, swayX: number, bobY: number, dt: number,
): void {
  const rig = inst.rig
  if (!free || rig.bones.armL?.parent === undefined) return
  const s = inst.wallrun.left ? 'L' : 'R'
  const sgn = inst.wallrun.left ? -1 : 1
  ctx.vB.setFromMatrixColumn(ctx.mRoot, 0) // pawn right axis (unit, flat)
  const h = world.raycast(
    // Palm height is a body height, its reach an arm, its lead a stride —
    // all body dimensions (ADR 0007).
    [rec.currPos[0], rec.currPos[1] + WALLRUN_HAND_H * inst.body.height, rec.currPos[2]],
    [ctx.vB.x * sgn, 0, ctx.vB.z * sgn], WALLRUN_HAND_RAY * inst.body.arm, inst.ent.id, undefined,
    { excludeSensors: true },
  )
  if (h && !h.body.isDynamic() && Math.abs(h.normal[1]) < TOUCH_WALL_NY) {
    ctx.vN.set(h.normal[0], h.normal[1], h.normal[2])
    const vdotn = vx * ctx.vN.x + vz * ctx.vN.z
    ctx.vG.set(vx - ctx.vN.x * vdotn, 0, vz - ctx.vN.z * vdotn)
    if (ctx.vG.lengthSq() > 1e-4) ctx.vG.setLength(WALLRUN_HAND_LEAD * inst.body.leg)
    ctx.vT.set(
      h.point[0] + ctx.vG.x,
      h.point[1] + Math.sin(inst.phase) * 0.03, // a whisper of the stride in the palm
      h.point[2] + ctx.vG.z,
    )
    if (inst.wallrun.blend < 0.06) {
      inst.wallrun.point.copy(ctx.vT)
      inst.wallrun.normal.copy(ctx.vN)
    } else {
      inst.wallrun.point.lerp(ctx.vT, Math.min(1, dt * WALLRUN_HAND_FOLLOW))
      inst.wallrun.normal.lerp(ctx.vN, Math.min(1, dt * WALLRUN_HAND_FOLLOW)).normalize()
    }
  }
  // A missed probe (a gap flashing past) keeps the last eased contact — the
  // sim is still running the wall, so the hand holds rather than flinches.
  // Capped weight + light closeness: a trailing fingertip brush, not a
  // plant — the root tilt is the star and a heavy palm fights it.
  const w = smoothstep(inst.wallrun.blend) * WALLRUN_HAND_W
  if (w < 0.02) return
  ctx.buildChestFrame(inst, rig, swayX, bobY)
  // Fingers tilt along the run — the palm lands oriented with the travel.
  ctx.vG.set(vx, 0, vz)
  const tl = ctx.vG.length()
  const tx = tl > 0.5 ? (ctx.vG.x / tl) * 0.6 : 0
  const tz = tl > 0.5 ? (ctx.vG.z / tl) * 0.6 : 0
  ctx.handOnWall(inst, rig, s, inst.wallrun.point, inst.wallrun.normal, tx, tz, 0.6, w)
}
