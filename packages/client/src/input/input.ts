import { clamp, neutralInput, type InputFrame } from '@schizo/engine'
import { ActionMap, type RawInput } from './map'
import { Bindings } from './bindings'
import { GamepadReader } from './gamepad'
import { DeviceTracker } from './devices'
import { Engagement } from './engagement'
import { TAP_MS, ThumbTrigger, TouchSticks } from './touch'
import { Rumble, screenVibrate } from './rumble'
import { AimAssist } from './aim-assist'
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
 *
 * **What gates the sim is {@link engaged}, not pointer lock.** Lock is a mouse
 * affordance — there is no way to request it from a controller — so gating on
 * it alone made the game unplayable on a pad while looking, from the code, as
 * though controller support were complete.
 */
export class InputController {
  yaw = 0
  pitch = 0
  /**
   * SITUATIONAL look scale — aiming tightens it. Set per frame by the app.
   *
   * Deliberately separate from {@link lookSens}: they are two different kinds
   * of number that happen to multiply. One is the player's preference and must
   * survive a reload; the other is the game's opinion about right now and is
   * rewritten every frame. Folding them into one field means whichever writes
   * last wins, and the loser is silently the player's setting.
   */
  sensScale = 1
  /**
   * The player's look sensitivity, ONE PER DEVICE, from the settings screen.
   *
   * It used to be a single number applied to both, scaling each from its own
   * baseline (`SENSITIVITY` 0.0023 for a mouse, `DEFAULT_LOOK_RATE` 2.6 for a
   * stick). That is defensible arithmetic and a poor setting: a mouse and a
   * stick are different instruments, tuned at different times against
   * different muscles, and one slider meant a player who fixed their aim on
   * one device broke it on the other with nothing on screen to say so. Every
   * game that ships both offers two numbers.
   *
   * Deliberately NOT the same shape as {@link invertY}, which stays one field
   * for the opposite reason: inverting is a fact about the player, not about
   * the instrument.
   */
  lookSens = 1
  padSens = 1
  /** Invert the vertical look, on both devices. One preference, one field: a
   *  player who inverts their look means it for whatever is in their hands, and
   *  two flags is how you end up inverted on one device and not the other. */
  invertY = false
  /**
   * Seconds since the PLAYER last moved the look, advanced by {@link pump}.
   *
   * Deliberately NOT "since `yaw` last changed", and that is the whole point
   * of the field. Recoil, the aim assist's pull and the vehicle chase camera
   * all move the look through {@link addLook} — a timer that watched the
   * ANGLE would see those as input, and the chase swing in particular would
   * cancel itself on its own first frame. So the three PLAYER devices reset
   * it where they read their own deltas (mouse, thumb, stick) and nothing
   * else touches it.
   */
  lookIdle = 0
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
  /** Who has the player's input, and why (see {@link Engagement}). */
  readonly focus = new Engagement()

  /** Pointer-lock state — still the right question for the genuinely
   *  mouse-shaped concerns: raw look deltas, the wheel. */
  get locked(): boolean {
    return this.focus.locked
  }

  /** Does input reach the SIM? Lock is one way to satisfy this, a pad in hand
   *  is the other. Gate sim-facing behaviour on this, never on `locked`. */
  get engaged(): boolean {
    return this.focus.engaged
  }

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
   * A finger went down here — does the interface want it?
   *
   * {@link onPointer} is the CLICK, and a click is only ever the end of a
   * gesture. These three are the rest of one, and they exist because a phone
   * has no other way in: the compatibility mouse events a tap synthesizes are
   * primary-touch-only (see `touch.ts`), so the mouse listeners a drawn UI
   * hangs off reach a finger only by accident. Returning true takes the whole
   * gesture — the finger stops being a thumb on a stick, which is also what
   * stops a drag across an open menu from walking the player behind it.
   *
   * The mouse does NOT come through here. It has its own press/drag/release in
   * the DOM already; this is the touch path being given the same four moments.
   */
  onPointerPress: ((clientX: number, clientY: number) => boolean) | null = null
  /** A claimed finger moved — a scrollbar thumb, a slider, a list being
   *  dragged. */
  onPointerDrag: ((clientX: number, clientY: number) => void) | null = null
  /** A claimed finger lifted. The activating tap, if it was one, arrives
   *  separately through {@link onPointer}, after this. */
  onPointerRelease: ((clientX: number, clientY: number) => void) | null = null

  /**
   * A combat-pad mark under this point? Returns the action id to hold
   * (`fire` / `aim` / `jump` / `lights`), or null. The HUD answers; this
   * layer just routes the finger.
   */
  onPadAt: ((clientX: number, clientY: number) => string | null) | null = null

  /**
   * Should a touch tap mean INTERACT rather than FIRE?
   *
   * Set by the app, because the only thing that knows what the crosshair is on
   * is the thing that probed it (`AimSystem.interactable`). Same shape and same
   * reasoning as {@link onPointer} and {@link onWheel}: the input layer owns
   * the gesture, the app owns what it means here.
   *
   * A phone has one gesture and two verbs to spend it on. Aiming at a car door
   * and tapping should get in, not shoot the door — and with nothing under the
   * crosshair that answers to interact, the tap stays a shot.
   */
  tapInteracts: (() => boolean) | null = null

  /**
   * While true, `sample()` returns a NEUTRAL frame (with the look preserved).
   * Set it while a modal screen owns input.
   *
   * It must return neutral rather than simply stop sending. The hub applies
   * each client's freshest frame every substep and a lost frame just holds the
   * previous one — so going quiet while W is held means walking forever.
   */
  suspended = false

  /**
   * What the thumb is holding down, in the same two currencies the mouse and
   * the keyboard use. Rebuilt from {@link heldIds} rather than mutated
   * binding-by-binding: a rebind mid-press must not leave the old key stuck,
   * and two marks (fire + jump) must be able to sit down together.
   */
  private readonly heldIds = new Set<string>()
  private readonly touchKeys = new Set<string>()
  private touchButtons = 0
  /** The looking thumb, as a trigger (`touch.ts`). */
  private readonly trigger = new ThumbTrigger()

  readonly actions: ActionMap
  readonly pad = new GamepadReader()
  /**
   * The two thumbs (touch.ts). Left walks, right looks. On a handheld the
   * HUD may raise four marks (`touch.usePad`) so look is no longer the
   * trigger. Inert on a machine that never receives a touch event.
   */
  readonly touch = new TouchSticks()
  readonly device = new DeviceTracker()
  /**
   * Haptics. The supplier returns null unless the pad is the ACTIVE device, so
   * a controller plugged in beside someone playing on the keyboard stays
   * silent without any call site having to remember that.
   */
  readonly rumble = new Rumble(() =>
    this.device.kind === 'pad' ? this.pad.actuator : this.touch.usePad ? screenVibrate() : null,
  )
  /**
   * Aim assist (aim-assist.ts). Lives on the controller rather than in the app
   * because it shapes the look accumulator, which is this class's own state —
   * and because a setting has to be able to reach it the way `rumble.tuning`
   * is reached.
   *
   * Only the PAD path consults it. A mouse has none of the problem it solves,
   * and assist under a mouse is felt as the cursor sticking; the gate is
   * structural (it is applied inside the `pad.touched` branch) rather than a
   * device check somebody could forget to write.
   */
  readonly assist = new AimAssist()

  constructor(el: HTMLElement, scheme: ControlScheme = STOCK_SCHEME) {
    const raw: RawInput = {
      // `touchKeys`/`touchButtons` are the THUMB holding a verb's own binding
      // down (see `ThumbTrigger`). They ride the same two readers rather than
      // becoming a third device, for the reason ADR 0035 gives: a thumb
      // reaches a verb through the verb's binding, so it keeps working when
      // the player moves it.
      key: (c) => this.keys.has(c) || this.keyPulse.has(c) || this.touchKeys.has(c),
      mouse: (b) => ((this.mouseButtons | this.mousePulse | this.touchButtons) & (1 << b)) !== 0,
      pad: this.pad,
    }
    this.actions = new ActionMap(scheme.actions, new Bindings(scheme.defaults), raw)

    // THE LEFT THUMB IS THE LEFT STICK (touch.ts). Fed through the pad's own
    // reader rather than added to `move` here, so movement keeps the single
    // path ADR 0021 built and every `stick` binding — on foot AND a vehicle's
    // steering — reaches a thumb with nothing declared for it.
    this.pad.virtual = () => this.touch.move
    // THE DRAWN UI OWNS THE FINGERS THAT LAND ON IT. Position is the only
    // routing an in-scene interface has (ADR 0017), and `click` is not a
    // dependable carrier of it on a phone — so the touch device asks the same
    // hooks directly, and one tap does the same thing one click does.
    this.touch.ui = {
      claim: (x, y) => this.onPointerPress?.(x, y) ?? false,
      drag: (x, y) => this.onPointerDrag?.(x, y),
      release: (x, y, tap) => {
        // Release first, then the activation: exactly the order the mouse
        // arrives in (`mouseup` before `click`), which is what lets a drag
        // that ends on a control swallow the click it would otherwise fire.
        this.onPointerRelease?.(x, y)
        if (tap) this.onPointer?.(x, y)
      },
      padAt: (x, y) => this.onPadAt?.(x, y) ?? null,
    }
    this.touch.attach()

    el.addEventListener('click', (e) => {
      // THE PHANTOM CLICK, and the same stand-down `mousedown` below has kept
      // for the trigger. A tap has already been routed to the UI by the touch
      // path above; honouring the click the browser synthesizes for it a
      // moment later is one tap doing the thing twice — the menu opens and
      // shuts again inside two frames, which on screen is a button that does
      // nothing.
      if (this.touch.synthesizingMouse) return
      // The UI gets first refusal — a click it claims must not also recapture
      // the pointer and close the screen the player just opened.
      if (this.onPointer && this.onPointer(e.clientX, e.clientY)) return
      // (Chromium returns a promise that rejects inside the ~1.3s post-Esc
      // re-capture cooldown — swallow it, or every such click logs an error.)
      if (!this.locked) (el.requestPointerLock() as unknown as Promise<void> | undefined)?.catch?.(() => {})
    })
    document.addEventListener('pointerlockchange', () => {
      this.focus.setLocked(document.pointerLockElement === el)
      if (!this.locked) {
        this.keys.clear()
        this.mouseButtons = 0
      }
    })
    document.addEventListener('mousemove', (e) => {
      if (!this.locked) return
      this.device.noteKbm()
      const s = SENSITIVITY * this.sensScale * this.lookSens
      if (e.movementX !== 0 || e.movementY !== 0) this.lookIdle = 0
      this.yaw = wrapYaw(this.yaw - e.movementX * s)
      this.pitch = clamp(this.pitch + (this.invertY ? 1 : -1) * e.movementY * s, -MAX_PITCH, MAX_PITCH)
    })
    document.addEventListener('keydown', (e) => {
      // Tracked whether or not the pointer is locked, which is the change the
      // in-scene menu needs: a modal screen is operated with the pointer FREE,
      // so gating key state on the lock would make the whole UI keyboard-dead.
      // What stops it leaking into the sim is the `engaged` gate in `sample()`
      // plus the `blur` handler below — NOT the lock, which stopped being the
      // whole answer the moment a pad could engage without one.
      this.keys.add(e.code)
      this.keyPulse.add(e.code)
      this.device.noteKbm()
      // Space scrolls and Tab moves browser focus out of the canvas; both would
      // be felt as the game losing input.
      if (e.code === 'Space' || e.code === 'Tab') e.preventDefault()
    })
    document.addEventListener('keyup', (e) => this.keys.delete(e.code))
    // Losing focus SUSPENDS engagement and drops every held key — the
    // transition pointer lock used to cover by accident. It does not clear the
    // pad latch: a browser will not read a gamepad for an unfocused document,
    // so clearing it removes the only route back and the game stays dead. See
    // `Engagement.focused`.
    window.addEventListener('blur', () => {
      this.focus.dropFocus()
      this.keys.clear()
      this.mouseButtons = 0
      // A held thumb cannot lift itself once the document stops receiving its
      // touch events — the same reason the keys go with it.
      this.releaseHeld()
      // …and that claim was only ever half-kept: `releaseHeld` clears the
      // ON-SCREEN buttons, while the thumb STICKS kept their fingers, their
      // deflection and their banked look delta straight through a blur/focus
      // pair. An app switch resumed the player walking with the trigger held.
      // Here rather than inside `releaseHeld`, because that method's other
      // caller is `hold(id, false)` on ordinary frames — resetting the sticks
      // there would centre them every time a thumb left a button.
      this.touch.release()
      // A pad left buzzing after the window goes away has no way to stop
      // itself — nothing is running to end the effect.
      this.rumble.reset()
    })
    window.addEventListener('focus', () => this.focus.regainFocus())
    el.addEventListener('mousedown', (e) => {
      // The PHANTOM mouse: a tap synthesizes mousedown a moment after
      // touchend, and the tap above has already fired. Without this stand-down
      // one tap is two shots. Scoped to a short window after a real touch, so
      // a hybrid laptop's actual mouse is never suppressed.
      if (this.touch.synthesizingMouse) return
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
        // THE HOOK RUNS WHETHER OR NOT THE POINTER IS LOCKED, and that is the
        // whole of this listener's history. It used to return early when
        // unlocked — which reads as obviously right and made the wheel DEAD
        // INSIDE THE MENU, because opening the menu is precisely what releases
        // the lock. A windowed list had a scrollbar, a page-on-click and no
        // wheel, and thirty rows of Keybinds could only be walked a window at
        // a time.
        //
        // Exactly the mistake the `keydown` handler above already carries a
        // comment about: a modal screen is operated with the pointer FREE, so
        // gating anything the UI needs on the lock makes the UI dead. The
        // keyboard was fixed then and the wheel was missed.
        //
        // What stays lock-gated is everything BELOW the hook — the chain in
        // `createApp` checks `locked` itself for the tool/beam/camera jobs, so
        // an unlocked wheel that the UI does not want still cannot zoom a
        // camera nobody is looking through.
        if (this.onWheel && this.onWheel(e.deltaY > 0 ? 1 : -1)) return
        if (!this.locked) return
        this.wheelAccum += e.deltaY
      },
      { capture: true, passive: true },
    )
    el.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  /**
   * Press, for one frame, whatever the player has `id` bound to.
   *
   * Touch has no bindings of its own by design (ADR 0035), so a thumb reaches a
   * verb by pressing the verb's OWN binding rather than a hardcoded key. That
   * distinction is the whole point: `interact` is `KeyE` today and is
   * rebindable, and a thumb that synthesized a literal 'KeyE' would quietly
   * stop working for anyone who moved it.
   *
   * One frame is right, not a shortcut: `runInteract` and the vehicle's board
   * check both test a RISING EDGE (`set now && not set last tick`), so a
   * one-frame press is exactly one press — the same shape a very quick tap of
   * the real key produces.
   */
  private synthesize(id: string): void {
    for (const b of this.actions.bindings.for(id)) {
      if (b.device === 'key') {
        this.keyPulse.add(String(b.code))
        return
      }
      if (b.device === 'mouse') {
        this.mousePulse |= 1 << Number(b.code)
        return
      }
    }
  }

  /**
   * Hold, or stop holding, whatever the player has `id` bound to.
   *
   * The held twin of {@link synthesize}, and it goes through the same
   * `Bindings.for(id)` lookup for the same reason: a thumb reaches a verb by
   * its OWN binding, never by a hardcoded key.
   *
   * Per id, not wholesale: fire and jump have to be down together, and
   * releasing one must not drop the other.
   */
  private hold(id: string, on: boolean): void {
    if (on) this.heldIds.add(id)
    else this.heldIds.delete(id)
    this.rebuildHeld()
  }

  /** Drop every held thumb verb. Blur, and only blur — ordinary frames
   *  release one id at a time through {@link hold}. */
  private releaseHeld(): void {
    this.heldIds.clear()
    this.rebuildHeld()
  }

  private rebuildHeld(): void {
    this.touchKeys.clear()
    this.touchButtons = 0
    for (const id of this.heldIds) {
      for (const b of this.actions.bindings.for(id)) {
        if (b.device === 'key') {
          this.touchKeys.add(String(b.code))
          break
        }
        if (b.device === 'mouse') {
          this.touchButtons |= 1 << Number(b.code)
          break
        }
      }
    }
  }

  /** Action ids the combat pad held last pump — so a dropped mark releases. */
  private padHoldIds = new Set<string>()
  /** When the interact mark (X) was first pressed — for tap-vs-hold. */
  private interactPressAt = 0
  /** The interact hold fired (light toggle) — suppress interact on release. */
  private interactHoldFired = false

  private syncPadHolds(): void {
    const held = this.touch.holding
    const now = performance.now()
    // X (interact) is intercepted: tap = interact, hold = light toggle.
    // Every other mark goes through hold() directly.
    this.padHoldIds.forEach((id) => {
      if (!held.has(id)) {
        if (id === 'interact') {
          // Released. If the hold already fired the light, suppress interact.
          if (!this.interactHoldFired) this.synthesize('interact')
          this.interactHoldFired = false
          this.interactPressAt = 0
        } else {
          this.hold(id, false)
        }
      }
    })
    held.forEach((id) => {
      if (id === 'interact') {
        // First frame of press? Record the time.
        if (!this.padHoldIds.has('interact')) this.interactPressAt = now
        // Held past the tap threshold? Fire the light toggle once.
        if (!this.interactHoldFired && now - this.interactPressAt > TAP_MS) {
          this.synthesize('lights')
          this.interactHoldFired = true
        }
        // Do NOT hold('interact', true) — interact is a one-frame pulse on
        // release, not a held binding. The hold path would edge-detect on
        // press and fire interact immediately, defeating the tap/hold split.
      } else {
        this.hold(id, true)
      }
    })
    this.padHoldIds = new Set(held)
  }

  private clearPadHolds(): void {
    if (this.padHoldIds.size === 0) return
    this.padHoldIds.forEach((id) => this.hold(id, false))
    this.padHoldIds.clear()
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
    // Advanced FIRST, so the thumb and stick branches below zero it after and
    // a look on this frame reads as 0. A mousemove is an event and lands
    // between pumps, so it reads one frame of idle instead — immaterial
    // against a delay measured in seconds, and not worth a second timer.
    this.lookIdle += dt
    // THE RIGHT THUMB, on the same accumulator as the mouse and the right
    // stick, with the mouse's exact signs — one convention per file, so a drag
    // moves the view the way a mouse push of the same direction would and
    // `invertY` keeps meaning one thing.
    //
    // `sensScale` applies (aiming tightens a thumb as it tightens everything
    // else); `lookSens`/`padSens` deliberately do not. Those are per-INSTRUMENT
    // preferences owned by a settings page split by device (ADR 0022), and a
    // third device wants a third slider — which is a UI decision, and there is
    // no touch UI yet. Until there is, a thumb runs at the stock rate.
    if (this.touch.touched) {
      this.focus.noteTouch()
      // THE LOOKING THUMB IS THE TRIGGER, AND IT IS HELD (`ThumbTrigger`).
      //
      // It arrives as mouse 0 because that is what `fire` is already bound to —
      // the same trick as the thumb arriving as the left stick, and for the
      // same reason: one declared path per verb, no touch entry in a rebinding
      // screen that cannot rebind it. The browser's own compatibility mouse
      // events are not a fire path you can play on; they are synthesized only
      // for the PRIMARY touch, so the moment a thumb is down walking, a tap
      // with the other hand produces no mousedown at all.
      //
      // HELD rather than pulsed, and that is the second report: a one-frame
      // shot per tap is the pistol's cadence and not the rifle's, and a phone
      // has no fire button to hold instead. What a held trigger MEANS stays the
      // weapon's own business — the rifle hoses at its cooldown, the deagle
      // edge-detects and fires once per press, both unchanged.
      //
      // `press` is the one-frame pulse that survives: INTERACT, and the shot
      // from a tap so short the trigger never saw it go down. Set before
      // `actions.update()` below, which reads it, and cleared at the end of
      // this same pump.
      const t = this.trigger.frame(this.touch.looking, this.touch.takeTap(), this.tapInteracts?.() ?? false)
      if (this.touch.usePad) {
        // The marks own the verbs. Look is look — a drag no longer empties
        // the magazine. The tap still INTERACTS when the crosshair says so;
        // it is no longer a shot.
        this.syncPadHolds()
        if (t.press === 'interact') this.synthesize('interact')
      } else {
        this.clearPadHolds()
        this.hold('fire', t.hold)
        if (t.press) this.synthesize(t.press)
      }
      const [dYaw, dPitch] = this.touch.consumeLook()
      if (dYaw !== 0 || dPitch !== 0) {
        this.lookIdle = 0
        this.addLook(-dYaw * this.sensScale, (this.invertY ? 1 : -1) * dPitch * this.sensScale)
      }
    }
    this.pad.poll()
    if (this.pad.touched) {
      this.device.notePad()
      this.focus.notePad()
      // Right stick drives look on the same accumulator the mouse writes, so
      // everything downstream — the camera, the aim ray, recoil — is blind to
      // which device the player is holding. Sensitivity and invert are applied
      // HERE rather than in the reader, so one preference has one owner and the
      // mouse path above uses the identical two fields.
      const { dYaw, dPitch } = this.pad.look(dt)
      // `sensScale` belongs here too, and its absence was a silent bug: the
      // app writes `sensScale = pawnAiming ? 0.55 : 1` every frame and only
      // the mousemove handler above ever read it, so AIMING DOWN SIGHTS DID
      // NOTHING AT ALL ON A PAD. The one situational look scale the game had
      // was mouse-only, which is the same shape as the four settings that had
      // a reader and no call site — a writer with only one of its two
      // consumers, and nothing that could notice.
      const s = this.padSens * this.sensScale
      // Aim assist rides the same two numbers: friction while the reticle is
      // near a target, then a pull toward it that is GATED on the stick
      // actually moving. Both shape the look before `sample()` reads it, so
      // what crosses the wire is an ordinary look angle (aim-assist.ts).
      const slow = this.assist.slowdown()
      if (dYaw !== 0 || dPitch !== 0) {
        this.lookIdle = 0
        this.addLook(dYaw * s * slow, dPitch * s * slow * (this.invertY ? -1 : 1))
      }
      // The assist's pull is NOT a look input — it is gated on the stick
      // already moving, which has zeroed the timer above on the frames where
      // it fires. Resetting here too would be the game holding its own timer
      // open (see `lookIdle`).
      const [ax, ay] = this.assist.pull(this.pad.lookStick(), dt, this.yaw, this.pitch)
      if (ax !== 0 || ay !== 0) this.addLook(ax, ay)
    }
    this.wheelStep = this.wheelAccum < 0 ? 1 : this.wheelAccum > 0 ? -1 : 0
    // dt in ms, because the only thing the map times is a long press and a
    // player's thumb is a millisecond-scale instrument.
    this.actions.update(dt * 1000)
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
    if (this.suspended || !this.engaged) {
      this.wheelAccum = 0
      return f
    }

    const a = this.actions
    // MOVEMENT IS A TABLE NOW (ADR 0021). This used to be three hardcoded
    // `ax(pos, neg)` pairs plus the left stick added in by hand, which is why
    // a vehicle could not redefine it and had to reinterpret the pawn's own
    // wish vector as throttle. Every live axis action sums itself in — the
    // keys, the stick, and a car's triggers, all through one path — so a mode
    // owns its movement by declaring actions, and nothing here knows which
    // mode is up. The `move[1]` fly axis rides jump/crouch as it always has,
    // now as a declared axis on those same two actions rather than a second
    // pair that would have shown up in the controls screen as a permanent
    // self-conflict.
    const [mx, my, mz] = a.axes()
    f.move = [clamp(mx, -1, 1), clamp(my, -1, 1), clamp(mz, -1, 1)]
    f.buttons = a.bits()
    f.slot = a.scalar('slot')
    // The wheel is the one input that is NOT a binding: it is an accumulator
    // drained once per frame, not a state to sample, and it carries an impulse
    // magnitude (one click IS one step) that a held button cannot share — a
    // pad's push/pull travels at a rate you can watch instead. So it keeps its
    // own path and wins when it moved this frame, rather than being diluted by
    // a button someone is also holding.
    f.reach = this.wheelStep !== 0 ? this.wheelStep : a.scalar('reach')
    this.wheelAccum = 0
    return f
  }
}
