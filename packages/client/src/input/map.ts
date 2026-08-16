/**
 * The action map: bindings + contexts + raw device state → what is held, what
 * was just pressed, and the `Buttons` mask for the sim (ADR 0018).
 *
 * It reads devices through the `RawInput` port rather than owning them, which
 * is what lets it be exercised without a browser: a test hands it a fake and
 * asserts a whole control scheme in a millisecond.
 */

import { ContextStack, LONG_PRESS_MS, modeFor, type ActionSpec, type DeviceKind } from './actions'
import { bindingLabel, classOf, type Binding, type Bindings } from './bindings'
import type { GamepadReader } from './gamepad'

/** Everything the map needs to know about the physical world. */
export interface RawInput {
  key(code: string): boolean
  mouse(button: number): boolean
  pad: GamepadReader
}

export class ActionMap {
  readonly contexts = new ContextStack()
  private readonly specs: readonly ActionSpec[]
  private readonly byId = new Map<string, ActionSpec>()
  private now = new Set<string>()
  private was = new Set<string>()
  /** Analog strength per live action, 0..1. Held beside `now` rather than
   *  recomputed on demand because `sample()` and the UI can both read it in
   *  one frame, and a second read must not cost a second device poll. */
  private readonly strength = new Map<string, number>()
  /** ms each action's input has been physically down — the clock a
   *  `longPress` counts against. Keyed by ACTION **and DEVICE**, so two
   *  actions sharing one button each get their own, and a verb that is a tap
   *  on the keyboard and a hold on the pad counts only the hand that is
   *  actually holding it. */
  private readonly downFor = new Map<string, number>()
  /** Last `contexts.rev` seen, for the edge suppression in `update()`. */
  private ctxRev = 0

  constructor(
    specs: readonly ActionSpec[],
    readonly bindings: Bindings,
    private readonly raw: RawInput,
  ) {
    this.specs = specs
    for (const s of specs) this.byId.set(s.id, s)
  }

  get all(): readonly ActionSpec[] {
    return this.specs
  }

  /** The pad, for consumers that need an ANALOG reading rather than a verb —
   *  menu navigation wants the stick's direction and magnitude, which no
   *  boolean action can express. */
  get pad(): GamepadReader {
    return this.raw.pad
  }

  spec(id: string): ActionSpec | null {
    return this.byId.get(id) ?? null
  }

  /**
   * Latch this frame's state. Call once, before any query.
   *
   * Edges are computed here rather than at the query site because a `tap`
   * action is usually asked about by more than one consumer in a frame, and an
   * edge that is consumed by whoever asks first is a bug that only shows up
   * once a second consumer appears.
   */
  update(dtMs = 16.7): void {
    const swap = this.was
    this.was = this.now
    this.now = swap
    this.now.clear()
    this.strength.clear()
    for (const s of this.specs) {
      // PER DEVICE, because a verb may read differently on each (see
      // `ActionModes`): interact is a tap on E and a hold on X. The two are
      // gated separately and the strongest survivor wins, so a keyboard press
      // is never held to the pad's threshold or the other way round.
      //
      // `gate` is called even when the action is SHADOWED — it answers 0, and
      // the visit is what clears a long press's clock, so one released while
      // shadowed does not resume counting where it left off.
      const live = this.contexts.live(s)
      const power = Math.max(this.gate(s, 'kbm', live, dtMs), this.gate(s, 'pad', live, dtMs))
      if (power <= 0) continue
      this.now.add(s.id)
      this.strength.set(s.id, power)
    }
    // A CONTEXT SWITCH MANUFACTURES EDGES, and this is where they are put out.
    //
    // An action that was shadowed last frame and is live now reads as
    // down-and-not-previously-down, which is the definition of a press — so
    // boarding a vehicle with E still held fires `exitVehicle` on the first
    // driving frame and drops you straight back onto the tarmac. Nothing was
    // pressed; the stack moved underneath a finger that never lifted.
    //
    // So on the frame the stack changes, `was` is seeded from `now`: every
    // action that is down is treated as ALREADY down, and only a genuine
    // release-and-press produces an edge afterwards. Held state is untouched
    // — you keep driving forward if you were holding W.
    if (this.contexts.rev !== this.ctxRev) {
      this.ctxRev = this.contexts.rev
      this.was.clear()
      for (const id of this.now) this.was.add(id)
    }
  }

  /**
   * One device's contribution to this action, after that device's own mode
   * has had its say — which today means the `longPress` clock and nothing
   * else. 0 when the device is not asking, or not asking for long enough.
   */
  private gate(s: ActionSpec, kind: DeviceKind, live: boolean, dtMs: number): number {
    const power = live ? this.read(s, kind) : 0
    if (modeFor(s.mode, kind) !== 'longPress') return power
    // Only a long press keeps a clock — every other mode answers from this
    // frame alone, and timing all thirty actions to serve one would be thirty
    // map writes a frame for nothing. The clock counts the PHYSICAL hold, so a
    // press that spans a context switch is not silently restarted and one
    // released while shadowed does not resume counting.
    const key = `${s.id}:${kind}`
    const held = power > 0 ? (this.downFor.get(key) ?? 0) + dtMs : 0
    if (held > 0) this.downFor.set(key, held)
    else this.downFor.delete(key)
    return held < LONG_PRESS_MS ? 0 : power
  }

  /**
   * How hard this action is being asked for, 0..1 — the strongest of its
   * bindings on `kind`.
   *
   * One reader for both questions, because "is it down" is just "is it above
   * zero": two readers would be two chances for a boolean path and an analog
   * path to disagree about the same button, which is exactly the shape that
   * left ADS working on a mouse and dead on a pad.
   *
   * **A VERB IS STILL A BOOLEAN.** Only an `axis` action reads a trigger's
   * travel; for everything else a half-pulled trigger is genuinely not a
   * press, which is the threshold `button()` has always applied and which
   * some drivers make necessary (they only set `pressed` at the very end).
   * Firing a gun at 30 % strength means nothing; accelerating at 30 % is the
   * entire point.
   */
  private read(s: ActionSpec, kind: DeviceKind): number {
    const analog = s.axis !== undefined
    let best = 0
    for (const b of this.bindings.for(s.id)) {
      if (classOf(b) !== kind) continue
      let v = 0
      switch (b.device) {
        case 'key':
          v = this.raw.key(String(b.code)) ? 1 : 0
          break
        case 'mouse':
          v = this.raw.mouse(Number(b.code)) ? 1 : 0
          break
        case 'pad':
          v = analog ? this.raw.pad.analog(Number(b.code)) : this.raw.pad.button(Number(b.code)) ? 1 : 0
          break
        case 'stick': {
          const i = Number(b.code)
          const [x, y] = this.raw.pad.stick(i < 2 ? 0 : 1)
          // Signed, because one axis feeds two actions from opposite halves of
          // its travel: `steerLeft` takes the negative side and `steerRight`
          // the positive, and each sees nothing at all of the other's.
          const along = (i % 2 === 0 ? x : y) * (b.sign ?? 1)
          v = along > 0 ? Math.min(1, along) : 0
          break
        }
      }
      if (v > best) best = v
    }
    return best
  }

  /** Held right now, and live in the current context. */
  held(id: string): boolean {
    return this.now.has(id)
  }

  /**
   * This frame's `move` contribution from every live axis action, and the
   * whole reason a mode can redefine movement.
   *
   * Summed, not overwritten: two bindings for one direction (W and the stick)
   * are the same wish expressed twice, and opposed pairs cancel the way a
   * player expects when they hold both. The caller clamps.
   */
  axes(): [number, number, number] {
    const out: [number, number, number] = [0, 0, 0]
    for (const id of this.now) {
      const a = this.byId.get(id)?.axis
      if (a === undefined) continue
      out[a.index] += (this.strength.get(id) ?? 0) * a.sign
    }
    return out
  }

  /**
   * This frame's value for an `InputFrame` scalar, or 0 if nothing asked.
   *
   * Last live writer wins, and in practice there is never more than one: two
   * slot requests in one frame means two slot keys pressed on one frame, where
   * either answer is equally defensible and neither is wrong.
   */
  scalar(field: 'reach' | 'slot'): number {
    let out = 0
    for (const id of this.now) {
      const sc = this.byId.get(id)?.scalar
      if (sc?.field === field) out = sc.value
    }
    return out
  }

  /** Went down this frame — the edge a `tap` action wants. */
  pressed(id: string): boolean {
    return this.now.has(id) && !this.was.has(id)
  }

  released(id: string): boolean {
    return !this.now.has(id) && this.was.has(id)
  }

  /**
   * The `Buttons` mask for the sim.
   *
   * Only actions that declare a bit contribute, so a UI action has no path
   * here however it is bound — which is the enforcement behind "opening the
   * menu must not make you jump".
   *
   * Both modes contribute while HELD, including `tap`. That is not an
   * oversight: the wire carries a level, not an event, and the sim's own
   * scripts edge-detect the bits they treat as toggles (`LIGHT`, `HOLSTER`).
   * Sending a single-frame pulse instead would be lost the moment a packet
   * dropped.
   */
  bits(): number {
    let b = 0
    for (const id of this.now) {
      const bit = this.byId.get(id)?.bit
      if (bit !== undefined) b |= bit
    }
    return b
  }

  /** What to print in a prompt for this action on the active device. */
  glyph(id: string, kind: DeviceKind): string {
    const spec = this.byId.get(id)
    if (!spec) return ''
    const explicit = spec.glyph?.[kind]
    if (explicit) return explicit
    const b = this.bindingsFor(id, kind)[0]
    if (!b) return ''
    // A HOLD IS PART OF THE INPUT, not of the label. Two verbs may share one
    // button as an escalating pair (ADR 0021) — X reloads on a tap and
    // interacts on a hold — and a row or a prompt printing bare "X" for both
    // would be describing a collision rather than a pair. It also keeps the
    // uniqueness rule honest: the two glyphs genuinely differ, because the
    // two inputs genuinely do.
    return modeFor(spec.mode, kind) === 'longPress' ? `${bindingLabel(b)} hold` : bindingLabel(b)
  }

  /** The bindings for one action on one device — what a rebind row shows. */
  bindingsFor(id: string, kind: DeviceKind): readonly Binding[] {
    return this.bindings.for(id).filter((b) => classOf(b) === kind)
  }
}

