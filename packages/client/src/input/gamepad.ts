/**
 * Gamepad reading: polling, deadzone, response curve (ADR 0018).
 *
 * A pad is polled, not evented — `navigator.getGamepads()` hands back a fresh
 * snapshot and nothing fires. That fits the input layer exactly, because
 * `sample()` already runs once per tick and wants a snapshot.
 */

/** Sticks are noisy at rest, and the noise is not small — an untouched
 *  controller commonly reports 0.02–0.08. Below this, nothing. */
const DEFAULT_DEADZONE = 0.12
/** Response curve exponent. >1 puts more travel into small movements, which is
 *  what makes fine aim possible on a stick with 32 mm of throw. 1.6 is the
 *  common shipped value; 1 is linear and feels twitchy near centre. */
const DEFAULT_CURVE = 1.6
/** Radians per second at full stick deflection. */
const DEFAULT_LOOK_RATE = 2.6

/** A trigger is an axis wearing a button's clothes: it reports `value` in
 *  0..1, and treating it as a boolean needs a threshold rather than `pressed`,
 *  which some drivers only set at the very end of the travel. */
const TRIGGER_ON = 0.4

export interface PadTuning {
  deadzone: number
  curve: number
  /** Multiplier on `DEFAULT_LOOK_RATE`. */
  lookSens: number
  invertY: boolean
}

export const defaultPadTuning = (): PadTuning => ({
  deadzone: DEFAULT_DEADZONE,
  curve: DEFAULT_CURVE,
  lookSens: 1,
  invertY: false,
})

export class GamepadReader {
  readonly tuning: PadTuning = defaultPadTuning()
  private pad: Gamepad | null = null
  /** Any input at all this poll — drives the active-device switch. */
  touched = false

  get connected(): boolean {
    return this.pad !== null
  }

  /** Refresh the snapshot. Call once per sample. */
  poll(): void {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []
    // First CONNECTED pad wins. Browsers leave null holes in this array and
    // also report phantom entries for some wheels and flight sticks, so
    // `mapping === 'standard'` is the filter that keeps button indices
    // meaningful — every label in `bindings.ts` assumes that layout.
    let found: Gamepad | null = null
    for (const p of pads) {
      if (p && p.connected && p.mapping === 'standard') {
        found = p
        break
      }
    }
    this.pad = found
    this.touched = found !== null && this.anyInput(found)
  }

  private anyInput(p: Gamepad): boolean {
    for (const b of p.buttons) if (b.value > TRIGGER_ON) return true
    // Against the raw deadzone, not the tuned one: this is asking "is a human
    // holding this", which should not change when they tune their aim.
    for (const a of p.axes) if (Math.abs(a) > DEFAULT_DEADZONE) return true
    return false
  }

  button(index: number): boolean {
    const b = this.pad?.buttons[index]
    return b !== undefined && b.value > TRIGGER_ON
  }

  /** Raw axis, no shaping — for a binding that names a bare axis. */
  axisRaw(index: number): number {
    return this.pad?.axes[index] ?? 0
  }

  /**
   * A stick pair, deadzoned RADIALLY and rescaled.
   *
   * Radial, not per-axis, and the difference is felt rather than measured: a
   * per-axis deadzone carves a square hole out of a round stick, so a diagonal
   * push registers while a cardinal one of the same magnitude does not, and
   * the stick feels like it has corners.
   *
   * Rescaled so the shaped output starts at 0 exactly where the deadzone ends.
   * Without that the value jumps from 0 to `deadzone` the instant the stick
   * crosses the threshold, which is a visible lurch at the start of every
   * movement — the exact thing the deadzone was added to remove.
   *
   * `index` 0 is the left stick, 1 the right.
   */
  stick(index: 0 | 1): [number, number] {
    const a = index === 0 ? 0 : 2
    const x = this.axisRaw(a)
    const y = this.axisRaw(a + 1)
    const mag = Math.hypot(x, y)
    const dz = this.tuning.deadzone
    if (mag <= dz) return [0, 0]
    const shaped = Math.pow(Math.min(1, (mag - dz) / (1 - dz)), this.tuning.curve)
    return [(x / mag) * shaped, (y / mag) * shaped]
  }

  /** Look delta for this frame, in radians. Y is inverted from the stick's own
   *  sign so that pushing UP looks UP, which is the un-inverted default. */
  look(dt: number): { dYaw: number; dPitch: number } {
    const [x, y] = this.stick(1)
    const rate = DEFAULT_LOOK_RATE * this.tuning.lookSens * dt
    return { dYaw: -x * rate, dPitch: (this.tuning.invertY ? y : -y) * rate }
  }
}
