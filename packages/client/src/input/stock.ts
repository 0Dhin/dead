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

/** `Gamepad.buttons` indices under the standard mapping. */
const PAD = {
  A: 0, B: 1, X: 2, Y: 3,
  LB: 4, RB: 5, LT: 6, RT: 7,
  VIEW: 8, MENU: 9, L3: 10, R3: 11,
  DUP: 12, DDOWN: 13, DLEFT: 14, DRIGHT: 15,
} as const

const PLAY = ['gameplay', 'vehicle'] as const

export const STOCK_ACTIONS: readonly ActionSpec[] = [
  // --- movement. No bit: the wish vector is `InputFrame.move`, not a button.
  { id: 'moveForward', label: 'Move forward', contexts: PLAY, mode: 'hold' },
  { id: 'moveBack', label: 'Move back', contexts: PLAY, mode: 'hold' },
  { id: 'moveLeft', label: 'Move left', contexts: PLAY, mode: 'hold' },
  { id: 'moveRight', label: 'Move right', contexts: PLAY, mode: 'hold' },

  // --- the sim verbs. Every one of these carries a bit and nothing else does.
  { id: 'fire', label: 'Fire / grab', bit: Buttons.GRAB, contexts: PLAY, mode: 'hold' },
  { id: 'aim', label: 'Aim', bit: Buttons.AIM, contexts: PLAY, mode: 'hold' },
  // Jump also drives the fly-ascend and crouch the fly-descend, which is why
  // `move[1]` is derived from these two rather than from a second pair of
  // actions bound to the same keys — a duplicate pair would show up in the
  // rebinding screen as a permanent self-conflict.
  { id: 'jump', label: 'Jump / ascend', bit: Buttons.JUMP, contexts: PLAY, mode: 'hold' },
  { id: 'crouch', label: 'Crouch / descend', bit: Buttons.CROUCH, contexts: PLAY, mode: 'hold' },
  { id: 'sprint', label: 'Sprint / boost', bit: Buttons.BOOST, contexts: PLAY, mode: 'hold' },
  { id: 'interact', label: 'Interact', bit: Buttons.INTERACT, contexts: PLAY, mode: 'hold' },
  { id: 'holster', label: 'Holster', bit: Buttons.HOLSTER, contexts: PLAY, mode: 'hold' },
  { id: 'lights', label: 'Lights', bit: Buttons.LIGHT, contexts: PLAY, mode: 'hold' },
  { id: 'throwItem', label: 'Throw', bit: Buttons.THROW, contexts: PLAY, mode: 'hold' },
  { id: 'emote', label: 'Emote', bit: Buttons.EMOTE, contexts: PLAY, mode: 'hold' },
  { id: 'flyToggle', label: 'Fly (dev)', bit: Buttons.FLY_TOGGLE, contexts: PLAY, mode: 'hold', fixed: true },

  // --- UI. No bit, so no path into the sim, so no way for a menu press to
  //     reach the pawn however it is bound.
  { id: 'menu', label: 'Menu', contexts: ['gameplay', 'vehicle', 'menu'], mode: 'tap' },
  { id: 'back', label: 'Back', contexts: ['menu'], mode: 'tap' },
  { id: 'confirm', label: 'Confirm', contexts: ['menu'], mode: 'tap' },
  { id: 'navUp', label: 'Navigate up', contexts: ['menu'], mode: 'repeat', fixed: true },
  { id: 'navDown', label: 'Navigate down', contexts: ['menu'], mode: 'repeat', fixed: true },
  { id: 'navLeft', label: 'Navigate left', contexts: ['menu'], mode: 'repeat', fixed: true },
  { id: 'navRight', label: 'Navigate right', contexts: ['menu'], mode: 'repeat', fixed: true },
  { id: 'tabPrev', label: 'Previous tab', contexts: ['menu'], mode: 'tap' },
  { id: 'tabNext', label: 'Next tab', contexts: ['menu'], mode: 'tap' },
  { id: 'devPanel', label: 'Dev panel', contexts: ['gameplay', 'vehicle', 'menu'], mode: 'tap', fixed: true },
]

export const STOCK_BINDINGS: BindingTable = {
  moveForward: [{ device: 'key', code: 'KeyW' }],
  moveBack: [{ device: 'key', code: 'KeyS' }],
  moveLeft: [{ device: 'key', code: 'KeyA' }],
  moveRight: [{ device: 'key', code: 'KeyD' }],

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
  throwItem: [{ device: 'key', code: 'KeyG' }, { device: 'pad', code: PAD.DRIGHT }],
  emote: [{ device: 'key', code: 'KeyV' }, { device: 'pad', code: PAD.DUP }],
  flyToggle: [{ device: 'key', code: 'KeyX' }],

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
