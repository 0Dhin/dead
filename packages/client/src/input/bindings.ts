/**
 * The binding table: which physical input sets which action (ADR 0018).
 *
 * This replaced eleven hardcoded `if (this.keys.has('KeyF'))` lines in
 * `InputController.sample()`. What that spelling cost was not just
 * rebindability — it made a control scheme unreadable as a whole, so nothing
 * could check that every action was reachable, that two verbs had not been
 * given the same key in the same context, or that a pad could reach any of it.
 * A table can be asserted; a run of `if`s can only be read.
 *
 * The DEFAULT table is not here. Which key holsters a weapon is a game design
 * decision, so it lives in `content/ui/bindings.ts` beside the rest of the
 * game's identity; this file is the mechanism that reads one.
 */

import type { ActionSpec, DeviceKind } from './actions'
import { padLabel } from './pad-layout'

export type BindDevice = 'key' | 'mouse' | 'pad' | 'wheel'

export interface Binding {
  readonly device: BindDevice
  /**
   * `key` — a `KeyboardEvent.code` (`'KeyF'`, `'ShiftLeft'`). Physical
   * position, deliberately, not the character produced: `code` is what makes
   * WASD land under the same three fingers on an AZERTY keyboard.
   *
   * `mouse` — a button index. `pad` — a `Gamepad.buttons` index.
   * `wheel` — `-1` up / `1` down.
   *
   * There is deliberately no `padAxis`. Under the `mapping === 'standard'`
   * filter the reader requires, axes 0–3 are the two sticks and the triggers
   * are buttons 6 and 7 — so an axis binding could only ever bind a verb to a
   * stick DIRECTION, which would fire every time the player walked. It existed
   * as a case in three switches and was reachable by nothing.
   */
  readonly code: string | number
  readonly sign?: 1 | -1
}

/** Action id → the inputs that fire it. More than one is normal: a keyboard
 *  and a pad binding for the same verb live side by side. */
export type BindingTable = Readonly<Record<string, readonly Binding[]>>

/**
 * Which device an input came from.
 *
 * This exists because "the bindings for this action" is almost never the right
 * question — "the bindings for this action ON THIS DEVICE" is. A rebind row
 * shows one device's binding, a prompt draws one device's glyph, and a capture
 * replaces one device's binding while leaving the other alone. It was
 * previously an inline `['pad', 'padAxis']` array at each of those call sites,
 * which is three chances to disagree about what a device is.
 *
 * It returns {@link DeviceKind} rather than a type of its own: "which device is
 * the player holding" and "which device did this binding come from" are the
 * same two-valued question asked from opposite ends, and two names for one set
 * is a mapping to keep straight for no benefit.
 */
export const classOf = (b: Binding): DeviceKind => (b.device === 'pad' ? 'pad' : 'kbm')

const STORE_KEY = 'schizo.setting.bindings'

function sameBinding(a: Binding, b: Binding): boolean {
  return a.device === b.device && a.code === b.code && (a.sign ?? 0) === (b.sign ?? 0)
}

const KEY_NAMES: Record<string, string> = {
  Space: 'Space',
  ShiftLeft: 'L Shift',
  ShiftRight: 'R Shift',
  ControlLeft: 'L Ctrl',
  ControlRight: 'R Ctrl',
  AltLeft: 'L Alt',
  AltRight: 'R Alt',
  Escape: 'Esc',
  Enter: 'Enter',
  Tab: 'Tab',
  Backquote: '`',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
}

const MOUSE_NAMES = ['LMB', 'MMB', 'RMB', 'M4', 'M5']

/** What to print on a prompt or a rebind row. Short on purpose — these sit in
 *  fixed-width cells and the layout clips rather than reflows. */
export function bindingLabel(b: Binding): string {
  switch (b.device) {
    case 'key': {
      const code = String(b.code)
      if (KEY_NAMES[code]) return KEY_NAMES[code]
      if (code.startsWith('Key')) return code.slice(3)
      if (code.startsWith('Digit')) return code.slice(5)
      return code
    }
    case 'mouse':
      return MOUSE_NAMES[Number(b.code)] ?? `M${Number(b.code) + 1}`
    case 'pad':
      return padLabel(Number(b.code))
    case 'wheel':
      return b.sign === -1 ? 'Wheel ↑' : 'Wheel ↓'
  }
}

/**
 * The live binding set: a world's defaults, plus whatever the player changed.
 *
 * Overrides are stored SPARSELY — only actions the player actually rebound. It
 * would be simpler to persist the whole resolved table, and it would be wrong:
 * a later release that improves a default would be permanently shadowed by a
 * copy of the old one for everybody who had ever opened the controls screen.
 */
export class Bindings {
  private overrides: Record<string, Binding[]> = {}

  constructor(private readonly defaults: BindingTable) {
    this.load()
  }

  for(actionId: string): readonly Binding[] {
    return this.overrides[actionId] ?? this.defaults[actionId] ?? []
  }

  isDefault(actionId: string): boolean {
    return this.overrides[actionId] === undefined
  }

  set(actionId: string, bindings: readonly Binding[]): void {
    this.overrides[actionId] = [...bindings]
    this.save()
  }

  /**
   * Apply a captured input, replacing only what it competes with.
   *
   * The rebinding screen used to call `set(action, [captured])` — one binding,
   * wholesale — and that **silently destroyed the other device's binding**.
   * Rebinding Jump from Space to KeyJ deleted its `A` button; rebinding it on
   * the pad deleted the key. Invisible, because a rebind row shows the glyph
   * for the device you are holding, which is the device you just rebound.
   *
   * Replacing per device class is what a player means by "change this": the
   * keyboard binding for a verb and the pad binding for it are two settings
   * that happen to share a row, not one setting with two spellings.
   */
  rebind(actionId: string, captured: Binding): void {
    const cls = classOf(captured)
    const kept = this.for(actionId).filter((b) => classOf(b) !== cls)
    this.set(actionId, [...kept, captured])
  }

  reset(actionId: string): void {
    delete this.overrides[actionId]
    this.save()
  }

  resetAll(): void {
    this.overrides = {}
    this.save()
  }

  /**
   * Which OTHER actions would collide if `binding` were given to `actionId`.
   *
   * Contexts are what make this non-trivial and what make it right: two verbs
   * may share an input freely as long as they can never be live at the same
   * time, which is exactly how a sixteen-button pad covers a game with more
   * than sixteen verbs. Only an overlap in some context is a conflict.
   */
  conflicts(actionId: string, binding: Binding, specs: readonly ActionSpec[]): ActionSpec[] {
    const self = specs.find((s) => s.id === actionId)
    if (!self) return []
    const out: ActionSpec[] = []
    for (const s of specs) {
      if (s.id === actionId) continue
      if (!s.contexts.some((c) => self.contexts.includes(c))) continue
      if (this.for(s.id).some((b) => sameBinding(b, binding))) out.push(s)
    }
    return out
  }

  private load(): void {
    try {
      const raw = localStorage.getItem(STORE_KEY)
      if (raw) this.overrides = JSON.parse(raw) as Record<string, Binding[]>
    } catch {
      // A sandboxed iframe or a locked-down profile throws on access, and a
      // corrupt blob parses to nothing useful. Either way the defaults are a
      // perfectly good control scheme — losing a rebind is not worth taking
      // the input layer down for.
      this.overrides = {}
    }
  }

  private save(): void {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(this.overrides))
    } catch {
      /* no persistence available — the change still applies for this session */
    }
  }
}
