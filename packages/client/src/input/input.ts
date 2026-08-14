import { clamp, neutralInput, type InputFrame } from '@schizo/engine'
import { ActionMap, type RawInput } from './map'
import { Bindings } from './bindings'
import { GamepadReader } from './gamepad'
import { DeviceTracker } from './devices'
import { STOCK_SCHEME, type ControlScheme } from './stock'

const SENSITIVITY = 0.0023
const MAX_PITCH = Math.PI / 2 - 0.02
/** Keep the yaw accumulator in [-π, π]. Every consumer is periodic
 *  (quaternions) or wraps its deltas, but an UNBOUNDED yaw grows 2π per net
 *  full turn and any angle arithmetic downstream that misses a wrap breaks
 *  worse the longer the session runs (the aim-correction blend did exactly
 *  that). Bounded at the source, the whole failure class is gone. */
const wrapYaw = (a: number): number => a - Math.round(a / (Math.PI * 2)) * Math.PI * 2

/**
 * Samples browser input into one quantized InputFrame per tick — the only
 * channel from a human into the simulation.
 *
 * The key→verb mapping used to be eleven hardcoded `if` statements here. It is
 * now an {@link ActionMap} over a rebindable table (ADR 0018), which buys three
 * things the `if`s could not: a player can change their controls, a gamepad can
 * reach the same verbs without a second code path, and the whole scheme can be
 * asserted — that every verb is reachable, that no two collide in one context.
 *
 * **Rebinding cannot desync.** A binding decides only which physical input sets
 * which `Buttons` bit, and the bits are all the sim ever sees, so it is outside
 * the determinism domain entirely.
 */
export class InputController {
  yaw = 0
  pitch = 0
  /** Look sensitivity multiplier — aiming tightens it (set per frame). */
  sensScale = 1
  private keys = new Set<string>()
  /**
   * Codes that went DOWN since the last `pump()`, whether or not they are
   * still held.
   *
   * Without this a press shorter than one frame is missed entirely: `update()`
   * samples "is it down NOW", so a key that went down and up between two polls
   * was never down at any poll. That is not a synthetic-input curiosity — a
   * brisk tap is ~30 ms, which is a whole frame at 30 fps and most of one on a
   * loaded frame at 60. The failure is the worst kind, too: the menu key just
   * does nothing, occasionally.
   */
  private keyPulse = new Set<string>()
  private mouseButtons = 0
  private mousePulse = 0
  private wheelAccum = 0
  /** The wheel's -1/0/1 for THIS frame, latched at `sample` — a binding needs
   *  to ask about it more than once without consuming it. */
  private wheelStep = 0
  locked = false
  /** Return true to consume the wheel event (e.g. palette cycling). */
  onWheel: ((dir: number) => boolean) | null = null
  /**
   * Return true to consume a click, so it does NOT grab pointer lock.
   *
   * The UI is drawn in the scene rather than in the document (ADR 0017), so
   * every click on a settings toggle lands on the same canvas that requests
   * pointer lock on click — and without this hook, opening the menu and
   * pressing a button would recapture the pointer and shut the menu behind
   * itself. The DOM sidebar dodged this by living outside the canvas; an
   * in-scene panel cannot.
   *
   * Mirrors {@link onWheel} deliberately: same shape, same file, same contract.
   */
  onPointer: ((clientX: number, clientY: number) => boolean) | null = null

  /**
   * While true, `sample()` returns a NEUTRAL frame (with the look preserved).
   * Set it while a modal screen owns input.
   *
   * It must return neutral rather than simply stop sending. The hub applies
   * each client's freshest frame every substep and a lost frame just holds the
   * previous one — so going quiet while W is held means walking forever.
   */
  suspended = false

  readonly actions: ActionMap
  readonly pad = new GamepadReader()
  readonly device = new DeviceTracker()

  constructor(el: HTMLElement, scheme: ControlScheme = STOCK_SCHEME) {
    const raw: RawInput = {
      key: (c) => this.keys.has(c) || this.keyPulse.has(c),
      mouse: (b) => ((this.mouseButtons | this.mousePulse) & (1 << b)) !== 0,
      wheel: () => this.wheelStep,
      pad: this.pad,
    }
    this.actions = new ActionMap(scheme.actions, new Bindings(scheme.defaults), raw)

    el.addEventListener('click', (e) => {
      // The UI gets first refusal — a click it claims must not also recapture
      // the pointer and close the screen the player just opened.
      if (this.onPointer && this.onPointer(e.clientX, e.clientY)) return
      // (Chromium returns a promise that rejects inside the ~1.3s post-Esc
      // re-capture cooldown — swallow it, or every such click logs an error.)
      if (!this.locked) (el.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {})
    })
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === el
      if (!this.locked) {
        this.keys.clear()
        this.mouseButtons = 0
      }
    })
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return
      this.device.noteKbm()
      this.yaw = wrapYaw(this.yaw - e.movementX * SENSITIVITY * this.sensScale)
      this.pitch = clamp(this.pitch - e.movementY * SENSITIVITY * this.sensScale, -MAX_PITCH, MAX_PITCH)
    })
    document.addEventListener('keydown', (e) => {
      // Tracked whether or not the pointer is locked, which is the change the
      // in-scene menu needs: a modal screen is operated with the pointer FREE,
      // so gating key state on the lock would make the whole UI keyboard-dead.
      // Nothing leaks into the sim from it — `sample()` returns neutral while
      // unlocked, exactly as clearing the set used to achieve.
      this.keys.add(e.code)
      this.keyPulse.add(e.code)
      this.device.noteKbm()
      // Space scrolls and Tab moves browser focus out of the canvas; both would
      // be felt as the game losing input.
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault()
    })
    document.addEventListener('keyup', (e) => this.keys.delete(e.code))
    el.addEventListener('mousedown', (e) => {
      this.device.noteKbm()
      this.mousePulse |= 1 << e.button
      if (this.locked) this.mouseButtons |= 1 << e.button
    })
    el.addEventListener('mouseup', (e) => {
      this.mouseButtons &= ~(1 << e.button)
    })
    // WINDOW-level capture, not the canvas: under pointer lock all events are
    // supposed to retarget to the locked element, but Chromium on Wayland has
    // been seen wedging that delivery after fast spins — the wheel goes dead
    // while look keeps working. Capturing at the window is immune to where the
    // browser thinks the event targets; the locked gate keeps normal page
    // scrolling (sidebar, unlocked state) untouched.
    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.locked) return
        // Tools may claim the wheel (palette cycling); otherwise it's reach.
        if (this.onWheel && this.onWheel(e.deltaY > 0 ? 1 : -1)) return
        this.wheelAccum += e.deltaY
      },
      { capture: true, passive: true },
    )
    el.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  /** Apply a look delta (e.g. weapon recoil) while keeping pitch clamped —
   *  the only sanctioned nudge besides mousemove, so the limit stays owned
   *  here rather than re-derived at each call site. */
  addLook(dYaw: number, dPitch: number): void {
    this.yaw = wrapYaw(this.yaw + dYaw)
    this.pitch = clamp(this.pitch + dPitch, -MAX_PITCH, MAX_PITCH)
  }

  /**
   * Poll the pad and latch this frame's action edges.
   *
   * Separate from `sample()` because the UI reads actions on frames when no
   * input frame is produced at all — a menu is navigated while `sample()` is
   * returning neutral, and it still needs its edges.
   */
  pump(dt: number): void {
    this.pad.poll()
    if (this.pad.touched) {
      this.device.notePad()
      // Right stick drives look on the same accumulator the mouse writes, so
      // everything downstream — the camera, the aim ray, recoil — is blind to
      // which device the player is holding.
      const { dYaw, dPitch } = this.pad.look(dt)
      if (dYaw !== 0 || dPitch !== 0) this.addLook(dYaw, dPitch)
    }
    this.wheelStep = this.wheelAccum < 0 ? 1 : this.wheelAccum > 0 ? -1 : 0
    this.actions.update()
    // Cleared AFTER the latch, so a sub-frame press is seen by exactly one
    // update — one edge, never two.
    this.keyPulse.clear()
    this.mousePulse = 0
  }

  /** Build this tick's frame. Consumes wheel accumulation. */
  sample(): InputFrame {
    const f = neutralInput()
    // The look is carried even on a neutral frame: zeroing it would snap the
    // pawn to face north the moment a menu opened.
    f.yaw = this.yaw
    f.pitch = this.pitch
    if (this.suspended || !this.locked) {
      this.wheelAccum = 0
      return f
    }

    const a = this.actions
    const ax = (pos: string, neg: string): number => (a.held(pos) ? 1 : 0) - (a.held(neg) ? 1 : 0)
    // `move[1]` comes from jump/crouch rather than a second pair of actions:
    // the fly-ascend has always been the jump key and the descend the crouch
    // key, and duplicating them as bindable axes would show up in the controls
    // screen as a permanent self-conflict.
    const [sx, sy] = this.pad.stick(0)
    f.move = [
      clamp(ax('moveRight', 'moveLeft') + sx, -1, 1),
      ax('jump', 'crouch'),
      clamp(ax('moveBack', 'moveForward') + sy, -1, 1),
    ]
    f.buttons = a.bits()
    f.reach = this.wheelStep
    this.wheelAccum = 0
    return f
  }
}
