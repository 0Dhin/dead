import { TICK_RATE } from '@schizo/engine'

/**
 * The client's continuous estimate of the hub clock. The render
 * samples the world at this estimate's fractional tick (`renderAlpha`), so
 * the estimate must be C0-CONTINUOUS: hub corrections are banked as a
 * signed `skew` and DRAINED at a bounded rate inside `advance` — a ~5%
 * time dilation nobody can see — instead of snapping `est` (which
 * time-warps the whole scene for a frame; under network jitter the old
 * snap-on-broadcast hitched rhythmically every 500 ms, felt worst while
 * aiming). Corrections beyond `snapTicks` still snap: a 200 ms warp is a
 * visible hitch whichever way it lands, and a behind→resync is coming.
 *
 * Op-margin safety (why NCP-1's never-outrun-the-hub guarantee survives
 * the slew): genuine performance.now() drift is ≤ ~100 ppm ≈ 0.003 ticks
 * per 500 ms broadcast interval, while the slew drains up to 1.5 ticks per
 * interval — 500× the accrual, so real drift is held near zero and the
 * +slack margin is never approached. Large "downward" corrections are
 * almost always a DELAYED broadcast (stale clockTick) that the next
 * on-time broadcast reverses — the slew low-passes the pair into nothing
 * where the snap used to inject it into the render twice. Monotonic by
 * construction: drain rate < TICK_RATE, so `est` never runs backwards.
 */
export class ClockEstimator {
  est: number
  private skew = 0
  /** Diagnostics (the ?smoothdebug probe): corrections > ¼ tick. */
  corrections = 0
  lastCorrection = 0
  /** A large-DOWNWARD correction awaiting confirmation (see correct()). */
  private pendingDownMs: number | null = null

  constructor(
    start: number,
    private readonly slewPerS = 3,
    private readonly snapTicks = 12,
  ) {
    this.est = start
  }

  /** Advance by wall time, draining any banked correction at the bounded rate. */
  advance(dtSeconds: number): void {
    const drain = Math.sign(this.skew) * Math.min(Math.abs(this.skew), this.slewPerS * dtSeconds)
    this.skew -= drain
    this.est += dtSeconds * TICK_RATE + drain
  }

  /**
   * A hub clock broadcast: catch up if the settled estimate is behind,
   * never let it settle past hub + `aheadSlack` (the op-margin rule).
   *
   * STALE-BURST GUARD: a large downward correction is never applied from a
   * single reading. `est` advances on wall time, which keeps counting while
   * the main thread stalls (a pipeline compile, a GC pause) — but the WS
   * messages that queued during the stall then drain OLDEST-FIRST, so the
   * first clock broadcast after a stall can be seconds stale. Snapping down
   * on it time-warps the whole scene backwards, and the fresher messages
   * behind it snap it forward again — the observed ±hundreds-of-ticks
   * oscillation storm ("everything jumps around when we move" — moving is
   * what compiles first-use pipelines). A GENUINE hub clock jump (the hub's
   * own stall guard, logged server-side) repeats in every subsequent
   * broadcast at the normal ~0.5 s cadence, so requiring a second reading
   * ≥400 ms later costs one interval of delay on a rare recovery and
   * removes the storm entirely. Large UPWARD corrections stay immediate —
   * staleness can only under-read the hub clock, never over-read it.
   */
  correct(hubClock: number, aheadSlack = 45, nowMs = performance.now()): void {
    const settled = this.est + this.skew
    let target = settled
    if (hubClock > settled) target = hubClock
    target = Math.min(target, hubClock + aheadSlack)
    const delta = target - settled

    if (delta < -this.snapTicks) {
      if (this.pendingDownMs === null || nowMs - this.pendingDownMs < 400) {
        // First sighting, or part of the same delivery burst: hold.
        this.pendingDownMs ??= nowMs
        return
      }
      // Confirmed by a second reading at broadcast cadence — accept below.
      this.pendingDownMs = null
    } else {
      // A fresh in-band reading clears any suspicion.
      this.pendingDownMs = null
    }

    const mag = Math.abs(delta)
    if (mag > 0.25) {
      this.corrections++
      this.lastCorrection = delta
    }
    this.skew = target - this.est
    if (Math.abs(this.skew) > this.snapTicks) {
      this.est += this.skew
      this.skew = 0
    }
  }

  /** Authoritative reset (welcome/resync) — the snapshot IS the new truth. */
  reset(clock: number): void {
    this.est = clock
    this.skew = 0
    this.pendingDownMs = null
  }
}
