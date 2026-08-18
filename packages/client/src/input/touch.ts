/**
 * Two thumbs: the left one walks, the right one looks.
 *
 * Ported from the Axe Engine shell (axe.schizod.io), which is the feel this is
 * meant to match. There is no on-screen furniture — no pad graphic, no buttons
 * — because the half of the screen a thumb lands on IS the control. What a
 * player can do with it is therefore exactly what the two sticks can do:
 * move and look. Every other verb still needs a key, a pad or a button that
 * does not exist yet.
 *
 * ── Why this is not a new binding device ──────────────────────────────────
 *
 * The obvious shape is a `'touch'` entry in `BindDevice` beside `key`/`mouse`/
 * `pad`/`stick`. It is wrong twice: it would put a thumb in the rebinding
 * screen, where there is nothing to rebind it to, and it would give movement a
 * SECOND path into `InputFrame.move` — the exact thing ADR 0021 removed when it
 * replaced the hand-added left stick with the action table.
 *
 * So the left thumb IS the left stick. {@link TouchSticks.move} is fed to
 * `GamepadReader.stick(0)` through its `virtual` hook, and every `stick`
 * binding in the scheme reaches it with nothing declared: `moveForward` /
 * `moveBack` / `moveLeft` / `moveRight` on foot, and `steerLeft` / `steerRight`
 * in a vehicle, all of which are already bound to LX/LY. A mode that redefines
 * movement gets touch support by existing.
 *
 * The right thumb is the same story for look: it writes the ONE look
 * accumulator in `InputController`, the same one the mouse and the right stick
 * write, so the camera, the aim ray and recoil never learn a thumb was
 * involved.
 *
 * ── The relative origin, which is the whole feel ──────────────────────────
 *
 * Where the finger lands is centre. Deflection is measured from THERE, not
 * from the middle of a pad, so a tap is zero and the player must actually
 * drag. The reference calls this out as the fix for mounts bolting off on the
 * slightest touch, and it is the difference between a stick that feels like a
 * stick and one that snaps to full throttle wherever you happen to press.
 */

/**
 * Where the screen divides, as a fraction of its width.
 *
 * 0.45 rather than 0.5, copied from the reference: the look half is the one
 * that wants the room. A right-handed player's thumb sweeps a wide arc to turn
 * the camera and a narrow one to walk, so the walking half can afford to be
 * the smaller of the two — and a look drag that starts near the middle and
 * travels left must not be mistaken for a walk.
 */
const SPLIT = 0.45

/**
 * Finger travel, in CSS pixels, for full stick deflection.
 *
 * 55, which is what the reference's pad actually gives you: a 128 px base with
 * a 52 px thumb, capped at `width/2 - halfThumb*0.35` ≈ 55. Copied rather than
 * chosen, because it is a distance tuned against real thumbs — small enough to
 * reach the corner without lifting, large enough that walking slowly is a
 * thing you can do on purpose.
 */
const RADIUS_PX = 55

/**
 * Radians of look per CSS pixel of drag.
 *
 * 0.005, the reference's `CAM_SENSITIVITY`. Deliberately more than twice the
 * mouse's 0.0023: a mouse can be picked up and re-placed, and a thumb cannot,
 * so a drag has to buy more angle per pixel or turning round takes three
 * swipes.
 */
const LOOK_SENSITIVITY = 0.005

/**
 * A tap is a shot: how long it may last, and how far it may slide.
 *
 * Unlike everything above, these are CHOSEN rather than copied — the reference
 * has a dedicated attack button, so it has no tap gesture to take numbers from.
 *
 * **400 ms, up from a first cut at 250.** 250 is the textbook figure and it was
 * too tight in a hand: a deliberate press under pressure runs longer than a UI
 * "tap", and every one that overran read as a look drag and fired nothing —
 * i.e. exactly the "I still cannot fire" it was supposed to fix. 400 is still
 * far short of a rest: a thumb parked on the glass to think is seconds, not
 * half of one.
 *
 * **16 px of slop**, up from 12, for the same reason — a thumb pressed hard
 * rolls a few pixels, and the travel test must forgive that without forgiving
 * an actual drag, which leaves the radius inside the first frames of one.
 */
const TAP_MS = 400
const TAP_SLOP_PX = 16

/**
 * How long after a touch the browser's COMPATIBILITY mouse events may still
 * arrive.
 *
 * A tap synthesizes `mousedown`/`mouseup`/`click` a moment after `touchend`,
 * and `fire` is bound to mouse 0 — so without this window a single tap would
 * fire twice: once from the tap below, once from the phantom mouse. 700 ms is
 * comfortably past the ~300 ms browsers actually take. Scoped to a window
 * rather than "any touch ever" on purpose, so a hybrid laptop with both a
 * touchscreen and a mouse keeps its mouse.
 */
const MOUSE_COMPAT_MS = 700

/**
 * Is this a HANDHELD — a phone or a tablet — rather than a machine that merely
 * accepts touch?
 *
 * **The one definition.** Three things now ask it (the fullscreen/landscape
 * shell, the UI's scale floor, the camera's opening framing), and three copies
 * of a device test is three chances to disagree about what a phone is.
 *
 * `(pointer: coarse)` is the load-bearing half: it says the PRIMARY input is
 * imprecise, which is a phone or a tablet and not a laptop that happens to have
 * a touchscreen. Touch capability alone is true of that laptop too, and every
 * behaviour hanging off this question would be wrong there.
 */
export const isHandheld = (): boolean =>
  typeof window !== 'undefined' &&
  matchMedia('(pointer: coarse)').matches &&
  ('ontouchstart' in window || navigator.maxTouchPoints > 0)

/** One tracked finger: which touch it is, and what it has done since. */
interface Finger {
  id: number
  /** Where it landed — the stick's centre for this press (see the header).
   *  For the LOOK finger this advances with each move; for the move finger it
   *  is an anchor and never changes. */
  ox: number
  oy: number
  /** Where and when it first touched down — fixed, and only for the tap test.
   *  Separate from the pair above precisely because that pair moves. */
  sx: number
  sy: number
  t0: number
}

/**
 * The two-thumb device. Owns nothing but its own listeners; the readings are
 * pulled by {@link InputController} once a frame.
 */
export class TouchSticks {
  private moveFinger: Finger | null = null
  private lookFinger: Finger | null = null
  private x = 0
  private y = 0
  private dYaw = 0
  private dPitch = 0
  private everTouched = false
  private tapPending = false
  private lastEndAt = Number.NEGATIVE_INFINITY

  /**
   * The left thumb as a stick, each axis −1..1, in the SAME sense as a
   * gamepad's: −Y is forward (screen-up), +X is right. That correspondence is
   * why no sign is flipped anywhere downstream — a drag up the screen is a
   * push up on the stick, and `moveForward`'s existing `sign: -1` on LY reads
   * it correctly with nothing added.
   */
  get move(): [number, number] {
    return [this.x, this.y]
  }

  /** Has a finger touched the screen at all this session? The engagement
   *  question — a thumb's equivalent of clicking to take pointer lock. */
  get touched(): boolean {
    return this.everTouched
  }

  /** True while a thumb is actually down on the look half. */
  get looking(): boolean {
    return this.lookFinger !== null
  }

  /**
   * This frame's look delta in radians, and CONSUMING it — a drag is an
   * accumulator, not a state, exactly like the wheel. Reading it twice in one
   * frame must not turn one swipe into two.
   */
  consumeLook(): [number, number] {
    const out: [number, number] = [this.dYaw, this.dPitch]
    this.dYaw = 0
    this.dPitch = 0
    return out
  }

  /**
   * A tap on the LOOK half happened — one shot, consumed by reading it.
   *
   * The look half only, and not "anywhere on the screen". A walking thumb is
   * lifted and re-planted constantly to re-centre the stick, and every one of
   * those is a short, still touch — indistinguishable from a tap. Firing off
   * them would empty a magazine into the floor while crossing a room.
   */
  takeTap(): boolean {
    const t = this.tapPending
    this.tapPending = false
    return t
  }

  /**
   * True while the browser may still be synthesizing mouse events for a touch
   * that just ended. The mouse path has to stand down for that window or a tap
   * fires twice — see {@link MOUSE_COMPAT_MS}.
   */
  get synthesizingMouse(): boolean {
    return this.now() - this.lastEndAt < MOUSE_COMPAT_MS
  }

  constructor(
    private readonly width: () => number = () => window.innerWidth,
    /** Injected so the tap window is testable without waiting 250 real ms. */
    private readonly now: () => number = () => performance.now(),
  ) {}

  /**
   * Listen. On `window` rather than the canvas, and passive: a drag that runs
   * off the edge of the canvas must keep steering (a thumb near the corner
   * does this constantly), and the page cannot scroll or zoom anyway —
   * `touch-action: none` in index.html says so declaratively, which is both
   * cheaper than `preventDefault` on every move and immune to a listener that
   * arrives too late to cancel.
   */
  attach(target: Pick<Window, 'addEventListener'> = window): void {
    target.addEventListener('touchstart', (e) => this.onStart(e as TouchEvent), { passive: true })
    target.addEventListener('touchmove', (e) => this.onMove(e as TouchEvent), { passive: true })
    target.addEventListener('touchend', (e) => this.onEnd(e as TouchEvent), { passive: true })
    target.addEventListener('touchcancel', (e) => this.onEnd(e as TouchEvent), { passive: true })
  }

  private onStart(e: TouchEvent): void {
    for (const t of Array.from(e.changedTouches)) {
      this.everTouched = true
      const left = t.clientX < this.width() * SPLIT
      // First come, first served, and one finger per half: a second thumb on
      // the walking side is a stray palm, not a second wish, and letting it
      // re-anchor the stick would teleport the player's heading.
      const f: Finger = {
        id: t.identifier,
        ox: t.clientX,
        oy: t.clientY,
        sx: t.clientX,
        sy: t.clientY,
        t0: this.now(),
      }
      if (left && !this.moveFinger) this.moveFinger = f
      else if (!left && !this.lookFinger) this.lookFinger = f
    }
  }

  private onMove(e: TouchEvent): void {
    for (const t of Array.from(e.changedTouches)) {
      if (this.moveFinger && t.identifier === this.moveFinger.id) {
        let dx = t.clientX - this.moveFinger.ox
        let dy = t.clientY - this.moveFinger.oy
        const dist = Math.hypot(dx, dy)
        // Clamp to the circle, not per-axis: a square clamp would let a
        // diagonal push reach √2 and make the corners faster than the compass
        // points — the same round-hole-square-peg trap `GamepadReader.stick`
        // documents for a raw per-axis read.
        if (dist > RADIUS_PX) {
          dx *= RADIUS_PX / dist
          dy *= RADIUS_PX / dist
        }
        this.x = dx / RADIUS_PX
        this.y = dy / RADIUS_PX
      } else if (this.lookFinger && t.identifier === this.lookFinger.id) {
        // Look is the delta since the LAST move, so the origin advances with
        // the finger. (Movement's does not — that one is an anchor.)
        this.dYaw += (t.clientX - this.lookFinger.ox) * LOOK_SENSITIVITY
        this.dPitch += (t.clientY - this.lookFinger.oy) * LOOK_SENSITIVITY
        this.lookFinger.ox = t.clientX
        this.lookFinger.oy = t.clientY
      }
    }
  }

  private onEnd(e: TouchEvent): void {
    for (const t of Array.from(e.changedTouches)) {
      this.lastEndAt = this.now()
      if (this.moveFinger && t.identifier === this.moveFinger.id) {
        this.moveFinger = null
        // Centre the stick on release. A lifted thumb is a stopped player, and
        // leaving the last deflection latched walks them off a roof.
        this.x = 0
        this.y = 0
      } else if (this.lookFinger && t.identifier === this.lookFinger.id) {
        // Short and still? That was a tap, and a tap is a shot. Measured from
        // where it LANDED (`sx`/`sy`), not from the origin the look drag has
        // been advancing — against that one every touch has travelled zero.
        const held = this.now() - this.lookFinger.t0
        const travel = Math.hypot(t.clientX - this.lookFinger.sx, t.clientY - this.lookFinger.sy)
        if (held <= TAP_MS && travel <= TAP_SLOP_PX) this.tapPending = true
        this.lookFinger = null
      }
    }
  }
}
