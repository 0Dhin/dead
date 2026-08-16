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

import { modeFor, type ActionSpec, type DeviceKind } from './actions'
import { padLabel } from './pad-layout'

export type BindDevice = 'key' | 'mouse' | 'pad' | 'stick'

export interface Binding {
  readonly device: BindDevice
  /**
   * `key` — a `KeyboardEvent.code` (`'KeyF'`, `'ShiftLeft'`). Physical
   * position, deliberately, not the character produced: `code` is what makes
   * WASD land under the same three fingers on an AZERTY keyboard.
   *
   * `mouse` — a button index. `pad` — a `Gamepad.buttons` index.
   *
   * There is deliberately no `wheel`. It existed, nothing ever bound it, and
   * it could not be made to work: the wheel and a held button want different
   * MAGNITUDES for the same verb (a wheel click IS one step; a held button has
   * to travel at a rate you can watch), and a rate belongs to the action, not
   * to a binding a player can rewrite. So the wheel keeps the direct path it
   * has always had in `sample()` — it is an accumulator drained per frame
   * rather than a state to sample — and the unreachable case is gone, the same
   * call already made for `padAxis`.
   *
   * `stick` — an axis index 0–3 (0/1 left X/Y, 2/3 right X/Y), read through
   * `GamepadReader.stick()` so the RADIAL deadzone and the response curve
   * survive; a raw per-axis read would carve a square hole out of a round
   * stick, which is the trap `stick()` documents at length.
   *
   * A `stick` binding is legal ONLY on an action that carries an `axis`
   * payload, and that restriction is the whole reason it can exist. There was
   * a `padAxis` device once and it was removed as unreachable, correctly: on a
   * VERB it could only bind a stick direction, so walking forward would fire
   * it. On an axis action a stick direction is precisely the intent — which is
   * the same door, opened for the one case that was never the objection.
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
export const classOf = (b: Binding): DeviceKind =>
  b.device === 'pad' || b.device === 'stick' ? 'pad' : 'kbm'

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
    case 'stick':
      return stickLabel(Number(b.code), b.sign ?? 1)
  }
}

/**
 * What a stick binding prints — the stick, and WHICH WAY.
 *
 * The direction is not decoration: an axis feeds two actions from opposite
 * halves of its travel, so "Move forward" and "Move back" both sit on the left
 * stick's Y and a label naming only the axis prints the same glyph on both
 * rows. The player is then looking at two controls that claim the same input,
 * which is exactly the confusion the per-mode grouping exists to remove
 * elsewhere.
 *
 * Y is negative-up, as the standard mapping reports it.
 */
const stickLabel = (code: number, sign: 1 | -1): string => {
  const stick = code < 2 ? 'L Stick' : 'R Stick'
  const arrow = code % 2 === 0 ? (sign < 0 ? '←' : '→') : sign < 0 ? '↑' : '↓'
  return code >= 0 && code < 4 ? `${stick} ${arrow}` : `Axis ${code}`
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
    // A STICK binding always survives, and this is not a special case so much
    // as the general rule stated properly: a capture replaces what that
    // capture could itself have produced. `PadCapture` scans buttons and can
    // never yield a stick, so letting a captured button clear one is a ONE-WAY
    // door — rebinding "Move forward" to a face button would delete the left
    // stick from movement with no way to put it back short of Reset, and the
    // player's actual intent ("also this button") is the opposite.
    const kept = this.for(actionId).filter((b) => classOf(b) !== cls || b.device === 'stick')
    // Captured FIRST, because a prompt draws `bindingsFor(id, device)[0]` — put
    // it last and a player who rebinds Move forward onto a button watches the
    // row keep showing the stick it kept, which reads as the rebind having
    // been ignored.
    this.set(actionId, [captured, ...kept])
  }

  reset(actionId: string): void {
    delete this.overrides[actionId]
    this.save()
  }

  /**
   * Put ONE device's bindings back to the defaults, leaving the other alone.
   *
   * The settings screen shows a page per device, and a single global "restore
   * controls" on both of them would be two rows doing the same thing — which
   * is exactly the confusion the split exists to remove. A player on the
   * Gamepad page means their pad.
   *
   * Built by rewriting each override rather than deleting it: an override
   * holds both devices' bindings for one action, so restoring half of it means
   * keeping the other half and taking this half from the defaults. An action
   * whose override ends up matching the default is dropped entirely, which is
   * what keeps `isDefault` honest and the stored blob sparse.
   */
  resetDevice(kind: DeviceKind): void {
    for (const [actionId, list] of Object.entries(this.overrides)) {
      const kept = list.filter((b) => classOf(b) !== kind)
      const restored = (this.defaults[actionId] ?? []).filter((b) => classOf(b) === kind)
      const next = [...kept, ...restored]
      const def = this.defaults[actionId] ?? []
      const same = next.length === def.length && next.every((b) => def.some((d) => sameBinding(d, b)))
      if (same) delete this.overrides[actionId]
      else this.overrides[actionId] = next
    }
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
    const kind = classOf(binding)
    const out: ActionSpec[] = []
    for (const s of specs) {
      if (s.id === actionId) continue
      if (!s.contexts.some((c) => self.contexts.includes(c))) continue
      // A DECLARED ESCALATING PAIR IS NOT A CLASH (ADR 0021): one verb on the
      // tap and another on the hold is exactly what lets a pad with no spare
      // button carry two, and the idiom was designed here and then reported
      // as a collision by this function, which never looked at `mode`.
      //
      // BOTH halves must name each other (`ActionSpec.pair`) and exactly one
      // must be the hold ON THIS DEVICE — a verb can be a tap on one and a
      // hold on the other, and two taps on one input is a real collision
      // however the rows are labelled. Exempting any tap/hold overlap instead
      // of a declared one is what let `dropItem` land silently on the build
      // key; the declaration is what makes an accident stay an accident.
      const paired = (self.pair?.includes(s.id) ?? false) && (s.pair?.includes(self.id) ?? false)
      const holdSelf = modeFor(self.mode, kind) === 'longPress'
      const holdOther = modeFor(s.mode, kind) === 'longPress'
      if (paired && holdSelf !== holdOther) continue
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
