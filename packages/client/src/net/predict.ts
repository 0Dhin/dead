import { AnimState, qMul, qNorm, qRotate, type SimWorld, type Q4, type V3 } from '@schizo/engine'
import type { EntityStateMsg } from '@schizo/engine/net'

/**
 * Client prediction for the locally-possessed pawn (v4 authoritative model).
 *
 * The client steps its own world every tick with its own sampled input — the
 * pawn IS predicted, for free, by the same sim the server runs. What this
 * class adds is the reconciliation: every server snapshot carries the pawn's
 * authoritative state at some PAST tick; we compare it against what we
 * predicted for that same tick (a small pose-history ring) and, when they
 * disagree beyond noise, shift the pawn's CURRENT pose by the measured delta
 * — preserving the motion predicted since the snapshot tick — while banking
 * the visual error so the render eases instead of popping.
 *
 * Determinism is the warrant: with a steady input and no server-side
 * surprises, the two sims compute bit-identical trajectories and the delta
 * is zero — reconciliation costs nothing and corrects nothing (the
 * prediction-exactness test pins this). Corrections fire only when the
 * server genuinely knew better: a hit knockback the prediction never saw, a
 * collision with another player's entity, an input frame applied at a
 * different tick under latency.
 *
 * Input timing is the load-bearing assumption: frames must ARRIVE at the
 * hub before their stamped tick steps, or the hub falls back to latest-wins
 * and every input change diverges the two sims. v7 bought that with a fixed
 * 3-tick run-ahead (LAN-only, measured broken past ~66 ms RTT — constant
 * corrections at internet latency); v9 adapts the run-ahead to the hub's
 * measured arrival lead (net/runahead.ts, ADR 0030), so this class stays
 * quiet at any RTT the cap covers.
 */

/** Ignore deltas below this — float noise + interpolation dust, not
 *  divergence. Correcting inside the noise floor would jitter the pawn. */
const POS_EPS = 0.02 // m
const ROT_EPS = 0.03 // rad (quaternion angle)
/** A velocity divergence past this snaps velocity too (a server-side knock
 *  the prediction never saw must carry its momentum, not just its offset).
 *  Vertical velocity NEEDS this at a tight bar — it is gravity-integrated,
 *  not recomputed from input, so un-snapped divergence compounds (raising
 *  the bar to 6 in an experiment let bump-contact divergence grow to 8 m
 *  and fork local ragdolls). The snap looked like an impact to the pawn's
 *  Δv detector and forged local-only staggers — solved at the source:
 *  applyPredictedCorrection stamps the entity and the script disarms its
 *  detector for that one tick (ctx.wasCorrected). */
const VEL_EPS = 1.0 // m/s

/** Held-entity (vehicle) bands — looser than the pawn's: a 2.2 t truck's
 *  nonlinear tire/suspension sim integrates honest per-tick residuals into
 *  visible drift, and corrections are banked into the render error smooth,
 *  so the bands trade slack for never fighting the wheel feel. */
const HELD_POS_EPS = 0.08 // m
const HELD_ROT_EPS = 0.05 // rad
const HELD_VEL_EPS = 1.5 // m/s

/** Poses kept per tick — 2 s at 60 Hz; snapshots older than this can't be
 *  reconciled (they're also no longer worth reconciling against). */
const HISTORY_TICKS = 120

interface PartPose {
  pos: V3
  rot: Q4
  linvel: V3
}

const qAngle = (a: Q4, b: Q4): number => {
  const dot = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  return 2 * Math.acos(Math.min(1, dot))
}

export class Predictor {
  private history = new Map<number, PartPose[]>()
  /** Per-HELD-entity pose history (the driven truck): entity → tick → parts.
   *  The pawn keeps its own tuned ring above. */
  private heldHistory = new Map<number, Map<number, PartPose[]>>()
  /** Corrections applied (HUD/diagnostics). */
  corrections = 0
  /** The pawn's share of that total. The truck's bands are 4× the pawn's
   *  (HELD_POS_EPS below), so one mixed counter cannot answer "is the thing
   *  the player STEERS being corrected", which is what a lag report means. */
  pawnCorrections = 0
  /** The SIZE of the pawn corrections, metres — running sum and peak of the
   *  capsule delta actually applied. A count alone cannot separate twenty
   *  invisible 2 cm nudges from one 40 cm warp the player saw, and the
   *  latency work (ADR 0030) reasons entirely in magnitudes this class
   *  measured and discarded. */
  corrPosSum = 0
  corrPosMax = 0

  /** Record the predicted pose of `pawnId` at the world's CURRENT tick.
   *  Call after every stepped tick. */
  record(world: SimWorld, pawnId: number): void {
    // Evict FIRST: both early returns below skip the rest of this method, and
    // pairing the eviction with the `set` meant a skipped tick also skipped
    // its eviction, leaking that entry until the map was cleared.
    this.history.delete(world.tick - HISTORY_TICKS)
    const ent = world.entities.get(pawnId)
    if (!ent) return
    const parts: PartPose[] = []
    for (const bodyId of ent.partIds.values()) {
      const rec = world.bodies.get(bodyId)
      if (!rec) return
      const t = rec.rb.translation()
      const q = rec.rb.rotation()
      const lv = rec.rb.linvel()
      parts.push({ pos: [t.x, t.y, t.z], rot: [q.x, q.y, q.z, q.w], linvel: [lv.x, lv.y, lv.z] })
    }
    this.history.set(world.tick, parts)
  }

  /** Record predicted poses for the entities this replica HOLDS (a possessed
   *  vehicle above all). Call after every stepped tick, beside record(). */
  recordHeld(world: SimWorld, ids: Iterable<number>): void {
    const live = new Set<number>()
    for (const id of ids) {
      live.add(id)
      const ent = world.entities.get(id)
      if (!ent) continue
      const parts: PartPose[] = []
      let ok = true
      for (const bodyId of ent.partIds.values()) {
        const rec = world.bodies.get(bodyId)
        if (!rec) { ok = false; break }
        const t = rec.rb.translation()
        const q = rec.rb.rotation()
        const lv = rec.rb.linvel()
        parts.push({ pos: [t.x, t.y, t.z], rot: [q.x, q.y, q.z, q.w], linvel: [lv.x, lv.y, lv.z] })
      }
      if (!ok) continue
      let ring = this.heldHistory.get(id)
      if (!ring) {
        ring = new Map()
        this.heldHistory.set(id, ring)
      }
      ring.delete(world.tick - HISTORY_TICKS)
      ring.set(world.tick, parts)
    }
    // A released entity stops being recorded — drop its ring so the map
    // cannot grow with every crate ever touched.
    for (const id of this.heldHistory.keys()) if (!live.has(id)) this.heldHistory.delete(id)
  }

  /**
   * Reconcile the pawn against its authoritative snapshot state at `tick`.
   *
   * The CAPSULE (part 0) is the only part reconciled, and looking at the
   * others was actively harmful. Parts 1+ are the standing doll: derived
   * state, not a simulation racing the server toward a shared goal.
   * `driveDoll` re-pins the pelvis to the capsule and the muscles pull the
   * limbs back inside one tick, so any divergence there heals for free.
   *
   * What the old whole-entity form did: `maxVel` was a max across all ten
   * parts and `snapVel` a single boolean for the entity, so one limb whipping
   * through a flinch — trivially past 1 m/s of divergence under real latency
   * — hard-wrote the server's velocities onto every body, including the
   * capsule. A limb-only disagreement snapped the movement velocity of the
   * body the player was steering.
   */
  reconcile(world: SimWorld, pawnId: number, e: EntityStateMsg, tick: number): void {
    const predicted = this.history.get(tick)
    // A SHORTER list is legal, not a mismatch: the state lane drops trailing
    // parts the replica already knows (settled tails, and ADR 0032's declared
    // pose tail), and only part 0 is reconciled anyway. Requiring equality
    // here meant a trimmed own-pawn packet returned before reconciling at
    // all — corrections would read ZERO while the pawn silently stopped being
    // corrected, which is the most expensive kind of green. A LONGER list is
    // still a genuine shape disagreement.
    if (!predicted || e.parts.length === 0 || predicted.length < e.parts.length) return
    // While the doll owns the body the capsule is a smoothed anchor riding
    // the pelvis, not a predicted thing — and client and hub run their own
    // crash detectors on physics that differ, so they can be in different
    // phases of the same tumble. Correcting across that fights the tumble at
    // maximum magnitude; the snapshots re-converge it when the pawn stands.
    if (world.entities.get(pawnId)?.animState === AnimState.RAGDOLL) return
    const p = predicted[0]
    const s = e.parts[0]
    if (!p || !s) return
    const dPos = Math.hypot(s.pos[0] - p.pos[0], s.pos[1] - p.pos[1], s.pos[2] - p.pos[2])
    const dRot = qAngle(s.rot, p.rot)
    const dVel = Math.hypot(
      s.linvel[0] - p.linvel[0], s.linvel[1] - p.linvel[1], s.linvel[2] - p.linvel[2],
    )
    if (dPos < POS_EPS && dRot < ROT_EPS && dVel < VEL_EPS) return // prediction confirmed

    this.corrections++
    this.pawnCorrections++
    this.corrPosSum += dPos
    if (dPos > this.corrPosMax) this.corrPosMax = dPos
    // A one-entry sparse array: applyPredictedCorrection skips parts with no
    // delta, so the doll is left to its pin rather than teleported.
    const deltas = [{
      dp: [s.pos[0] - p.pos[0], s.pos[1] - p.pos[1], s.pos[2] - p.pos[2]] as V3,
      dr: qMulConj(s.rot, p.rot),
    }]
    world.applyPredictedCorrection(
      pawnId,
      deltas,
      dVel >= VEL_EPS ? [{ linvel: s.linvel, angvel: s.angvel }] : undefined,
    )
    // The history behind the correction is now wrong by the same delta —
    // drop it. The history AHEAD of it (ticks recorded since `tick`, not yet
    // confirmed) is wrong by exactly the shift just applied: the next 2–3
    // in-flight snapshots reconcile against those entries, RE-measure the
    // same delta, and re-apply it — a correction overlap whose loop gain
    // crosses 1 under any SUSTAINED divergence source. Pressing on another
    // player's stale-streamed capsule is exactly such a source (their pose
    // lags run-ahead + a send interval), and this was the shove explosion:
    // banks compounding 0.3 m → tens of km while every velocity stayed calm
    // (the shove test's phase-2 signature). Shifting the surviving entries
    // by the applied delta makes the next packets measure only NEW
    // divergence — gain < 1, sustained contact heals like everything else.
    const d0 = deltas[0]!
    for (const [t, parts] of this.history) {
      if (t <= tick) {
        this.history.delete(t)
        continue
      }
      const h = parts[0]
      if (!h) continue
      h.pos[0] += d0.dp[0]
      h.pos[1] += d0.dp[1]
      h.pos[2] += d0.dp[2]
      h.rot = qNorm(qMul(d0.dr, h.rot))
    }
  }

  /**
   * Reconcile a HELD entity (the driven vehicle) against its authoritative
   * snapshot. Snapshots skip what this replica holds (applyEntityState's
   * holder check), and the pawn predictor never looked at vehicles — so a
   * driven truck FREE-RAN on prediction with no healing lane at all: honest
   * per-tick residuals in the tire/suspension sim integrated into metres of
   * silent divergence, the other players watching the hub's truck while the
   * driver steered a phantom.
   *
   * The correction is RIGID: the delta is measured on the ROOT part (the
   * hull) and the whole assembly is carried by that one transform, keeping
   * every joint and wheel exactly where the prediction put them relative to
   * the hull — per-part corrections would re-seat joints against each other,
   * which is the resonance the v6 revert exists to never repeat.
   */
  reconcileHeld(world: SimWorld, id: number, e: EntityStateMsg, tick: number): void {
    const predicted = this.heldHistory.get(id)?.get(tick)
    // Same shorter-list contract as the pawn's reconcile above: the state
    // lane drops settled trailing parts (a truck coming to rest trims its
    // tail), and equality here silently switched reconciliation off for
    // exactly those packets. The root is all the delta needs; parts the
    // packet did not carry get no velocity snap (they were settled).
    if (!predicted || e.parts.length === 0 || predicted.length < e.parts.length) return
    const p0 = predicted[0]
    const s0 = e.parts[0]
    const dPos = Math.hypot(s0.pos[0] - p0.pos[0], s0.pos[1] - p0.pos[1], s0.pos[2] - p0.pos[2])
    const dRot = qAngle(s0.rot, p0.rot)
    const dVel = Math.hypot(
      s0.linvel[0] - p0.linvel[0], s0.linvel[1] - p0.linvel[1], s0.linvel[2] - p0.linvel[2],
    )
    if (dPos < HELD_POS_EPS && dRot < HELD_ROT_EPS && dVel < HELD_VEL_EPS) return

    this.corrections++
    const dr = qMulConj(s0.rot, p0.rot)
    const snapVel = dVel >= HELD_VEL_EPS
    const deltas: Array<{ dp: V3; dr: Q4 }> = []
    const vels: Array<{ linvel: V3; angvel: V3 } | null> = []
    for (let i = 0; i < predicted.length; i++) {
      const p = predicted[i]
      // Rigid carry: rotate this part's hull-relative offset by the root
      // delta, then translate onto the server's hull position.
      const rel: V3 = [p.pos[0] - p0.pos[0], p.pos[1] - p0.pos[1], p.pos[2] - p0.pos[2]]
      const rot = qRotate(dr, rel)
      deltas.push({
        dp: [
          s0.pos[0] + rot[0] - p.pos[0],
          s0.pos[1] + rot[1] - p.pos[1],
          s0.pos[2] + rot[2] - p.pos[2],
        ],
        dr,
      })
      const s = e.parts[i]
      vels.push(snapVel && s !== undefined ? { linvel: s.linvel, angvel: s.angvel } : null)
    }
    world.applyPredictedCorrection(id, deltas, snapVel ? vels : undefined)
    // Same in-flight-history repair as the pawn's reconcile above: entries
    // recorded since `tick` predate the shift, and leaving them un-shifted
    // re-applies this correction once per in-flight snapshot — the driven
    // truck's 0.4–0.9 m sawtooth banks were this overlap riding the
    // tire-sim's honest residuals.
    const ring = this.heldHistory.get(id)
    if (ring) {
      for (const [t, parts] of ring) {
        if (t <= tick) {
          ring.delete(t)
          continue
        }
        for (let i = 0; i < parts.length && i < deltas.length; i++) {
          const h = parts[i]!
          const d = deltas[i]!
          h.pos[0] += d.dp[0]
          h.pos[1] += d.dp[1]
          h.pos[2] += d.dp[2]
          h.rot = qNorm(qMul(d.dr, h.rot))
        }
      }
    }
  }
}

/** server · predictedᶜᵒⁿʲ — the rotation that carries predicted onto server. */
const qMulConj = (server: Q4, predicted: Q4): Q4 => {
  const [ax, ay, az, aw] = server
  const [bx, by, bz, bw] = [-predicted[0], -predicted[1], -predicted[2], predicted[3]]
  const q: Q4 = [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  return [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}
