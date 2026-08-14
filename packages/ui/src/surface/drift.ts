/**
 * The drift — the thing that sells the angle (ADR 0017).
 *
 * The Division's interface is praised less for being angled than for how it
 * moves: it lags a little as the character turns, and *stops dead* the instant
 * they stop. That combination is what makes a screen-locked overlay read as an
 * object attached to a person rather than as a sticker on the monitor, and it
 * is nearly free — one number per axis.
 *
 * **First-order lag, not a spring.** A spring is the obvious reach and it is
 * wrong here: any spring worth the name overshoots, and an overlay that
 * bounces past its rest angle when you stop turning reads as broken rather
 * than as inertial. An exponential lag cannot overshoot by construction, so
 * "settles hard" is a property of the maths instead of a tuning problem.
 */

/** Radians the panel root may lag behind the look, per axis. About 2°. Past
 *  ~4° the panels visibly swim and the effect stops being subliminal, which is
 *  the entire value of it. */
const MAX_YAW = 0.035
const MAX_PITCH = 0.026

/** How fast the lag catches up, in 1/s. At 9 the offset is ~63% gone after
 *  110 ms and imperceptible by ~350 ms — fast enough to read as "stopped" the
 *  moment the mouse stops, slow enough to see during a turn. */
const FOLLOW = 9

const TAU = Math.PI * 2
/** Shortest signed angle from `a` to `b`. Without this a wrap through ±π
 *  produces a ~6.28 rad delta and the whole UI slams to its clamp for a few
 *  frames — visible as a lurch every time the player spins past north. */
const wrap = (d: number): number => d - Math.round(d / TAU) * TAU

export class Drift {
  /** The lagged look. Public so a caller can snap it (a teleport should not
   *  drag the UI across the screen). */
  yaw = 0
  pitch = 0
  private started = false

  constructor(private readonly reduced = false) {}

  /** Jump the lag to the look with no motion — after a spawn, a respawn, or
   *  any camera cut. */
  snap(yaw: number, pitch: number): void {
    this.yaw = yaw
    this.pitch = pitch
    this.started = true
  }

  /**
   * Advance and return the rotation to apply to the panel root, in radians.
   *
   * The sign is inverted from the lag on purpose: the panels rotate OPPOSITE
   * the turn, which is what "left behind by the movement" looks like.
   */
  update(dt: number, yaw: number, pitch: number): { yaw: number; pitch: number } {
    if (this.reduced) return { yaw: 0, pitch: 0 }
    if (!this.started) {
      this.snap(yaw, pitch)
      return { yaw: 0, pitch: 0 }
    }
    // Frame-rate independent, and it must be: the same constant applied per
    // frame gives a different feel at 60 and 144, and this is exactly the kind
    // of detail that gets tuned on one machine and shipped wrong.
    const k = 1 - Math.exp(-FOLLOW * Math.max(0, dt))
    this.yaw = wrap(this.yaw + wrap(yaw - this.yaw) * k)
    this.pitch += (pitch - this.pitch) * k
    const dy = Math.max(-MAX_YAW, Math.min(MAX_YAW, wrap(yaw - this.yaw)))
    const dp = Math.max(-MAX_PITCH, Math.min(MAX_PITCH, pitch - this.pitch))
    return { yaw: -dy, pitch: -dp }
  }
}
