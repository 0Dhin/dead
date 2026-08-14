/**
 * Actions and the context stack (ADR 0018).
 *
 * ── Two action domains, and they must never mix ───────────────────────────
 *
 * **Sim actions** carry a `bit` and resolve into `InputFrame.buttons`, which
 * is the ONLY channel from a player into the simulation. The engine carries
 * those bits opaquely — it never branches on a verb — so what a bit means is
 * the world's business and what sets it is this file's.
 *
 * **UI actions** carry no bit and never reach the sim. Opening the menu must
 * not also make the pawn jump, and the only robust way to guarantee that is
 * for the action to have nowhere to go.
 *
 * That split is also what makes rebinding SAFE. A binding decides which device
 * input sets which bit, and nothing else; the sim sees the same eleven bits
 * whatever the player's layout is. Rebinding is therefore outside the
 * determinism domain entirely — two players with completely different key maps
 * produce bit-identical simulations, and no binding change can ever require a
 * CONTENT re-stamp.
 *
 * ── Contexts, and why Q can mean two things ───────────────────────────────
 *
 * dead has more verbs than a gamepad has buttons, which is not a problem to
 * solve with chords — a pad has no modifiers, so any scheme that needs one is
 * keyboard-only by construction. It is solved with a CONTEXT STACK: bindings
 * resolve against the topmost context that declares the action, so `Q`
 * holsters while playing and cycles tabs while in the menu, and `B` crouches
 * on a pad and backs out of a screen, without either being a special case.
 */

/** A device class. The active one decides which glyph a prompt shows — a
 *  player holding a pad should never be told to press E. */
export type DeviceKind = 'kbm' | 'pad'

/**
 * How an action reads its input.
 *
 * `hold` is live while the input is down — movement, aim, fire. `tap` fires on
 * the press EDGE only, which is what a toggle needs: a latch driven by a held
 * key toggles once per frame instead of once per press. `repeat` fires on the
 * edge and then again on a timer, which is menu navigation and nothing else.
 */
export type ActionMode = 'hold' | 'tap' | 'repeat'

export interface ActionSpec {
  readonly id: string
  /** What the settings screen calls it. */
  readonly label: string
  /**
   * The `Buttons` bit this sets, for a SIM action. Omit for a UI action —
   * and omitting it is the enforcement, not a convention: an action with no
   * bit has no path into `InputFrame`.
   */
  readonly bit?: number
  /** Contexts this action is live in. An action live in no active context is
   *  simply not read. */
  readonly contexts: readonly string[]
  readonly mode: ActionMode
  /** Per-device display glyph, for prompts. Falls back to the bound input's
   *  own name when absent. */
  readonly glyph?: Partial<Record<DeviceKind, string>>
  /** Hidden from the rebinding screen — dev-only verbs, and the fixed menu
   *  navigation that would strand a player if they unbound it. */
  readonly fixed?: boolean
}

/**
 * The context stack. Topmost wins, and an action is live if ANY active context
 * lists it — so `gameplay` verbs keep working while `vehicle` is pushed unless
 * `vehicle` shadows them by name.
 */
export class ContextStack {
  private readonly stack: string[] = ['gameplay']

  get active(): readonly string[] {
    return this.stack
  }

  get top(): string {
    return this.stack[this.stack.length - 1]
  }

  push(name: string): void {
    if (!this.stack.includes(name)) this.stack.push(name)
  }

  pop(name: string): void {
    const i = this.stack.lastIndexOf(name)
    // Never pop the base context: a stack that empties leaves the player with
    // no way to produce any input at all, and the failure looks like the game
    // having frozen.
    if (i > 0) this.stack.splice(i, 1)
  }

  has(name: string): boolean {
    return this.stack.includes(name)
  }

  /**
   * Is this action live right now?
   *
   * A `menu` context SHADOWS `gameplay` — while a modal screen is up, no sim
   * verb fires however it is bound. That is the rule that stops a click on a
   * settings toggle also firing the weapon, and it is expressed as exclusivity
   * rather than as a check at each call site.
   */
  live(spec: ActionSpec): boolean {
    const modal = this.stack.find((c) => EXCLUSIVE.has(c))
    if (modal !== undefined) return spec.contexts.includes(modal)
    return spec.contexts.some((c) => this.stack.includes(c))
  }
}

/** Contexts that take input EXCLUSIVELY — nothing below them is read. */
const EXCLUSIVE = new Set(['menu'])
