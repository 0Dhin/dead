/**
 * Does the game have the player's input? (ADR 0018 addendum.)
 *
 * The sim frame used to be gated on pointer lock alone, and that quietly made
 * a controller unusable by itself: lock is granted by CLICKING the canvas, so
 * there is no pad path to it. A player holding only a controller could look
 * around — the look accumulator runs in `pump()`, outside the gate — while the
 * pawn never moved. Every symptom pointed at the gamepad code, which was fine.
 *
 * **Lock is one way to be engaged, not the definition of it.** The other is
 * having picked up a pad.
 *
 * ── Why this is a latch, and not a read of the active device ───────────────
 *
 * The obvious spelling is `engaged = locked || device.kind === 'pad'`. It is
 * wrong, and the way it fails is nasty: `DeviceTracker` flips to `kbm` on ANY
 * keydown, so a pad player who bumped a key would have the pawn freeze under
 * them until they touched the stick again. A latch survives that noise and
 * moves only on the events that genuinely mean "I have changed device".
 *
 * ── The three transitions, and why the last one is not optional ────────────
 *
 * Pointer lock used to do the focus job by accident: the browser releases it
 * the moment the window loses focus, and the gate hung off it. Once a pad can
 * engage WITHOUT the lock, nothing is left to notice — an unfocused but still
 * visible window keeps animating, so a player who alt-tabs with the stick
 * pushed leaves the pawn walking, and one who tabs away to type drives it with
 * their sentence (keys are deliberately tracked while unlocked, so the in-scene
 * menu is operable). Both are silent. Hence `dropFocus`.
 */
export class Engagement {
  private lock = false
  private pad = false

  /** True when input reaches the sim. */
  get engaged(): boolean {
    return this.lock || this.pad
  }

  /** Pointer-lock state on its own — still the right question for the things
   *  that are genuinely mouse concerns (raw look deltas, the wheel, a
   *  click-to-place tool). */
  get locked(): boolean {
    return this.lock
  }

  /** True when the pad is what is holding engagement open — what the dev
   *  readout needs to say `pad` rather than a misleading `UNLOCKED`. */
  get byPad(): boolean {
    return this.pad && !this.lock
  }

  setLocked(v: boolean): void {
    this.lock = v
    // Taking the lock is a deliberate act with a mouse, so it hands control
    // back to the mouse. Without this, a session that ever touched a pad stays
    // pad-engaged forever — and releasing the lock later would leave the game
    // accepting input with no cursor and no capture, the player's clicks going
    // to the page while the pawn still walks.
    if (v) this.pad = false
  }

  /** The pad reported real input. This is a controller's only available
   *  equivalent of clicking to lock: the gesture that says "I am playing with
   *  this now". */
  notePad(): void {
    this.pad = true
  }

  /** The window lost focus. */
  dropFocus(): void {
    this.pad = false
  }
}
