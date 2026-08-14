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

/**
 * Radians the panel root may lag behind the look, per axis.
 *
 * **Measured, not guessed, and the first values were four times too big.** The
 * root rotates about the camera at the panels' distance, so the screen-space
 * throw is `DIST · tan(angle)` against a visible height of `2 · DIST ·
 * tan(FOV/2)` — the angle in radians is very nearly the fraction of the frame
 * it moves, divided by 0.93. At the original 0.035 rad that is ~3.7 % of the
 * frame height, which on a readout already sitting at the margin is enough to
 * push it off the edge while you turn. It read exactly as reported: the HUD
 * swimming and going off screen.
 *
 * ~0.6° instead. The parallax is still there when you look for it, and that is
 * the whole point of the effect — it is meant to be subliminal.
 */
export const MAX_YAW = 0.011
export const MAX_PITCH = 0.008

/**
 * How far the drift can carry a panel, as a fraction of the frame's HEIGHT.
 *
 * Exported so a layout can assert its margins are bigger than this rather than
 * discovering it by watching a readout slide off the edge. The maths is the
 * surface's own: a rotation of `a` about the camera moves a panel at `DIST` by
 * `DIST · tan(a)`, against a visible height of `2 · DIST · tan(FOV/2)` — the
 * distance cancels, which is why this needs no arguments.
 */
const HALF_FOV_TAN = Math.tan((50 * Math.PI) / 360)
export const driftThrowFraction = (): { x: number; y: number } => ({
  x: Math.tan(MAX_YAW) / (2 * HALF_FOV_TAN),
  y: Math.tan(MAX_PITCH) / (2 * HALF_FOV_TAN),
})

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
