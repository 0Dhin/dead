import { smoothstep, type SimWorld } from '@schizo/engine'
import { HAND_OPEN, LAND_COMPRESS, LAND_RECOVER, VAULT_DUR, type Euler3 } from '../tuning'
import { blendAngle } from '../ik'
import type { RigInst } from '../types'
import type { PoseCtx } from '../ctx'

/**
 * VAULT — the speed vault over a low obstacle: a hard-coded envelope over the
 * vault clock (`inst.vaultT`), plus the plant-hand IK. The driver owns the
 * dispatch slot and the shared `climbBlend` arms-ownership weight (a vault
 * owns the plant hand through it, same as a hang owns both).
 *
 * Only one of this move's numbers is private enough to live here (ADR 0005's
 * follow-up). `VAULT_DUR` is a sim↔render SHARED number — `pawn-coupling.test.ts`
 * pins it to the pawn's `VAULT_TICKS·DT`, because the scripted body curve and
 * this pose must agree on how long a vault takes — and the landing handoff
 * borrows the driver's own `LAND_*` absorb clock and `HAND_OPEN` grip.
 */

// --- The absorb severity this move hands the RUN as it ends, so the vault
// flows into the stride instead of popping straight back to a sprint.
export const VAULT_LAND_SEV = 0.3 // landing severity handed to the run on touchdown

/** Clock lifecycle + the landing handoff. Vault clock over its own duration;
 *  as it finishes, hand the RUN a brief landing absorb (the gait pose reads
 *  landF) so the vault flows into the stride instead of popping straight to
 *  a sprint. */
export function updateVault(inst: RigInst, vaulting: boolean, dt: number): void {
  if (!vaulting && inst.vaultT > 0.5 && inst.land.clock > LAND_COMPRESS + LAND_RECOVER) {
    inst.land.sev = VAULT_LAND_SEV
    inst.land.clock = 0
  }
  inst.vaultT = vaulting ? Math.min(1, inst.vaultT + dt / VAULT_DUR) : 0
}

/**
 * FK body targets — pure function of the vault clock. Speed vault: the plant
 * hand IKs to the obstacle (vaultArms); the body sails low and forward, legs
 * sweeping through tucked to the off side — one sine envelope over the clock.
 * Three beats: PLANT (the right hand posts on the top, the body pikes and
 * TWISTS toward the leg sweep, rolling onto the hand), SWEEP (trail leg tucks
 * and swings across, lead trails), LAND (lead foot reaches the far side,
 * torso squares up, free arm drops into the run). `peak` is the crossing
 * bump; `fall` weights the touchdown.
 */
export function vaultTargets(t: Record<string, Partial<Euler3>>, vaultT: number): void {
  const vt = Math.min(1, vaultT)
  const peak = Math.sin(vt * Math.PI)
  const fall = smoothstep(Math.max(0, (vt - 0.55) * 2.2))
  // Root: pike hard forward, twist toward the sweep (left = +y), roll
  // onto the plant hand (right = -z). Exaggerated for a premium read.
  t.pelvis = { x: -0.52 * peak, y: 0.28 * peak, z: -0.22 * peak }
  // Trail leg (R) tucks TIGHT and sweeps wide across the top; lead leg (L)
  // trails, then reaches down to plant on the far side for the landing.
  t.thighR = { x: 1.55 * peak, z: -0.42 * peak }
  t.shinR = { x: -1.65 * peak }
  t.footR = { x: 0.5 * peak }
  t.thighL = { x: 0.7 * peak - 0.5 * fall, z: -0.78 * peak }
  t.shinL = { x: -0.7 * peak + 0.6 * fall }
  t.footL = { x: 0.4 * peak - 0.2 * fall }
  // Free arm (L) throws up and out for balance, then drops into the run;
  // the plant arm (R) posts (vaultArms IK) then pushes off hard on release.
  t.armL = { x: -1.25 * peak - 0.2 * fall, z: -0.35 - 0.18 * peak }
  t.foreArmL = { x: 0.35 + 0.7 * peak }
  t.armR = { x: 0.45 * peak - 0.7 * fall, z: 0.15 } // plant base; the IK refines it
  t.foreArmR = { x: 0.2 + 0.4 * fall }
  // Torso pikes + twists over the crossing; the head leads the landing and
  // counters the twist so the eyes stay on the far side.
  t.belly = { x: -0.16 * peak, y: 0.13 * peak }
  t.chest = { x: -0.26 * peak, y: 0.22 * peak }
  t.head = { x: 0.36 * peak - 0.14 * fall, y: -0.2 * peak }
}

/**
 * Speed vault: the lead hand plants on the obstacle top while the body
 * sails over it — probed straight down beside the lead hip, palm-down.
 * Hand lifts off through the back 30% of the vault clock. `ctx.mRoot`/
 * `ctx.vA` must hold this instance's root frame and body position.
 */
export function vaultArms(ctx: PoseCtx, world: SimWorld, inst: RigInst, swayX: number, bobY: number): void {
  const rig = inst.rig
  // The hand is on the object through the near-side plant, then pushes off as
  // the body swings over (it's out of reach once the crest lifts the shoulder).
  if (inst.vaultT > 0.5) return
  ctx.vN.setFromMatrixColumn(ctx.mRoot, 2).negate()
  ctx.vN.y = 0
  if (ctx.vN.lengthSq() < 1e-4) return
  ctx.vN.normalize()
  const fx = ctx.vN.x
  const fz = ctx.vN.z
  // Where the plant hand goes, and how far down it looks for the top: arm
  // reaches, body heights (ADR 0007).
  const arm = inst.body.arm
  const hx = ctx.vA.x - fz * 0.28 * inst.body.radius + fx * 0.35 * arm
  const hz = ctx.vA.z + fx * 0.28 * inst.body.radius + fz * 0.35 * arm
  // Probe from well ABOVE the object down: during the low near-side plant the
  // body center sits BELOW a waist-high top, so a ray from the body would miss
  // it — start high enough to catch the top whether we're low or cresting.
  const top = world.raycast([hx, ctx.vA.y + 0.7 * inst.body.height, hz], [0, -1, 0], 1.9 * inst.body.height, inst.ent.id, undefined, {
    excludeSensors: true,
  })
  if (!top || top.normal[1] < 0.6) return
  ctx.buildChestFrame(inst, rig, swayX, bobY)
  ctx.vB.set(fz, 0, -fx)
  ctx.vG.set(-fx, 0, -fz)
  ctx.vN.set(0, 1, 0)
  ctx.mLocal.makeBasis(ctx.vB, ctx.vG, ctx.vN)
  ctx.qC.setFromRotationMatrix(ctx.mLocal)
  const w = inst.climbBlend * Math.min(1, (0.5 - inst.vaultT) * 5)
  ctx.reachArm(inst, rig, 'R', top.point[0], top.point[1] + 0.015 * arm, top.point[2], w, -0.3, 1.5)
  ctx.conformHand(inst, rig, 'R', w, 1.9)
  blendAngle(inst.angles, 'indexR', w, HAND_OPEN.index)
  blendAngle(inst.angles, 'fingersR', w, HAND_OPEN.fingers)
  blendAngle(inst.angles, 'thumbR', w, HAND_OPEN.thumb)
}
