/**
 * Held-direction repeat, for navigating with a stick or an arrow key.
 *
 * A pad's stick is an axis, not an event: it is either pushed or it is not, on
 * every one of the sixty frames you hold it. Without repeat shaping, "press
 * down" moves the cursor sixty rows. With naive repeat it moves one row and
 * then sits there while the player wonders whether the input registered.
 *
 * The shape every console UI converges on, and for good reason: fire on the
 * edge, wait a beat, then repeat steadily. The first step is instant so a
 * single tap is exact; the delay is long enough that a tap is never mistaken
 * for a hold; the repeat is slow enough to stay countable.
 */

import type { Dir } from '../layout/focus'

/** Seconds before a held direction starts repeating. */
const DELAY = 0.42
/** Seconds between repeats once it has started. */
const RATE = 0.11
/** How far a stick must be pushed to count as a direction at all. Well above
 *  any sane deadzone — this is an intent threshold, not a noise gate, and a
 *  diagonal push must not fire both axes. */
const THRESHOLD = 0.55

export class NavRepeat {
  private held: Dir | null = null
  private timer = 0
  private repeating = false

  /**
   * Feed the current direction (or null) and get back the direction to ACT on
   * this frame, or null. Call once per frame.
   */
  update(dt: number, dir: Dir | null): Dir | null {
    if (dir !== this.held) {
      this.held = dir
      this.timer = 0
      this.repeating = false
      // The edge fires immediately — a tap must be exactly one step.
      return dir
    }
    if (dir === null) return null
    this.timer += dt
    const threshold = this.repeating ? RATE : DELAY
    if (this.timer >= threshold) {
      this.timer -= threshold
      this.repeating = true
      return dir
    }
    return null
  }

  /** Forget the held direction — after a tab switch or a panel rebuild, so the
   *  repeat does not run on through a context the player did not aim it at. */
  reset(): void {
    this.held = null
    this.timer = 0
    this.repeating = false
  }
}

/**
 * A stick or d-pad reading resolved to one direction.
 *
 * ONE, deliberately: the dominant axis wins and the other is discarded, so a
 * diagonal push moves the cursor one way rather than two. Focus navigation
 * with two simultaneous moves is unpredictable — the player cannot tell which
 * of the two landed them where they are.
 */
export function stickDir(x: number, y: number): Dir | null {
  const ax = Math.abs(x)
  const ay = Math.abs(y)
  if (ax < THRESHOLD && ay < THRESHOLD) return null
  if (ax >= ay) return x > 0 ? 'right' : 'left'
  return y > 0 ? 'down' : 'up'
}
