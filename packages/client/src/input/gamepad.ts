/**
 * Gamepad reading: polling, deadzone, response curve (ADR 0018).
 *
 * A pad is polled, not evented — `navigator.getGamepads()` hands back a fresh
 * snapshot and nothing fires. That fits the input layer exactly, because
 * `sample()` already runs once per tick and wants a snapshot.
 */

import type { Actuator } from './rumble'

/** Sticks are noisy at rest, and the noise is not small — an untouched
 *  controller commonly reports 0.02–0.08. Below this, nothing. */
const DEFAULT_DEADZONE = 0.12
/** Response curve exponent. >1 puts more travel into small movements, which is
 *  what makes fine aim possible on a stick with 32 mm of throw. 1.6 is the
 *  common shipped value; 1 is linear and feels twitchy near centre. */
const DEFAULT_CURVE = 1.6
/** Radians per second at full stick deflection, BEFORE the player's own
 *  sensitivity — which the input controller applies, along with invert, since
 *  it owns the same two preferences for the mouse. */
const DEFAULT_LOOK_RATE = 2.6

/** A trigger is an axis wearing a button's clothes: it reports `value` in
 *  0..1, and treating it as a boolean needs a threshold rather than `pressed`,
 *  which some drivers only set at the very end of the travel. */
const TRIGGER_ON = 0.4
/**
 * Analog floor for {@link GamepadReader.analog}, and the reason it is not
 * zero: a worn trigger rests above it.
 *
 * The failure is the stick's own drift bug wearing a different hat — a trigger
 * resting at 0.03 is a car that creeps away on its own with nobody touching
 * it, and (because `anyInput` would see it too) a pad that reports "a human is
 * holding this" forever, stealing the prompts from a keyboard player. Rescaled
 * past the floor for the same reason `stick()` rescales: without it the value
 * jumps from 0 to the floor the instant it crosses, which is a lurch at the
 * start of every pull.
 */
const TRIGGER_FLOOR = 0.06

/**
 * The largest resting offset we will believe without being told.
 *
 * A radial deadzone is measured from (0,0) and therefore assumes the stick
 * RESTS at (0,0). Worn sticks do not, and the failure is total rather than
 * gradual: a stick resting past the deadzone walks the pawn forever, and no
 * deadzone value fixes it because the deadzone is centred on the wrong point.
 *
 * So the rest position is captured on connect and subtracted. The limit is
 * what keeps that from being worse than the disease — if a player is holding
 * the stick when the pad connects, or the stick is genuinely broken, adopting
 * that as centre would make the pad unusable in the opposite direction and
 * would look exactly like the bug it was meant to fix. Past this, we keep
 * (0,0) and let the player calibrate deliberately.
 */
const AUTO_CENTRE_LIMIT = 0.3

/**
 * How this pad's sticks are SHAPED — hardware compensation, not preference.
 *
 * Sensitivity and invert-Y deliberately live on `InputController` instead: they
 * are the player's preference and apply to the mouse identically, so holding
 * them here too meant one setting written to two places every frame, and two
 * places for them to disagree.
 */
export interface PadTuning {
  deadzone: number
  curve: number
}

const defaultPadTuning = (): PadTuning => ({
  deadzone: DEFAULT_DEADZONE,
  curve: DEFAULT_CURVE,
})

export class GamepadReader {
  readonly tuning: PadTuning = defaultPadTuning()
  private pad: Gamepad | null = null
  /** Any input at all this poll — drives the active-device switch. */
  touched = false
  /**
   * A stand-in for the left stick when there is no pad in the room — set by
   * {@link InputController} to the touch thumb. Null on a desktop, and read
   * only by {@link stick}, which explains the placement.
   */
  virtual: (() => readonly [number, number]) | null = null
  /**
   * Fires when a pad appears or goes away, with its `Gamepad.id` on connect.
   *
   * This exists because the absence of it is expensive in a way that is easy to
   * underrate: with no acknowledgement anywhere, a player whose pad is not
   * working cannot tell whether the game has not seen it, the browser has not
   * seen it, or the operating system has not — and the three have completely
   * different fixes. One line of feedback collapses that whole search.
   *
   * A callback rather than the `gamepadconnected` DOM event because the poll
   * already knows, and because that event does not fire until the page has had
   * a gesture — which is precisely the situation where the player is waiting
   * for a sign that anything is happening.
   */
  onChange: ((connected: boolean, id: string) => void) | null = null
  private wasConnected = false
  /** Resting position of each stick axis, subtracted before anything else. */
  private centre = [0, 0, 0, 0]

  get connected(): boolean {
    return this.pad !== null
  }

  /**
   * The haptic actuator, if this pad has one.
   *
   * Read through the reader rather than by handing the `Gamepad` out, because
   * the snapshot is replaced wholesale on every `poll()` — a caller that
   * cached the object would be holding a stale pad within a frame, and the
   * failure (rumble that works until the first reconnect) is a nuisance to
   * track down.
   */
  get actuator(): Actuator | null {
    return (this.pad as unknown as { vibrationActuator?: Actuator })?.vibrationActuator ?? null
  }

  /**
   * The browser's raw snapshot.
   *
   * Its own method so a test can supply one and drive the REAL `poll()` —
   * connect detection, auto-centring, the standard-mapping filter and the
   * touched test all included. A fake that reimplemented `poll` instead would
   * be a second implementation of exactly the logic under test, free to agree
   * with itself while production drifted away from it.
   */
  protected snapshot(): readonly (Gamepad | null)[] {
    return typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : []
  }

  /** Refresh the snapshot. Call once per sample. */
  poll(): void {
    const pads = this.snapshot()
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
    const now = found !== null
    if (now !== this.wasConnected) {
      this.wasConnected = now
      // A new pad is a new stick. Forget the last one's centre before trying to
      // learn this one's, or an offset measured on a different controller rides
      // along and there is nothing on screen that could ever explain it.
      this.centre = [0, 0, 0, 0]
      if (now) this.autoCentre()
      this.onChange?.(now, found?.id ?? '')
    }
  }

  /**
   * Adopt the current stick positions as centre, if they are plausible.
   *
   * Deliberately silent when they are not: a refusal here means the sticks were
   * held, or are broken, and in both cases (0,0) is the better guess.
   */
  private autoCentre(): void {
    const a = [this.axisRaw(0), this.axisRaw(1), this.axisRaw(2), this.axisRaw(3)]
    if (a.some((v) => Math.abs(v) > AUTO_CENTRE_LIMIT)) return
    this.centre = a
  }

  /**
   * Take the sticks' current position as centre, whatever it is.
   *
   * The player asked, so the limit does not apply — this is the escape hatch
   * for a stick too far gone for {@link autoCentre} to touch. It is the only
   * way to rescue a pad whose rest is past the limit, which is exactly the pad
   * that needs rescuing most.
   */
  calibrate(): void {
    this.centre = [this.axisRaw(0), this.axisRaw(1), this.axisRaw(2), this.axisRaw(3)]
  }

  /** Back to a raw (0,0) centre. */
  clearCalibration(): void {
    this.centre = [0, 0, 0, 0]
  }

  /** How far this pad's rest sits from true centre — what a settings row shows
   *  so "calibrated" is a visible fact rather than an act of faith. */
  get centreOffset(): number {
    return Math.max(Math.hypot(this.centre[0], this.centre[1]), Math.hypot(this.centre[2], this.centre[3]))
  }

  private anyInput(p: Gamepad): boolean {
    // Against `TRIGGER_ON`, not the analog floor, and deliberately: this asks
    // "is a human holding this", and a feathered trigger is a smaller claim
    // than a deliberate press. Engagement is a LATCH, so a player already
    // driving stays engaged on the lightest touch — this only decides who wins
    // the pad-vs-keyboard switch, and a trigger brushed at 0.1 should not.
    for (const b of p.buttons) if (b.value > TRIGGER_ON) return true
    // Against the raw deadzone, not the tuned one: this is asking "is a human
    // holding this", which should not change when they tune their aim. But it
    // MUST be centred, and that is not cosmetic — `touched` drives the
    // active-device switch and the engagement latch, so an off-centre stick
    // reports "a human is holding this" on every frame forever. The pad then
    // steals the prompts from a keyboard player and holds engagement open
    // against them, with nothing touching it.
    for (let i = 0; i < p.axes.length; i++) {
      if (Math.abs((p.axes[i] ?? 0) - (this.centre[i] ?? 0)) > DEFAULT_DEADZONE) return true
    }
    return false
  }

  button(index: number): boolean {
    const b = this.pad?.buttons[index]
    return b !== undefined && b.value > TRIGGER_ON
  }

  /**
   * How hard a button is pressed, 0..1 — the reading `button()` throws away.
   *
   * Every face button reports 1 or 0, so this only differs from the boolean on
   * the two triggers; that is exactly where it matters. A digital throttle is
   * the single loudest tell that a game was built for a keyboard, and no
   * amount of tuning below it helps: the pedal is a switch.
   *
   * Deliberately NOT named `trigger` — nothing about this is trigger-specific,
   * and a name that says "trigger" invites a second accessor the first time
   * something wants a face button's value.
   */
  analog(index: number): number {
    const v = this.pad?.buttons[index]?.value ?? 0
    if (v <= TRIGGER_FLOOR) return 0
    return Math.min(1, (v - TRIGGER_FLOOR) / (1 - TRIGGER_FLOOR))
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
    // A VIRTUAL LEFT STICK — the touch thumb (touch.ts), merged here and
    // nowhere else so that every `stick` binding in the scheme reaches it with
    // nothing declared, and movement keeps the single path into `move` that
    // ADR 0021 built. It sits ABOVE the deadzone and the curve on purpose: a
    // finger's vector is already clean and already radial, and shaping it a
    // second time would eat the small deflections that walking slowly is made
    // of. `touched` deliberately stays false, so nothing pad-specific (aim
    // assist, rumble, the device flip to `pad`) fires for a thumb.
    if (index === 0 && this.virtual) {
      const [vx, vy] = this.virtual()
      if (vx !== 0 || vy !== 0) return [vx, vy]
    }
    const a = index === 0 ? 0 : 2
    // Centred FIRST, because the deadzone is a radius about the rest position
    // and is measured from the wrong point otherwise.
    const x = this.axisRaw(a) - this.centre[a]
    const y = this.axisRaw(a + 1) - this.centre[a + 1]
    const mag = Math.hypot(x, y)
    const dz = this.tuning.deadzone
    if (mag <= dz) return [0, 0]
    // The `min(1, …)` is load-bearing once a centre offset exists: subtracting
    // it means the stick over-travels on the side away from the offset and
    // under-travels toward it. Clamping trades a little lost range on one side
    // for a full-strength push on the other, which is the right way round —
    // the alternative is a direction the player cannot reach 100% in.
    const shaped = Math.pow(Math.min(1, (mag - dz) / (1 - dz)), this.tuning.curve)
    return [(x / mag) * shaped, (y / mag) * shaped]
  }

  /** Look delta for this frame, in radians, at stock sensitivity. Y is
   *  inverted from the stick's own sign so that pushing UP looks UP, which is
   *  the un-inverted default; the player's invert preference is applied by the
   *  caller, with their sensitivity. */
  look(dt: number): { dYaw: number; dPitch: number } {
    const [x, y] = this.stick(1)
    const rate = DEFAULT_LOOK_RATE * dt
    return { dYaw: -x * rate, dPitch: -y * rate }
  }

  /**
   * How hard the LOOK stick is pushed, 0..1 — the gate aim assist's rotational
   * pull rides (aim-assist.ts).
   *
   * Deliberately read from the shaped stick rather than from `look()`'s output:
   * that one is multiplied by `dt`, so at 144 Hz it is less than half what it
   * is at 60 for the same physical push, and a gate built on it would make the
   * assist frame-rate dependent. This is the player's thumb, which is the
   * thing the gate is actually asking about.
   */
  lookStick(): number {
    const [x, y] = this.stick(1)
    return Math.min(1, Math.hypot(x, y))
  }
}
