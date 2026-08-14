/**
 * Which device the player is actually using (ADR 0018).
 *
 * This exists for one reason: prompts. A player holding a controller should
 * never be told to press `E`, and a player on a keyboard should never be shown
 * a face-button glyph. Without a single answer to "which device is live", the
 * two get decided independently at each prompt site and drift apart — which is
 * how a game ends up telling you to press `E` and `Ⓧ` on the same screen.
 *
 * It switches on real input rather than on connection, because a pad plugged
 * in and sitting on the desk is not the device in use — and that is the common
 * case, not the exotic one.
 */

import type { DeviceKind } from './actions'

export class DeviceTracker {
  private current: DeviceKind = 'kbm'
  /** Fires only on a real change, so a consumer can repaint prompts instead of
   *  checking every frame. */
  onChange: ((kind: DeviceKind) => void) | null = null

  get kind(): DeviceKind {
    return this.current
  }

  /** A pad reported input this frame. */
  notePad(): void {
    this.switchTo('pad')
  }

  /** A key, click or mouse move happened. */
  noteKbm(): void {
    this.switchTo('kbm')
  }

  private switchTo(kind: DeviceKind): void {
    if (kind === this.current) return
    this.current = kind
    this.onChange?.(kind)
  }
}
