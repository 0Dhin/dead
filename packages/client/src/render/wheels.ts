import { qMul, qRel, qRotate, type Q4, type SimWorld, type V3 } from '@schizo/engine'
import { qTwistX, qTwistY } from './quat'
import type { Views } from '../def'
import type { PrimPools } from './pools'

/**
 * Wheel truing (ViewDef.wheelPose): redraw each wheel as
 * base ∘ steerYaw ∘ spin, discarding the off-axis flex the joint chain picks
 * up under cornering load — a fast wheel's gyroscopic precession bends it a
 * few degrees off camber ("caving" + wobble), which the solver holds as soft
 * constraint error and releases after the turn. The SIM keeps that flex (it
 * is real physics; replicas/hashes see nothing from us) — only the drawn
 * instances are re-posed, the spin/lamps pattern. Zero-scrub geometry makes
 * this exact: the wheel flexes purely about its own center, so truing the
 * rotation never displaces it. Render side: plain Math is fine here.
 *
 * ALSO the home of tyre SQUASH (render-only deformation): the wheel flattens
 * under load so it reads heavy and alive. Load is derived from suspension
 * compression — the ref carrier/hub's height in the chassis frame vs a slow
 * self-calibrating baseline (so a bump or corner-entry weight-transfer shows,
 * and the steady stance relaxes to neutral). It drives a WORLD-axis squash via
 * pools.overrideScale (never a body-local scale — that would wobble with spin).
 */

// Squash tuning (live-tunable).
const SQUASH_K = 0.09 // peak vertical flatten at full load
const SQUASH_FLOOR = 0.9 // never flatter than this (never looks deflated)
const LOAD_REF = 0.05 // m of dynamic compression that reads as full load
const BASELINE_TAU = 1.2 // s the neutral baseline takes to follow the stance
const MIN_SQUASH = 0.004 // below this, clear the override (skip the matrix work)

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x)

export class WheelSync {
  private baseline = new Map<number, number>() // wheel id → chassis-frame rest height

  frame(world: SimWorld, dt: number): void {
    for (const ent of world.entities.values()) {
      const poses = this.views[ent.defName]?.wheelPose
      if (!poses) continue
      for (const p of poses) {
        const wheelId = ent.partIds.get(p.wheel)
        const refId = ent.partIds.get(p.ref)
        const baseId = ent.partIds.get(p.base)
        const wheel = wheelId !== undefined ? world.bodies.get(wheelId) : undefined
        const ref = refId !== undefined ? world.bodies.get(refId) : undefined
        const base = baseId !== undefined ? world.bodies.get(baseId) : undefined
        if (!wheel || !ref || !base) continue
        const qW = wheel.currRot as Q4
        const qR = ref.currRot as Q4
        const qB = base.currRot as Q4
        // Steering yaw of the ref in the base frame (twist about Y)…
        const yaw = qTwistY(qRel(qB, qR))
        // …and the wheel's rolling angle in the ref frame (twist about X).
        const spin = qTwistX(qRel(qR, qW))
        // Rebuild the ideal wheel: base ∘ RotY(yaw) ∘ RotX(spin).
        const hy = yaw / 2, hx = spin / 2
        const ideal = qMul(qMul(qB, [0, Math.sin(hy), 0, Math.cos(hy)]), [Math.sin(hx), 0, 0, Math.cos(hx)])
        // overrideRot composes body ∘ override, so the correction is the
        // wheel-local delta from its (flexed) body rot to the ideal.
        this.pools.overrideRot(wheel.id, qRel(qW, ideal))
        for (const name of p.extras ?? []) {
          const id = ent.partIds.get(name)
          const rec = id !== undefined ? world.bodies.get(id) : undefined
          if (!rec) continue
          this.pools.overrideRot(rec.id, qRel(rec.currRot as Q4, ideal))
        }
        this.squash(wheel.id, ref.currPos, base.currPos, qB, dt)
      }
    }
  }

  /** Flatten a wheel by its suspension compression — the ref's height along the
   *  chassis up-axis, measured against a slow baseline so only real load (bump,
   *  corner transfer) squashes; the extras (rim/boss) stay full-size. */
  private squash(wheelId: number, refPos: V3, basePos: V3, baseRot: Q4, dt: number): void {
    const up = qRotate(baseRot, [0, 1, 0]) // chassis up in world
    const dx = refPos[0] - basePos[0]
    const dy = refPos[1] - basePos[1]
    const dz = refPos[2] - basePos[2]
    const axialY = dx * up[0] + dy * up[1] + dz * up[2] // carrier height in the chassis frame
    let base = this.baseline.get(wheelId)
    if (base === undefined) base = axialY
    const load = clamp01((axialY - base) / LOAD_REF) // + = compressed toward the hull
    // Self-calibrating baseline: eases toward the current height so the steady
    // stance reads as neutral and only deviations (dynamic load) squash.
    this.baseline.set(wheelId, base + (axialY - base) * Math.min(1, dt / BASELINE_TAU))
    const squashY = 1 - SQUASH_K * load
    if (1 - squashY < MIN_SQUASH) {
      this.pools.overrideScale(wheelId, null)
      return
    }
    const bulge = 1 + 0.5 * (1 - squashY) // rough volume: bulge the contact patch out
    this.pools.overrideScale(wheelId, [bulge, Math.max(SQUASH_FLOOR, squashY), bulge])
  }

  constructor(
    private pools: PrimPools,
    private views: Views,
  ) {}
}
