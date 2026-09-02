/**
 * Two thumbs: the left one walks, the right one looks.
 *
 * Ported from the Axe Engine shell (axe.schizod.io), which is the feel this is
 * meant to match. There is no on-screen furniture — no pad graphic, no buttons
 * — because the half of the screen a thumb lands on IS the control. What a
 * player can do with the STICKS is therefore exactly what two sticks can do:
 * move and look — plus the looking thumb's second job, which is the trigger it
 * holds down while it is there ({@link ThumbTrigger}), and the tap that means
 * INTERACT instead when the crosshair is on something usable.
 *
 * The one thing that is not a stick is a finger that lands on a control the
 * game already draws (ADR 0017): those are offered to the interface first and
 * never reach a stick at all — see {@link TouchUi}. Verbs with no drawn control
 * and no half of the screen — jump, reload — still need a button that does not
 * exist.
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
 * Two still look-taps this close are a camera-framing cycle (HUD consumes
 * {@link TouchSticks.takeFraming}). 300 ms is a double-tap, not a rest.
 */
const DOUBLE_TAP_MS = 300

/**
 * What still counts as a TAP: how long it may last, and how far it may slide.
 *
 * Unlike everything above, these are CHOSEN rather than copied — the reference
 * has a dedicated attack button, so it has no tap gesture to take numbers from.
 *
 * **The tap is no longer the shot** — {@link ThumbTrigger} holds the trigger for
 * as long as the thumb is down, because a machine gun cannot be fired one press
 * per round. What the tap still decides is INTERACT (a hand, not a trigger) and
 * the shot from a press so brief that no frame ever observed it. Both windows
 * stay as they were: they were tuned against real thumbs, and a gesture that
 * means something different should not also measure differently.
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
export const TAP_MS = 400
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
 * **The one definition.** Three things ask it — the fullscreen/landscape shell,
 * the camera's opening framing, and the size of the menu button (a fingertip is
 * not a cursor) — and three copies of a device test is three chances to
 * disagree about what a phone is.
 *
 * The UI's SCALE floor is not one of them, and the comment here said it was for
 * a while after that attempt was reverted: lowering the shared floor for a
 * phone dragged the menu and the corner button down with the readouts it was
 * aimed at. `hudScaleAt` carries that correction and asks the DPR, not the
 * device.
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

/**
 * The interface's claim on a finger.
 *
 * **A drawn control is not reachable by the browser's compatibility mouse
 * events, and that is why this exists.** The UI is drawn in the scene (ADR
 * 0017) and routed by POSITION through `InputController.onPointer`, which
 * rides `click` — and a tap synthesizes `click` only for the PRIMARY touch,
 * only when the browser did not decide the sequence was a gesture, and never
 * for the second finger. The same defect the tap gesture already replaced for
 * firing, one layer up: the menu button was a control a phone could not press.
 *
 * So a finger is offered to the interface BEFORE it is given to a stick. If the
 * interface takes it, it takes the whole gesture — down, move and up — because
 * a scrollbar and a slider need all three, and because a thumb dragging across
 * an open menu must not also walk the player behind it.
 */
export interface TouchUi {
  /** Is there a control under this point? Asked once, on the way down. */
  claim(x: number, y: number): boolean
  /** A claimed finger moved. */
  drag(x: number, y: number): void
  /**
   * It lifted. `tap` is TRAVEL ONLY — a press that stayed put is a press
   * however long it was held.
   *
   * Not the shot's test, deliberately: {@link TAP_MS} exists so a slow look
   * drag is not read as a trigger pull, and a menu has no such confusion. A
   * player reading a row before committing to it holds for longer than any
   * gesture window, and a button that ignores a deliberate press is a button
   * that does nothing for the most careful person in the room.
   */
  release(x: number, y: number, tap: boolean): void
  /** Which pad verb is under this point, if any. */
  padAt?(x: number, y: number): string | null
}

/**
 * What the looking thumb is doing to the trigger.
 *
 * **A tap was one shot per tap, and a machine gun is not a machine gun like
 * that.** The tap gesture (below) fires on RELEASE, one frame, one round —
 * which is exactly right for the pistol's semi-auto cadence and wrong for
 * anything that holds. A phone has no fire button to hold instead, so the
 * thumb itself is the trigger: while it is down, `fire` is down, and the
 * WEAPON decides what a held trigger means. The rifle hoses; the deagle
 * edge-detects and fires once, unchanged.
 *
 * ── The cost, stated plainly ──────────────────────────────────────────────
 *
 * The looking thumb is the aiming thumb, so turning while armed now fires.
 * That is the trade the ask makes, and it is the one every phone shooter
 * without an on-screen fire button makes: the alternative — cancelling the
 * shot the moment the finger slides — means you cannot track a target while
 * shooting it, which is worse in a game about a crowd walking at you.
 *
 * ── Two things it must NOT break ──────────────────────────────────────────
 *
 * **A hand is not a trigger.** With the crosshair on a car door the tap means
 * INTERACT (ADR 0035), and holding the thumb there must not empty a magazine
 * into it first. So the press is classified once, on the way down, and a press
 * that began on something usable never touches the trigger at all.
 *
 * **A press the trigger never saw still fires.** A tap that begins and ends
 * inside one long frame is invisible to a held-button path — and a phone
 * dropping frames is precisely when it happens. The release keeps its
 * one-frame shot for that case only.
 */
export class ThumbTrigger {
  private down = false
  /** This press began on something that answers to interact. */
  private hand = false
  /** The trigger was actually held at some point during this press. */
  private held = false
  /** The press was OBSERVED going down — false for one that began and ended
   *  inside a single frame, which has no classification to consult. */
  private seen = false

  /**
   * One frame of it. `tap` is the device's completed-tap flag (already
   * consumed by the caller); `interactable` is what the crosshair is on.
   */
  frame(
    looking: boolean,
    tap: boolean,
    interactable: boolean,
  ): { hold: boolean; press: 'interact' | 'fire' | null } {
    if (looking && !this.down) {
      this.hand = interactable
      this.held = false
      this.seen = true
    }
    const released = this.down && !looking
    this.down = looking
    const hold = looking && !this.hand
    if (hold) this.held = true
    // A press the trigger never SAW is classified by the crosshair as it is
    // NOW — there is no earlier answer to consult, and a tap on a car door
    // that the frame rate hid must still open it rather than shoot it.
    const hand = this.seen ? this.hand : interactable
    const press = tap ? (hand ? 'interact' : this.held ? null : 'fire') : null
    if (released) this.seen = false
    return { hold, press }
  }
}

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
  /** The finger the interface took, if any (see {@link TouchUi}). One at a
   *  time: a second thumb on an open menu is a palm, not a second cursor. */
  private uiFinger: Finger | null = null
  /**
   * Who gets first refusal on a touch. Null on a machine with no drawn UI,
   * which is every consumer of this class except the app.
   */
  ui: TouchUi | null = null

  /** Combat-pad marks: touch id → verb + origin. Every mark also LOOKS —
   *  the origin advances as the finger drags (see `onMove`). */
  private readonly padFingers = new Map<number, { verb: string; ox: number; oy: number; sx: number; sy: number }>()
  private readonly padHeld = new Set<string>()
  /**
   * The combat pad is live — look is look, fire is a mark. The HUD sets this
   * on a handheld with the menu closed. Default off so desktop tests and a
   * laptop touchscreen keep the looking-thumb trigger.
   */
  usePad = false
  /**
   * Tap AIM to latch ADS (HUD setting, default on). Hold is still an option.
   * The latch only counts while {@link usePad} is up, so closing the pad drops
   * the zoom. AIM is aim — FIRE is its own mark.
   */
  aimTapToggle = false
  /** Latched ADS from a tap. Cleared with the pad, or by tapping AIM again. */
  aimLatched = false
  private x = 0
  private y = 0
  private dYaw = 0
  private dPitch = 0
  private everTouched = false
  private tapPending = false
  private framingPending = false
  private lastLookTapAt = Number.NEGATIVE_INFINITY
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

  /**
   * Where the walking thumb planted, in client pixels — the well is drawn
   * here, not in a fixed corner. Null when no one is walking.
   */
  get moveOrigin(): { x: number; y: number } | null {
    return this.moveFinger ? { x: this.moveFinger.ox, y: this.moveFinger.oy } : null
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

  /** Action ids the combat pad is currently holding. */
  get holding(): ReadonlySet<string> {
    if (!this.usePad) return this.padHeld
    // AIM is a toggle, FIRE is a mark. Coupling them made ADS
    // unplayable — you could not look without emptying the mag.
    if (this.aimLatched && !this.padHeld.has('aim')) {
      const out = new Set(this.padHeld)
      out.add('aim')
      return out
    }
    return this.padHeld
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
   * A double-tap on the LOOK half happened — one framing step, consumed by
   * reading it. The HUD cycles the camera ring; this is not a shot.
   */
  takeFraming(): boolean {
    const t = this.framingPending
    this.framingPending = false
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
      // THE INTERFACE GETS FIRST REFUSAL, exactly as it does for a click. A
      // finger that landed on the menu is not a thumb on a stick, and asking
      // after the fact is too late — the stick would have anchored already.
      if (!this.uiFinger && this.ui?.claim(t.clientX, t.clientY)) {
        this.uiFinger = f
        continue
      }
      // Combat marks, after the menu: several can be down, and they must not
      // become a look or a walk. One finger per verb — a second thumb on FIRE
      // is a palm, not a second trigger.
      if (this.usePad) {
        const verb = this.ui?.padAt?.(t.clientX, t.clientY)
        let taken = false
        if (verb) {
          this.padFingers.forEach((p) => {
            if (p.verb === verb) taken = true
          })
        }
        if (verb && !taken) {
          this.padFingers.set(f.id, { verb, ox: f.ox, oy: f.oy, sx: f.sx, sy: f.sy })
          this.padHeld.add(verb)
          continue
        }
      }
      if (left && !this.moveFinger) this.moveFinger = f
      else if (!left && !this.lookFinger) this.lookFinger = f
    }
  }

  private onMove(e: TouchEvent): void {
    for (const t of Array.from(e.changedTouches)) {
      if (this.uiFinger && t.identifier === this.uiFinger.id) {
        this.ui?.drag(t.clientX, t.clientY)
      } else if (this.moveFinger && t.identifier === this.moveFinger.id) {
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
      } else {
        const pad = this.padFingers.get(t.identifier)
        if (pad) {
          // EVERY MARK LOOKS, not only AIM.
          //
          // A thumb parked on a plate is the only thumb the look half was
          // going to get, and the held verbs are held for a long time: FIRE
          // for as long as the shooting lasts, THROTTLE for as long as the
          // driving does, and JUMP is the jetpack's thrust (ADR 0077
          // addendum, `bindings.view.ts`) for as long as the flight. So
          // restricting the drag to AIM meant the camera could not be turned
          // AT ALL during a firefight, a drive or a flight — the player had
          // to choose between acting and looking, every time.
          //
          // The reference shell does this on all four of its held buttons —
          // jump, run, attack and fly each orbit the camera while down — and
          // this is the same behaviour with one branch instead of four,
          // because here the marks already share a finger table.
          //
          // The origin advances with the finger, exactly as it does for the
          // look thumb: a drag is the delta since the last move, not a
          // deflection from a fixed anchor. `sx`/`sy` do NOT advance, so the
          // AIM tap-toggle still measures travel from where the finger
          // landed and a held-and-dragged AIM still fails its tap test.
          //
          // The tap plates (INTERACT, SLOT, CROUCH) fall in here too and cost
          // nothing: a tap does not travel, so it banks no angle. A finger
          // that does travel from one has unambiguously chosen to look.
          this.dYaw += (t.clientX - pad.ox) * LOOK_SENSITIVITY
          this.dPitch += (t.clientY - pad.oy) * LOOK_SENSITIVITY
          pad.ox = t.clientX
          pad.oy = t.clientY
        }
      }
    }
  }

  /**
   * Drop every finger the device is holding, because the document has stopped
   * being told about them.
   *
   * `touchcancel` is already wired to `onEnd`, so the ordinary interruptions —
   * a system gesture, a call arriving — come back through the normal path with
   * real coordinates. THIS is for `blur`, which delivers no touch event at all:
   * the OS switches away, the thumbs are still down, and the last `touchmove`
   * this class ever saw stays latched. Refocus then resumes a player walking
   * forward with the trigger held, and the stale `moveFinger` is still holding
   * its one-finger-per-half slot, so a fresh thumb on the walk half is ignored.
   *
   * NOT a full reset: `everTouched` survives, because it is the session-level
   * engagement latch (a thumb's answer to "click to take pointer lock") and
   * clearing it would make an app switch un-engage the player. `lastEndAt`
   * survives too — the phantom-mouse window is about a real `touchend` that
   * happened, and a blur is not one.
   *
   * The UI is TOLD rather than silently forgotten, and told `tap: false`: a
   * finger that vanished with the window did not choose anything, and a menu
   * left with a button visually held is the same class of bug one layer up.
   */
  release(): void {
    if (this.uiFinger !== null) {
      this.uiFinger = null
      this.ui?.release(0, 0, false)
    }
    this.moveFinger = null
    this.lookFinger = null
    this.padFingers.clear()
    this.padHeld.clear()
    this.aimLatched = false
    this.framingPending = false
    this.lastLookTapAt = Number.NEGATIVE_INFINITY
    this.x = 0
    this.y = 0
    // The accumulator, not just the fingers: `consumeLook` hands out whatever
    // is banked, so a drag interrupted mid-flick would otherwise be delivered
    // as one snap of camera on the frame after refocus.
    this.dYaw = 0
    this.dPitch = 0
    // A tap is a shot. One that was still pending when the window went away
    // must not fire into the world the player comes back to.
    this.tapPending = false
  }

  private onEnd(e: TouchEvent): void {
    for (const t of Array.from(e.changedTouches)) {
      this.lastEndAt = this.now()
      if (this.uiFinger && t.identifier === this.uiFinger.id) {
        const travel = Math.hypot(t.clientX - this.uiFinger.sx, t.clientY - this.uiFinger.sy)
        this.uiFinger = null
        this.ui?.release(t.clientX, t.clientY, travel <= TAP_SLOP_PX)
      } else if (this.padFingers.has(t.identifier)) {
        const pad = this.padFingers.get(t.identifier)!
        this.padFingers.delete(t.identifier)
        const travel = Math.hypot(t.clientX - pad.sx, t.clientY - pad.sy)
        if (pad.verb === 'aim' && this.aimTapToggle && travel <= TAP_SLOP_PX) {
          this.aimLatched = !this.aimLatched
        }
        this.padHeld.delete(pad.verb)
      } else if (this.moveFinger && t.identifier === this.moveFinger.id) {
        this.moveFinger = null
        // Centre the stick on release. A lifted thumb is a stopped player, and
        // leaving the last deflection latched walks them off a roof.
        this.x = 0
        this.y = 0
        // Two-finger tap: if the move finger lifts as a tap AND the look
        // finger lifted as a tap recently (or is still down), toggle crouch.
      } else if (this.lookFinger && t.identifier === this.lookFinger.id) {
        // Short and still? That was a tap. Measured from where it LANDED
        // (`sx`/`sy`), not from the origin the look drag has been advancing —
        // against that one every touch has travelled zero. On the pad a tap
        // INTERACTS; a second one this close cycles the camera instead.
        const held = this.now() - this.lookFinger.t0
        const travel = Math.hypot(t.clientX - this.lookFinger.sx, t.clientY - this.lookFinger.sy)
        if (held <= TAP_MS && travel <= TAP_SLOP_PX) {
          const now = this.now()
          if (this.usePad && now - this.lastLookTapAt <= DOUBLE_TAP_MS) {
            this.framingPending = true
            this.tapPending = false
            this.lastLookTapAt = Number.NEGATIVE_INFINITY
          } else {
            this.tapPending = true
            this.lastLookTapAt = now
          }
        }
        this.lookFinger = null
      }
    }
  }
}
