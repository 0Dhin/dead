import { Buttons, clamp, neutralInput, type InputFrame } from '@schizo/engine'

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
 */
export class InputController {
  yaw = 0
  pitch = 0
  /** Look sensitivity multiplier — aiming tightens it (set per frame). */
  sensScale = 1
  private keys = new Set<string>()
  private mouseButtons = 0
  private wheelAccum = 0
  locked = false
  /** Return true to consume the wheel event (e.g. palette cycling). */
  onWheel: ((dir: number) => boolean) | null = null

  constructor(el: HTMLElement) {
    el.addEventListener('click', () => {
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
      this.yaw = wrapYaw(this.yaw - e.movementX * SENSITIVITY * this.sensScale)
      this.pitch = clamp(this.pitch - e.movementY * SENSITIVITY * this.sensScale, -MAX_PITCH, MAX_PITCH)
    })
    document.addEventListener('keydown', (e) => {
      if (!this.locked) return
      this.keys.add(e.code)
      if (e.code === 'Space') e.preventDefault()
    })
    document.addEventListener('keyup', (e) => this.keys.delete(e.code))
    el.addEventListener('mousedown', (e) => {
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

  /** Build this tick's frame. Consumes wheel accumulation. */
  sample(): InputFrame {
    const f = neutralInput()
    const k = (c: string) => (this.keys.has(c) ? 1 : 0)
    f.move = [
      k('KeyD') - k('KeyA'),
      k('Space') - (k('ControlLeft') || k('KeyC')),
      k('KeyS') - k('KeyW'),
    ]
    f.yaw = this.yaw
    f.pitch = this.pitch
    let b = 0
    if (this.mouseButtons & 1) b |= Buttons.GRAB
    // F is the LIGHTS key everywhere (gun flashlight, headlights); the toss
    // moved to G when the flashlight claimed F — throwing your only weapon
    // is too costly an action to share a key with a toggle you'll spam.
    if (this.keys.has('KeyF')) b |= Buttons.LIGHT
    if (this.keys.has('KeyG')) b |= Buttons.THROW
    if (this.mouseButtons & 4) b |= Buttons.AIM // right button (1 << 2)
    if (this.keys.has('ShiftLeft')) b |= Buttons.BOOST
    if (this.keys.has('KeyE')) b |= Buttons.INTERACT
    if (this.keys.has('Space')) b |= Buttons.JUMP
    if (this.keys.has('KeyX')) b |= Buttons.FLY_TOGGLE
    // Same keys as fly-descend; the pawn script picks by context (grounded).
    if (this.keys.has('ControlLeft') || this.keys.has('KeyC')) b |= Buttons.CROUCH
    if (this.keys.has('KeyV')) b |= Buttons.EMOTE // one-shot emote (wave)
    if (this.keys.has('KeyQ')) b |= Buttons.HOLSTER // holster / re-draw toggle
    f.buttons = b
    f.reach = this.wheelAccum < 0 ? 1 : this.wheelAccum > 0 ? -1 : 0
    this.wheelAccum = 0
    return f
  }
}
