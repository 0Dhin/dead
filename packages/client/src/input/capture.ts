/**
 * Reading the next input a player gives you, so it can be bound (ADR 0018).
 *
 * The keyboard and mouse halves of this are two `window` listeners and live in
 * the screen that needs them. The pad half cannot be: a gamepad fires no
 * events, so capturing from one means polling, and polling means somebody has
 * to own the state between frames. That state is the whole difficulty, and it
 * is not obvious from the outside — hence a class rather than a function.
 */

import type { Binding } from './bindings'
import type { GamepadReader } from './gamepad'
import { PAD_BUTTON_COUNT } from './pad-layout'

/**
 * How long a capture waits before giving up, in seconds.
 *
 * A timeout is not a nicety here, it is the pad's ONLY way out. Escape cancels
 * a capture, and a controller has no Escape; reserving a pad button for cancel
 * would mean one button that can never be bound, on the device that has the
 * fewest. Waiting is the honest trade, and the screen shows the countdown so it
 * reads as a deadline rather than as a hang.
 */
export const CAPTURE_TIMEOUT = 5

/**
 * Captures the next gamepad button press.
 *
 * **Buttons only, deliberately.** A stick axis could be captured too and it
 * would be a trap: a stick rests near centre but not AT it, so a capture
 * waiting on one would fire on drift — and the verb it bound would then fire
 * every time the player walked. Triggers are buttons under the standard
 * mapping (6 and 7), so nothing a player would actually want to bind is out of
 * reach.
 *
 * The consequence lives in `Bindings.rebind()`: because nothing here can
 * PRODUCE a stick binding, nothing captured here may clear one either, or
 * rebinding movement to a button would delete the stick and leave no way back.
 */
export class PadCapture {
  /**
   * Set once the pad has been seen at rest.
   *
   * Without it a capture is instantly self-fulfilling: `A` confirms the rebind
   * row, so `A` is still held on the frame capture begins, and the screen binds
   * the button you used to open it — every single time, which reads as "the
   * rebind screen is broken" rather than as an edge-detection bug.
   */
  private armed = false
  private elapsed = 0

  reset(): void {
    this.armed = false
    this.elapsed = 0
  }

  /** Seconds until this capture gives up. */
  remaining(): number {
    return Math.max(0, CAPTURE_TIMEOUT - this.elapsed)
  }

  get expired(): boolean {
    return this.elapsed >= CAPTURE_TIMEOUT
  }

  /**
   * Advance one frame. Returns a binding the moment one is captured.
   *
   * The caller is expected to have polled the pad already this frame — the
   * input layer does that once, before anything reads an action, and a second
   * poll here would be a second snapshot of a moving thing.
   */
  poll(pad: GamepadReader, dt: number): Binding | null {
    this.elapsed += dt
    const down = this.firstDown(pad)
    if (!this.armed) {
      // Stay disarmed until nothing is held. A player who arrives here holding
      // A simply has to let go, which is what they were going to do anyway.
      if (down === null) this.armed = true
      return null
    }
    return down === null ? null : { device: 'pad', code: down }
  }

  private firstDown(pad: GamepadReader): number | null {
    for (let i = 0; i < PAD_BUTTON_COUNT; i++) if (pad.button(i)) return i
    return null
  }
}
