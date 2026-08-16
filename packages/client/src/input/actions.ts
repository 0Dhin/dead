/**
 * Actions and the context stack (ADR 0018, extended by ADR 0021).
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
 *
 * ── An action declares HOW it reaches the frame (ADR 0021) ────────────────
 *
 * A bit used to be the only payload an action could carry, so everything with
 * a MAGNITUDE or a VALUE became a special case somewhere else: movement was
 * hardcoded in `sample()`, reach had its own field and its own branch, and
 * verbs that fit neither (unhitch, tool select) grew back as raw `keydown`
 * handlers — the exact spelling ADR 0018 removed.
 *
 * `InputFrame` has exactly three shapes, so the vocabulary is closed at three
 * and a fourth would have to be a new frame field rather than a new idea:
 *
 *   · `bit`    → OR'd into `buttons`. A verb.
 *   · `axis`   → summed into `move[i]`. A direction with a magnitude.
 *   · `scalar` → written to `reach` or `slot`. A value.
 *
 * The pay-off is that a MODE becomes expressible: on foot `moveForward` claims
 * `move[2]`, in a vehicle `throttle` claims it, and because their contexts are
 * disjoint only one is ever live. `sample()` sums whatever is live and never
 * asks which mode it is in — there is no branch on a context name anywhere in
 * the input layer, which is what makes adding the next mode a table entry
 * instead of an `if`.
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
 *
 * `longPress` goes live only once the input has been down for
 * {@link LONG_PRESS_MS}, and it is the SAFE SECONDARY: it lets one input carry
 * an escalating pair (Q stows, holding Q puts down) without spending a second
 * button, which matters most on a pad, where there is no second button to
 * spend. The tap half of such a pair must be the recoverable one — a player
 * reaching for "put this away" who holds a beat too long should not have
 * thrown their only weapon into the dark.
 */
export type ActionMode = 'hold' | 'tap' | 'repeat' | 'longPress'

/**
 * How an action reads its input, **per device where the two must differ**
 * (ADR 0021's addendum).
 *
 * Not a convenience: it is the same fact ADR 0022 split the Controls screen
 * over. A keyboard has spare keys and a pad has none, so a verb that gets its
 * own key can be a tap there and still have to share a face button here.
 * Interact is the case — a tap on `E`, a HOLD on `X`, because `X` is also the
 * only button reload can sensibly live on and reload is the more frequent of
 * the two. Written as one mode when both devices agree, which is almost all of
 * them.
 */
export type ActionModes = ActionMode | Readonly<Record<DeviceKind, ActionMode>>

/** This action's mode on one device. */
export const modeFor = (m: ActionModes, kind: DeviceKind): ActionMode =>
  typeof m === 'string' ? m : m[kind]

/** ms an input must be held before a `longPress` action goes live. Long
 *  enough not to fire on a deliberate tap (~120 ms at the slow end), short
 *  enough that a player who means it does not think the button is broken. */
export const LONG_PRESS_MS = 320

/** An axis payload: which `move` component this action pushes, and which way.
 *  Magnitude comes from the input itself — full for a key, the real travel for
 *  a stick or a trigger. */
export interface AxisSpec {
  readonly index: 0 | 1 | 2
  readonly sign: 1 | -1
}

/** A scalar payload: an `InputFrame` field that carries a value rather than a
 *  flag. `value` is what this action writes when it fires. */
export interface ScalarSpec {
  readonly field: 'reach' | 'slot'
  readonly value: number
}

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
  /** Pushes a `move` component — the payload a bit cannot carry, because a
   *  direction has a magnitude. Analog where the device offers one (a stick,
   *  a trigger), 1 where it does not (a key). */
  readonly axis?: AxisSpec
  /** Writes an `InputFrame` scalar (`reach`, `slot`). */
  readonly scalar?: ScalarSpec
  /** Contexts this action is live in. An action live in no active context is
   *  simply not read. */
  readonly contexts: readonly string[]
  readonly mode: ActionModes
  /** Per-device display glyph, for prompts. Falls back to the bound input's
   *  own name when absent. */
  readonly glyph?: Partial<Record<DeviceKind, string>>
  /** Hidden from the rebinding screen — dev-only verbs, and the fixed menu
   *  navigation that would strand a player if they unbound it. */
  readonly fixed?: boolean
  /**
   * The actions this one deliberately shares an input with, as the ESCALATING
   * PAIR (ADR 0021): one verb on the tap, the other on the hold. Both halves
   * name each other, and exactly one of them must be the `longPress` — a pair
   * of taps on one input is a collision however it is labelled.
   *
   * A LIST because one verb can be the tap half of two different pairs on two
   * different devices: reload is the tap of `R` (drop on the hold) and of `X`
   * (interact on the hold), which is one idiom taught once and reused.
   *
   * **Declared rather than inferred, and that is the whole point.** Letting
   * `conflicts()` exempt any tap/hold overlap it happened to find made it
   * blind to real ones: `dropItem` was moved onto `B`, which the build-mode
   * toggle already owned, and the collision went unreported because one of
   * the two happened to be a hold. A pair is a design decision, so it has to
   * be written down as one.
   */
  readonly pair?: readonly string[]
}

/**
 * The context stack. Topmost wins, and an action is live if ANY active context
 * lists it — so `gameplay` verbs keep working while `vehicle` is pushed unless
 * `vehicle` shadows them by name.
 */
export class ContextStack {
  private readonly stack: string[] = ['gameplay']
  /**
   * Bumped on every push/pop, so {@link ActionMap} can tell that the set of
   * live actions changed for a reason other than the player's hands.
   *
   * That distinction is load-bearing: an action that was shadowed a moment ago
   * and is live now appears as down-and-not-previously-down, which is the
   * definition of a press EDGE — so a context switch MANUFACTURES presses out
   * of inputs that were merely still being held. Boarding a vehicle with E
   * still down fires `exitVehicle` on the first driving frame and puts you
   * straight back on the tarmac. The sim side has carried a patch for this
   * shape since seats existed (`justSeated` syncs `prevButtons` on possess);
   * the client had no equivalent because it had never had a second play
   * context to switch into.
   */
  rev = 0

  get active(): readonly string[] {
    return this.stack
  }

  push(name: string): void {
    if (this.stack.includes(name)) return
    this.stack.push(name)
    this.rev++
  }

  pop(name: string): void {
    const i = this.stack.lastIndexOf(name)
    // Never pop the base context: a stack that empties leaves the player with
    // no way to produce any input at all, and the failure looks like the game
    // having frozen.
    if (i <= 0) return
    this.stack.splice(i, 1)
    this.rev++
  }

  has(name: string): boolean {
    return this.stack.includes(name)
  }

  /**
   * Is this action live right now?
   *
   * An EXCLUSIVE context SHADOWS everything under it — while a modal screen is
   * up no sim verb fires however it is bound, and while you are driving no
   * on-foot verb does. That is the rule that stops a click on a settings toggle
   * also firing the weapon, and the one that lets RT be the trigger on foot and
   * the accelerator in a car; it is expressed as exclusivity rather than as a
   * check at each call site.
   *
   * TOPMOST wins, and it has to be searched from the top. This used to read
   * `stack.find(…)`, which answers the BOTTOM-most exclusive — indistinguishable
   * while `menu` was the only one, and wrong the moment a second arrived: with
   * `['gameplay','vehicle','menu']` it resolved against `vehicle`, so opening
   * the menu mid-drive would have left the menu unusable and the throttle live.
   */
  live(spec: ActionSpec): boolean {
    for (let i = this.stack.length - 1; i >= 0; i--) {
      const c = this.stack[i]
      if (EXCLUSIVE.has(c)) return spec.contexts.includes(c)
    }
    return spec.contexts.some((c) => this.stack.includes(c))
  }
}

/**
 * Contexts that take input EXCLUSIVELY — nothing below them is read.
 *
 * `vehicle` is one because a mode that merely ADDS verbs cannot reuse an
 * input: `conflicts()` reports any overlap in a shared context, so RT could
 * never be both fire and throttle unless driving genuinely mutes the pawn.
 * Verbs that must survive the switch (the menu, the dev panel, the camera)
 * list every context they belong to and are unaffected.
 *
 * `build` is the dev tool mode, and it is here for the same reason at a
 * smaller scale: the digit row is the desktop's natural "give me that one",
 * and the tool switcher was holding all of it during play. Building is a mode,
 * so it takes the digits by BEING one — the pawn's own verbs list `build`
 * alongside `gameplay` and keep working, and only the verbs the mode wants
 * back (the item slots) are shadowed.
 */
const EXCLUSIVE = new Set(['menu', 'vehicle', 'build'])
