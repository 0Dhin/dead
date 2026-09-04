/**
 * The stock control scheme (ADR 0018).
 *
 * The framework ships a working scheme for the same reason it ships a
 * `DefaultHud`: an input layer with no bindings is not a usable default, it is
 * a broken one. A world with opinions replaces this wholesale through
 * `SchizoAppOptions.bindings`, exactly as it replaces the HUD.
 *
 * The keyboard half is a FAITHFUL copy of what `InputController.sample()`
 * used to hardcode, down to `KeyG` for throw and both crouch keys. That is
 * deliberate and it is the test: moving eleven `if`s into a table must not
 * change what a single key does, and the golden and gun-pose suites are what
 * prove it.
 *
 * The pad half is new, and it is designed pad-FIRST — sixteen inputs is the
 * binding constraint, so the pad layout was drawn and the keyboard fitted
 * around it rather than the other way round. Nothing needs a modifier, because
 * a pad has none.
 */

import { Buttons } from '@schizo/engine'
import type { ActionSpec } from './actions'
import type { BindingTable } from './bindings'
import { PAD } from './pad-layout'

/**
 * Contexts that are live whatever the player is doing — the menu, the dev
 * panel, the camera. Everything else belongs to exactly one mode, which is
 * what lets RT be the trigger on foot and the accelerator in a car.
 */
const ANY = ['gameplay', 'vehicle', 'menu'] as const
/**
 * On foot — the pawn's own verbs. `vehicle` is EXCLUSIVE (actions.ts), so none
 * of these are read while driving: that is what frees their inputs for the
 * driving set below.
 *
 * It used to read `['gameplay', 'build']`, with a second constant beside it for
 * the handful of verbs the build mode took back. There is no build mode
 * (ADR 0076), so the split collapsed: on foot is on foot.
 */
const FOOT = ['gameplay'] as const
const DRIVE = ['vehicle'] as const

/** Left stick, by axis index — see `Binding.code` for the ordering. */
const STICK = { LX: 0, LY: 1 } as const

export const STOCK_ACTIONS: readonly ActionSpec[] = [
  // --- movement. No bit: the wish vector is `InputFrame.move`, and each of
  //     these declares which component it pushes. The stick is bound here
  //     rather than added by hand in `sample()`, which is what lets a vehicle
  //     put a trigger on the same component without the input layer knowing
  //     anything about vehicles.
  { id: 'moveForward', label: 'Move forward', contexts: FOOT, mode: 'hold', axis: { index: 2, sign: -1 } },
  { id: 'moveBack', label: 'Move back', contexts: FOOT, mode: 'hold', axis: { index: 2, sign: 1 } },
  { id: 'moveLeft', label: 'Move left', contexts: FOOT, mode: 'hold', axis: { index: 0, sign: -1 } },
  { id: 'moveRight', label: 'Move right', contexts: FOOT, mode: 'hold', axis: { index: 0, sign: 1 } },

  // --- the sim verbs.
  { id: 'fire', label: 'Fire / grab', bit: Buttons.GRAB, contexts: FOOT, mode: 'hold' },
  { id: 'aim', label: 'Aim', bit: Buttons.AIM, contexts: FOOT, mode: 'hold' },
  // Jump also drives the fly-ascend and crouch the fly-descend — declared as
  // an axis ON THESE ACTIONS rather than as a second bindable pair, which
  // would have shown up in the rebinding screen as a permanent self-conflict.
  { id: 'jump', label: 'Jump / ascend', bit: Buttons.JUMP, contexts: FOOT, mode: 'hold', axis: { index: 1, sign: 1 } },
  { id: 'crouch', label: 'Crouch / descend', bit: Buttons.CROUCH, contexts: FOOT, mode: 'hold', axis: { index: 1, sign: -1 } },
  { id: 'sprint', label: 'Sprint', bit: Buttons.BOOST, contexts: FOOT, mode: 'hold' },
  /**
   * A TAP ON THE KEYBOARD, A HOLD ON THE PAD — and the split is forced by the
   * pad rather than chosen (`ActionModes`). Reload has to live on X, because
   * X is where every shooter puts it and because the D-pad is the left thumb,
   * which is busy steering; a pad with sixteen bound inputs has nowhere else
   * to put a verb this frequent. So X carries both, the escalating way: tap
   * reloads, hold interacts.
   *
   * It buys something back. Picking a weapon up off the floor and reloading
   * the one in your hands are a step apart in this game, and the tap/hold
   * split means you can no longer swap guns by mistake while reaching for a
   * reload — which was the sharpest objection to sharing the button at all.
   *
   * `E` is untouched: a keyboard has the spare key, so it should not pay the
   * pad's 320 ms.
   */
  { id: 'interact', label: 'Interact', bit: Buttons.INTERACT, contexts: FOOT, mode: { kbm: 'hold', pad: 'longPress' }, pair: ['reload'] },
  /**
   * RELOAD. `R` and `X` are the two most standardised inputs in the genre —
   * a player presses both without deciding to — which is why they were worth
   * the two collisions they cost (drop moved off R; interact moved onto the
   * hold of X).
   *
   * A tap: the sim edge-detects it (`WielderCtx.reload`), so what the wire
   * carries is a level like every other bit and a held key asks once.
   */
  { id: 'reload', label: 'Reload', bit: Buttons.RELOAD, contexts: FOOT, mode: 'tap', pair: ['interact', 'dropItem'] },
  { id: 'holster', label: 'Stow / draw', bit: Buttons.HOLSTER, contexts: FOOT, mode: 'hold' },
  { id: 'lights', label: 'Lights', bit: Buttons.LIGHT, contexts: FOOT, mode: 'hold' },
  { id: 'throwItem', label: 'Throw', bit: Buttons.THROW, contexts: FOOT, mode: 'hold' },
  { id: 'emote', label: 'Emote', bit: Buttons.EMOTE, contexts: FOOT, mode: 'hold' },
  // --- ITEMS (ADR 0021). A slot is the unit, and one verb covers every use of
  //     it: draw it if your hands are empty, put it back if you are holding
  //     it, take it OFF if it is worn. Before this there was no way to choose
  //     WHICH stowed thing to draw (`holster` takes whatever the scan finds
  //     first) and no way to take a worn item off at all.
  //
  //     `slot` is a scalar rather than a bit per slot for the reason `reach`
  //     is one: N slots would cost N bits and still not reach the N+1th.
  { id: 'slot1', label: 'Slot 1', scalar: { field: 'slot', value: 1 }, contexts: FOOT, mode: 'tap' },
  { id: 'slot2', label: 'Slot 2', scalar: { field: 'slot', value: 2 }, contexts: FOOT, mode: 'tap' },
  { id: 'slot3', label: 'Slot 3', scalar: { field: 'slot', value: 3 }, contexts: FOOT, mode: 'tap' },
  // The pad's answer to the same question. It has no row of digits and no
  // button to spare, so it cycles — `-1` asks the wearer to resolve "the next
  // occupied one", which is the only form a single input can take.
  { id: 'slotNext', label: 'Next item', scalar: { field: 'slot', value: -1 }, contexts: FOOT, mode: 'tap' },
  /**
   * Put it down, gently — and HELD, which is the point.
   *
   * The long press is a guard, not a way to save a button. Dropping is the one
   * item verb you cannot take back in a hurry (your rifle is now on the floor,
   * behind you, in the dark), so it should cost a deliberate beat exactly the
   * way the settings screen's destructive rows arm before they fire. A tap
   * cannot do it, on either device, and that is the feature.
   *
   * It is NOT the long half of `holster`, which is where this started and is
   * worth writing down because the reason is structural rather than taste:
   * `bits()` sends a LEVEL, not an event, so a tap already contributes its bit
   * from the first frame — holding Q would stow AND then drop. Making the stow
   * fire on RELEASE instead would fix that and put ~60 ms in front of every
   * weapon draw, which is not a trade a shooter gets to make.
   *
   * That level rule is also why the pair it DOES sit in has to be chosen for
   * direction: the tap half always fires on the way to the hold, so the tap
   * must be the harmless one. Interact/reload on X is that shape; drop and
   * throw on one key would not be, which is why they stay apart.
   *
   * It KEEPS `R`, as the hold — reload took the tap. That is the same pair
   * the pad runs on `X`, which is the argument for it: one idiom, taught
   * once. Tap the verb you use in a fight, hold the one you have to mean.
   *
   * Two other keys were tried first and both were already spoken for, which
   * is what a scheme this full does to you: `B` was the build mode and `Z` is
   * dead's own camera framing. Neither was caught by reading — `conflicts()`
   * caught both, once it was made to. (`B` is free again since ADR 0076 —
   * the note stays because the lesson is about `conflicts()`, not about B.)
   *
   * The pad keeps R3 rather than joining the X pair: it has the room, and a
   * stick click is a fine home for a verb you have to mean. The "(hold)" is
   * off the LABEL because the glyph carries it now.
   */
  { id: 'dropItem', label: 'Drop', bit: Buttons.DROP, contexts: FOOT, mode: 'longPress', pair: ['reload'] },

  // --- reach: push and pull a held object. A scalar, not a bit, because it
  //     carries a magnitude and a direction that a bit cannot — and the rate
  //     lives HERE rather than in `sample()`, which is what lets the wheel
  //     keep its own (one click IS one step, where a held button has to travel
  //     at a rate you can watch: binding both through one action would force
  //     the wheel to this rate, a 25× slower wheel).
  //
  //     The sim applies `held.dist += reach * 0.6` at 60 Hz, so 0.04 is
  //     ≈1.4 m/s of travel — a deliberate shove rather than a snap across the
  //     whole 1.2–40 m grab range in about a second.
  //
  //     PAD-ONLY, and LB/RB are free during play: they cycle tabs, and
  //     `tabPrev`/`tabNext` are live only in `menu`. That is exactly what the
  //     context stack is for, and `conflicts()` agrees it is not a clash.
  { id: 'reachIn', label: 'Pull held object', scalar: { field: 'reach', value: 0.04 }, contexts: FOOT, mode: 'hold' },
  { id: 'reachOut', label: 'Push held object', scalar: { field: 'reach', value: -0.04 }, contexts: FOOT, mode: 'hold' },

  // --- DRIVING (ADR 0021). The verbs a car has, rather than the pawn's own
  //     reinterpreted: `handbrake` was "Jump / ascend" in the rebinding
  //     screen, and flip-upright rode the dev-only fly toggle, so it was
  //     keyboard-only — roll a truck on a pad and you were finished.
  //
  //     The bits are the pawn's, and that is correct: the engine carries them
  //     opaquely and never learns a verb, so what a bit MEANS is the mode's
  //     business. Reusing them is why driving costs no new engine surface.
  { id: 'throttle', label: 'Accelerate', contexts: DRIVE, mode: 'hold', axis: { index: 2, sign: -1 } },
  { id: 'brake', label: 'Brake / reverse', contexts: DRIVE, mode: 'hold', axis: { index: 2, sign: 1 } },
  { id: 'steerLeft', label: 'Steer left', contexts: DRIVE, mode: 'hold', axis: { index: 0, sign: -1 } },
  { id: 'steerRight', label: 'Steer right', contexts: DRIVE, mode: 'hold', axis: { index: 0, sign: 1 } },
  { id: 'handbrake', label: 'Handbrake', bit: Buttons.JUMP, contexts: DRIVE, mode: 'hold' },
  { id: 'boost', label: 'Boost', bit: Buttons.BOOST, contexts: DRIVE, mode: 'hold' },
  { id: 'horn', label: 'Horn', bit: Buttons.THROW, contexts: DRIVE, mode: 'hold' },
  { id: 'headlights', label: 'Headlights', bit: Buttons.LIGHT, contexts: DRIVE, mode: 'hold' },
  { id: 'exitVehicle', label: 'Exit vehicle', bit: Buttons.INTERACT, contexts: DRIVE, mode: 'hold' },
  { id: 'flipUpright', label: 'Flip upright', bit: Buttons.FLY_TOGGLE, contexts: DRIVE, mode: 'hold' },
  // --- …and the verbs a HAND-PROPELLED vehicle has, which no car does
  //     (ADR 0095). A wheelchair is a differential machine: each hand drives
  //     one wheel, so the two rims want a button each, and the lean back is
  //     what pops the casters up over a kerb.
  //
  //     The `vehicle` context is EXCLUSIVE, so none of the pawn's own inputs
  //     survive into it — `fire` and `crouch` are simply not read while
  //     driving, which is exactly why the mouse buttons and Ctrl are free to
  //     mean something else here. Each takes a bit no other DRIVE verb uses
  //     (GRAB / AIM / CROUCH, all dead in a vehicle), so a truck sees them
  //     set and ignores them — which is the point of the engine carrying
  //     `Buttons` opaquely.
  //
  //     LMB/RMB is the good half of this and it is the right half: a hand per
  //     mouse button is as close as an input device gets to a hand per rim.
  //     The PAD half is honestly worse — LB is free but RB is the handbrake
  //     and both triggers are the pedals, so the right rim lands on Y. A pad
  //     player still has the stick, and the rebinding screen is right there.
  { id: 'pushLeft', label: 'Push left rim', bit: Buttons.GRAB, contexts: DRIVE, mode: 'hold' },
  { id: 'pushRight', label: 'Push right rim', bit: Buttons.AIM, contexts: DRIVE, mode: 'hold' },
  { id: 'lean', label: 'Lean back (wheelie)', bit: Buttons.CROUCH, contexts: DRIVE, mode: 'hold' },
  // No bit: unhitching requests an OP from the client rather than setting a
  // sim verb, exactly as `cameraFraming` changes pure client state. It lived
  // as a raw `keydown` gated on pointer lock, which meant a pad player could
  // hitch a trailer and never release it.
  { id: 'unhitch', label: 'Unhitch trailer', contexts: DRIVE, mode: 'tap' },

  // --- UI. No bit, so no path into the sim, so no way for a menu press to
  //     reach the pawn however it is bound.
  { id: 'menu', label: 'Menu', contexts: ANY, mode: 'tap' },
  { id: 'back', label: 'Back', contexts: ['menu'], mode: 'tap' },
  { id: 'confirm', label: 'Confirm', contexts: ['menu'], mode: 'tap' },
  { id: 'navUp', label: 'Navigate up', contexts: ['menu'], mode: 'repeat', fixed: true },
  { id: 'navDown', label: 'Navigate down', contexts: ['menu'], mode: 'repeat', fixed: true },
  { id: 'navLeft', label: 'Navigate left', contexts: ['menu'], mode: 'repeat', fixed: true },
  { id: 'navRight', label: 'Navigate right', contexts: ['menu'], mode: 'repeat', fixed: true },
  { id: 'tabPrev', label: 'Previous tab', contexts: ['menu'], mode: 'tap' },
  { id: 'tabNext', label: 'Next tab', contexts: ['menu'], mode: 'tap' },
  { id: 'devPanel', label: 'Dev panel', contexts: ANY, mode: 'tap', fixed: true },
]

export const STOCK_BINDINGS: BindingTable = {
  // The left stick is bound here, alongside the keys, rather than being added
  // in by hand after the table is read — so "what moves the pawn" has one
  // answer, and a mode that wants the stick for something else simply does not
  // bind it.
  moveForward: [{ device: 'key', code: 'KeyW' }, { device: 'stick', code: STICK.LY, sign: -1 }],
  moveBack: [{ device: 'key', code: 'KeyS' }, { device: 'stick', code: STICK.LY, sign: 1 }],
  moveLeft: [{ device: 'key', code: 'KeyA' }, { device: 'stick', code: STICK.LX, sign: -1 }],
  moveRight: [{ device: 'key', code: 'KeyD' }, { device: 'stick', code: STICK.LX, sign: 1 }],

  fire: [{ device: 'mouse', code: 0 }, { device: 'pad', code: PAD.RT }],
  aim: [{ device: 'mouse', code: 2 }, { device: 'pad', code: PAD.LT }],
  jump: [{ device: 'key', code: 'Space' }, { device: 'pad', code: PAD.A }],
  // Both crouch keys survive the move to a table — `ControlLeft` is the reflex
  // and `KeyC` is what people who have bound crouch to Ctrl in a browser (where
  // Ctrl is a modifier for everything) fall back to.
  crouch: [{ device: 'key', code: 'ControlLeft' }, { device: 'key', code: 'KeyC' }, { device: 'pad', code: PAD.B }],
  sprint: [{ device: 'key', code: 'ShiftLeft' }, { device: 'pad', code: PAD.L3 }],
  interact: [{ device: 'key', code: 'KeyE' }, { device: 'pad', code: PAD.X }],
  holster: [{ device: 'key', code: 'KeyQ' }, { device: 'pad', code: PAD.Y }],
  // F is the LIGHTS key everywhere (gun flashlight, headlights); the toss moved
  // to G when the flashlight claimed F — throwing your only weapon is too
  // costly an action to share a key with a toggle you will spam.
  lights: [{ device: 'key', code: 'KeyF' }, { device: 'pad', code: PAD.DLEFT }],
  // R and X — the genre's two, and both were taken (see the action table).
  reload: [{ device: 'key', code: 'KeyR' }, { device: 'pad', code: PAD.X }],
  throwItem: [{ device: 'key', code: 'KeyG' }, { device: 'pad', code: PAD.DRIGHT }],
  emote: [{ device: 'key', code: 'KeyV' }, { device: 'pad', code: PAD.DUP }],
  reachIn: [{ device: 'pad', code: PAD.RB }],
  reachOut: [{ device: 'pad', code: PAD.LB }],

  // Items. The digits are the desktop convention for "give me that one". They
  // were spent on the dev tool switcher until ADR 0021 moved it behind the
  // build context, and they are unconditionally the items' now that there is
  // no build mode at all (ADR 0076).
  slot1: [{ device: 'key', code: 'Digit1' }],
  slot2: [{ device: 'key', code: 'Digit2' }],
  slot3: [{ device: 'key', code: 'Digit3' }],
  // D-Down is the one input a stock pad has free during play.
  slotNext: [{ device: 'pad', code: PAD.DDOWN }],
  // R3 is the pad's LAST free input during play, and the objection that keeps
  // `cameraFraming` off it does not apply: framing is pressed constantly and
  // mid-fight, where a drop is deliberate and rare. The long press covers the
  // rest — an accidental stick click does nothing at all.
  //
  // `R` is the keyboard half and is on loan: it is the reload key everywhere,
  // and this game auto-reloads only because no reload verb exists yet. The day
  // one does, R is its key and the drop moves — say so out loud rather than
  // discovering it in a conflict warning.
  dropItem: [{ device: 'key', code: 'KeyR' }, { device: 'pad', code: PAD.R3 }],

  // Driving. RT/LT accelerate and brake because a trigger is the only analog
  // pedal a pad has, and a digital throttle is the loudest tell that a game
  // was built for a keyboard. Steering is the stick's X ONLY — sharing one
  // stick between throttle and steering is what made pad driving unusable.
  throttle: [{ device: 'key', code: 'KeyW' }, { device: 'pad', code: PAD.RT }],
  brake: [{ device: 'key', code: 'KeyS' }, { device: 'pad', code: PAD.LT }],
  steerLeft: [{ device: 'key', code: 'KeyA' }, { device: 'stick', code: STICK.LX, sign: -1 }],
  steerRight: [{ device: 'key', code: 'KeyD' }, { device: 'stick', code: STICK.LX, sign: 1 }],
  handbrake: [{ device: 'key', code: 'Space' }, { device: 'pad', code: PAD.RB }],
  boost: [{ device: 'key', code: 'ShiftLeft' }, { device: 'pad', code: PAD.A }],
  horn: [{ device: 'key', code: 'KeyH' }, { device: 'pad', code: PAD.L3 }],
  headlights: [{ device: 'key', code: 'KeyF' }, { device: 'pad', code: PAD.DRIGHT }],
  exitVehicle: [{ device: 'key', code: 'KeyE' }, { device: 'pad', code: PAD.X }],
  flipUpright: [{ device: 'key', code: 'KeyX' }, { device: 'pad', code: PAD.DUP }],
  pushLeft: [{ device: 'mouse', code: 0 }, { device: 'pad', code: PAD.LB }],
  pushRight: [{ device: 'mouse', code: 2 }, { device: 'pad', code: PAD.Y }],
  lean: [{ device: 'key', code: 'ControlLeft' }, { device: 'pad', code: PAD.B }],
  // T for trailer. H used to be the unhitch key and is now the horn, which is
  // where every driving game puts one.
  unhitch: [{ device: 'key', code: 'KeyT' }, { device: 'pad', code: PAD.DDOWN }],

  menu: [{ device: 'key', code: 'Tab' }, { device: 'pad', code: PAD.MENU }],
  // Esc is NOT bound to back, and cannot usefully be: the browser takes it to
  // exit pointer lock and never delivers the key. Releasing the pointer is what
  // opens the menu anyway, so the two agree.
  back: [{ device: 'key', code: 'Backspace' }, { device: 'pad', code: PAD.B }],
  confirm: [{ device: 'key', code: 'Enter' }, { device: 'mouse', code: 0 }, { device: 'pad', code: PAD.A }],
  navUp: [{ device: 'key', code: 'ArrowUp' }, { device: 'key', code: 'KeyW' }, { device: 'pad', code: PAD.DUP }],
  navDown: [{ device: 'key', code: 'ArrowDown' }, { device: 'key', code: 'KeyS' }, { device: 'pad', code: PAD.DDOWN }],
  navLeft: [{ device: 'key', code: 'ArrowLeft' }, { device: 'key', code: 'KeyA' }, { device: 'pad', code: PAD.DLEFT }],
  navRight: [{ device: 'key', code: 'ArrowRight' }, { device: 'key', code: 'KeyD' }, { device: 'pad', code: PAD.DRIGHT }],
  tabPrev: [{ device: 'key', code: 'KeyQ' }, { device: 'pad', code: PAD.LB }],
  tabNext: [{ device: 'key', code: 'KeyE' }, { device: 'pad', code: PAD.RB }],
  devPanel: [{ device: 'key', code: 'Backquote' }],
}

/** Specs + defaults together — what `SchizoAppOptions.bindings` takes. */
export interface ControlScheme {
  readonly actions: readonly ActionSpec[]
  readonly defaults: BindingTable
}

export const STOCK_SCHEME: ControlScheme = { actions: STOCK_ACTIONS, defaults: STOCK_BINDINGS }
