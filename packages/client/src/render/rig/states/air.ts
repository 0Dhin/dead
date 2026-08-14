import { ease, type SimWorld } from '@schizo/engine'
import {
  REACH_ARM, REACH_ARM_SPLAY, REACH_FOREARM, REACH_HEAD, REACH_RANGE, type Euler3,
} from '../tuning'
import type { RigInst } from '../types'
import type { PoseCtx } from '../ctx'

/**
 * AIRBORNE "reach" (M2): the gaze-lead + ledge-reach telegraph. Not a state
 * of its own — an overlay the driver runs while airborne and no whole-body
 * state (hang/vault/wallrun) owns the pose. The FK air pose itself lives in
 * poses.ts (airTargets); this is the affordance layer on top.
 */

/** Reach decays whenever we're not airborne; the airborne overlay below
 *  probes for a lip and eases it back up (one owner — no double-ease). */
export function decayReach(inst: RigInst, dt: number, airborne: boolean, climbing: boolean): void {
  if (!airborne || climbing) {
    inst.reach.hit = false
    inst.reach.blend = ease(inst.reach.blend, 0, dt, 12)
  }
}

/**
 * "The reach": airborne, the GAZE leads toward intent — and near a grabbable
 * ledge the HANDS reach for the lip (Drake's affordance tell). A local probe
 * mirrors the hang geometry (forward face → lip top in a reach window);
 * derived per-replica, no stream, no reading the sim's grab. When there's no
 * ledge the gaze holds where we're heading (down the arc). The driver gates
 * this on airborne && !climbing && no active move; `ctx.vA` must
 * hold the body position.
 */
export function reachOverlay(
  ctx: PoseCtx, world: SimWorld, t: Record<string, Partial<Euler3>>, inst: RigInst,
  entId: number, faceX: number, faceZ: number,
  vx: number, vy: number, vz: number, dt: number,
): void {
  let hit = false
  const wall = world.raycast(
    [ctx.vA.x, ctx.vA.y + 0.3 * inst.body.height, ctx.vA.z], [faceX, 0, faceZ], REACH_RANGE * inst.body.arm, entId, undefined,
    { excludeSensors: true },
  )
  if (wall) {
    // The lip search spans a body height above and below (ADR 0007) — a
    // giant reaches for ledges a default pawn cannot see, and a small body
    // stops telegraphing ones it could never grab.
    const span = 1.9 * inst.body.height
    const top = world.raycast(
      [wall.point[0] + faceX * 0.15, ctx.vA.y + span, wall.point[2] + faceZ * 0.15],
      [0, -1, 0], span, entId, undefined, { excludeSensors: true },
    )
    if (top && top.normal[1] >= 0.6) {
      const dh = top.point[1] - ctx.vA.y // lip height above the body center
      if (dh > 0.2 * inst.body.height && dh < 1.7 * inst.body.height) {
        hit = true
        inst.reach.x = wall.point[0]
        inst.reach.y = top.point[1]
        inst.reach.z = wall.point[2]
      }
    }
  }
  inst.reach.hit = hit
  inst.reach.blend = ease(inst.reach.blend, hit ? 1 : 0, dt, 12)

  // Look-at target: the ledge when reaching, else where we're heading.
  let tx: number, ty: number, tz: number
  if (inst.reach.blend > 0.02) {
    tx = inst.reach.x; ty = inst.reach.y; tz = inst.reach.z
  } else {
    tx = ctx.vA.x + vx * 0.35
    tz = ctx.vA.z + vz * 0.35
    ty = ctx.vA.y + (vy < 0 ? -1.2 : 0.2) // watch the landing on the way down
  }
  // Aim the head in the facing frame (+x head = look UP, +y head = look LEFT;
  // right axis for a −Z facing is (−faceZ, faceX)).
  const ex = tx - ctx.vA.x
  const ey = ty - (ctx.vA.y + 1.4)
  const ez = tz - ctx.vA.z
  const fwd = ex * faceX + ez * faceZ
  const rgt = ex * -faceZ + ez * faceX
  const horiz = Math.max(1e-3, Math.sqrt(fwd * fwd + rgt * rgt))
  const yawT = Math.max(-0.6, Math.min(0.6, Math.atan2(rgt, fwd)))
  const pitchT = Math.max(-0.7, Math.min(0.7, Math.atan2(ey, horiz)))
  const hh = t.head ?? (t.head = {})
  hh.x = (hh.x ?? 0) + pitchT * REACH_HEAD
  hh.y = (hh.y ?? 0) - yawT * REACH_HEAD
  const hc = t.chest ?? (t.chest = {})
  hc.y = (hc.y ?? 0) - yawT * REACH_HEAD * 0.3 // chest follows the gaze a little

  // Near a ledge: the arms reach up toward the lip — this eases straight into
  // the HANG_POSE grab (arms overhead) if the catch fires.
  if (inst.reach.blend > 0.02) {
    const rb = inst.reach.blend
    const reachTo = (k: string, x: number, z?: number): void => {
      const e = t[k] ?? (t[k] = {})
      e.x = (e.x ?? 0) * (1 - rb) + x * rb
      if (z !== undefined) e.z = (e.z ?? 0) * (1 - rb) + z * rb
    }
    reachTo('armL', REACH_ARM, -REACH_ARM_SPLAY)
    reachTo('armR', REACH_ARM, REACH_ARM_SPLAY)
    reachTo('foreArmL', REACH_FOREARM)
    reachTo('foreArmR', REACH_FOREARM)
  }
}
