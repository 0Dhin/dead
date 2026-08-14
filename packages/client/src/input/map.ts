/**
 * The action map: bindings + contexts + raw device state → what is held, what
 * was just pressed, and the `Buttons` mask for the sim (ADR 0018).
 *
 * It reads devices through the `RawInput` port rather than owning them, which
 * is what lets it be exercised without a browser: a test hands it a fake and
 * asserts a whole control scheme in a millisecond.
 */

import { Buttons } from '@schizo/engine'
import { ContextStack, type ActionSpec, type DeviceKind } from './actions'
import { bindingLabel, type Binding, type Bindings } from './bindings'
import type { GamepadReader } from './gamepad'

/** Everything the map needs to know about the physical world. */
export interface RawInput {
  key(code: string): boolean
  mouse(button: number): boolean
  /** -1 up / 1 down / 0 none, this frame. */
  wheel(): number
  pad: GamepadReader
}

export class ActionMap {
  readonly contexts = new ContextStack()
  private readonly specs: readonly ActionSpec[]
  private readonly byId = new Map<string, ActionSpec>()
  private now = new Set<string>()
  private was = new Set<string>()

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
  update(): void {
    const swap = this.was
    this.was = this.now
    this.now = swap
    this.now.clear()
    for (const s of this.specs) {
      if (!this.contexts.live(s)) continue
      if (this.isDown(s.id)) this.now.add(s.id)
    }
  }

  private isDown(id: string): boolean {
    for (const b of this.bindings.for(id)) {
      switch (b.device) {
        case 'key':
          if (this.raw.key(String(b.code))) return true
          break
        case 'mouse':
          if (this.raw.mouse(Number(b.code))) return true
          break
        case 'pad':
          if (this.raw.pad.button(Number(b.code))) return true
          break
        case 'padAxis': {
          const v = this.raw.pad.axisRaw(Number(b.code))
          if ((b.sign ?? 1) > 0 ? v > 0.5 : v < -0.5) return true
          break
        }
        case 'wheel':
          if (this.raw.wheel() === (b.sign ?? 1)) return true
          break
      }
    }
    return false
  }

  /** Held right now, and live in the current context. */
  held(id: string): boolean {
    return this.now.has(id)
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
    const wanted = kind === 'pad' ? ['pad', 'padAxis'] : ['key', 'mouse', 'wheel']
    const b = this.bindings.for(id).find((x) => wanted.includes(x.device))
    return b ? bindingLabel(b) : ''
  }

  /** The bindings for one action on one device — what a rebind row shows. */
  bindingsFor(id: string, kind: DeviceKind): readonly Binding[] {
    const wanted = kind === 'pad' ? ['pad', 'padAxis'] : ['key', 'mouse', 'wheel']
    return this.bindings.for(id).filter((b) => wanted.includes(b.device))
  }
}

/** Re-exported so a world can name bits without importing the engine barrel
 *  twice — the binding table is the one content file that needs them. */
export { Buttons }
