import type { Op, OpEnvelope } from '../sim/ops'
import type { SimWorld } from '../sim/world'

/**
 * Free-running op-scheduled stepper (M4). Structural ops execute at their
 * server-stamped tick on every replica — the determinism spine. The sim never
 * waits for anyone: player-driven divergence is healed by the authority state
 * streams, not by lockstep gating (that was M3's stepping stone).
 */

export interface ScheduledOp {
  seq: number
  execTick: number
  op: Op
}

export class NetDriver {
  /** Real-time tick edge — sims never run past it. Advanced by the caller. */
  clockTick = 0
  /** Called after every stepped tick — state sends & hash checkpoints. */
  onPostStep: ((tick: number) => void) | null = null
  /** Called with the tick ABOUT to be stepped, before the world steps it —
   *  the hub's input-buffer seam: per-tick inputs apply exactly at their
   *  stamped tick instead of latest-wins smearing one frame across a whole
   *  catch-up burst. */
  onPreStep: ((tick: number) => void) | null = null
  /**
   * A late op is a CORRECTNESS event, not a hiccup: it still applies (next
   * tick — determinism needs every op exactly once), but replicas whose
   * world.tick differed when it arrived have now applied it at DIFFERENT
   * ticks — silent divergence of anything neutral it touches. The session
   * layer decides the policy (a client resyncs; the hub screams — its own
   * sequencer margin makes hub-side lateness impossible by construction).
   */
  onLateOp: ((op: ScheduledOp, lateBy: number) => void) | null = null

  private ops = new Map<number, ScheduledOp[]>()

  constructor(public readonly world: SimWorld) {}

  scheduleOp(op: ScheduledOp): void {
    if (op.execTick <= this.world.tick) {
      // Normal under v4: the server stamps its OWN next tick, so a client
      // at the clock edge applies most ops one round-trip "late" — at its
      // next tick, in arrival order. The transient timing skew vs the
      // server is healed by the snapshot stream.
      const lateBy = this.world.tick - op.execTick + 1
      this.onLateOp?.(op, lateBy)
      op = { ...op, execTick: this.world.tick + 1 }
    }
    const list = this.ops.get(op.execTick)
    if (list) list.push(op)
    else this.ops.set(op.execTick, [op])
  }

  /** Step up to maxTicks toward the clock edge. Returns ticks stepped. */
  tryStep(maxTicks: number): number {
    let steps = 0
    while (steps < maxTicks && this.world.tick < this.clockTick) {
      const t = this.world.tick
      const ops = this.ops.get(t + 1)
      this.ops.delete(t + 1)
      this.onPreStep?.(t + 1)
      this.world.step(ops as OpEnvelope[] | undefined)
      steps++
      this.onPostStep?.(this.world.tick)
    }
    return steps
  }

  /**
   * Resync: the world just re-imported an authoritative snapshot, so every
   * previously scheduled op is either already IN that snapshot or superseded
   * by the fresh pending list the server sent with it. Replaying stale ops on
   * top would double-apply them (spawn collisions, ghost possessions) — drop
   * everything and schedule only the server's list.
   */
  reset(ops: ScheduledOp[]): void {
    this.ops.clear()
    // Suppress the late-op policy while installing the server's fresh list:
    // the snapshot IS the authority these ops are relative to, so "late"
    // here can't mean divergence — and a client policy of resync-on-late
    // must not re-trigger itself from inside the resync it just ran.
    const hook = this.onLateOp
    this.onLateOp = null
    try {
      for (const op of ops) this.scheduleOp(op)
    } finally {
      this.onLateOp = hook
    }
  }

  /** Unexecuted ops — part of the late-join hand-off. */
  exportPendingOps(): ScheduledOp[] {
    const out: ScheduledOp[] = []
    for (const list of this.ops.values()) out.push(...list)
    return out.sort((a, b) => a.seq - b.seq)
  }
}
