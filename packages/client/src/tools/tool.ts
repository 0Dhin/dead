import type { Q4, SimWorld, SpawnParams, V3 } from '@schizo/engine'

/**
 * The tool slot of the composition API. A tool is a small object the
 * controller routes pointer-locked input to; every world-mutating action is
 * an ordered op through `ToolActions` (the hub online, the local sequencer
 * offline) — tools never touch physics directly.
 *
 * The framework ships grab/place/delete. `joint`/`freeze` stay on the actions
 * surface even though no stock tool emits them: the engine ops are generic
 * and tested, so a world can add a weld/hinge/freeze tool with zero framework
 * changes.
 */

export type ExternalRef = { ent: number; part: string }

export interface ToolActions {
  spawn(def: string, pos: V3, rot: Q4, params?: SpawnParams): void
  despawn(id: number): void
  joint(kind: 'fixed' | 'revolute' | 'spherical', a: ExternalRef, b: ExternalRef, anchorA: V3, anchorB: V3, axis?: V3): void
  freeze(id: number, on: boolean): void
}

export interface Tool {
  /** Stable identifier; the app routes special-cases by it ('grab'). */
  id: string
  /** Status-line name. */
  label: string
  /** Extra status text while active (palette selection, usage hint). */
  status?(): string | null
  onSelect?(): void
  onDeselect?(): void
  /** Primary click with the current aim ray. */
  onClick?(world: SimWorld, origin: V3, dir: V3, playerId: number, actions: ToolActions): void
  /** Wheel input; return true when consumed (else it falls through to zoom). */
  onWheel?(dir: number): boolean
  /** Non-digit key while active; return true when consumed. */
  onKey?(code: string): boolean
  /** Per-frame update with the current aim ray (ghost previews). */
  frame?(world: SimWorld, origin: V3, dir: V3, playerId: number): void
  dispose?(): void
}

/** Digit-key tool switching + input routing to the active tool. Tool order
 *  IS the key order: Digit1 selects tools[0], and so on. */
export class ToolController {
  private idx = 0

  constructor(readonly tools: Tool[]) {
    if (tools.length === 0) throw new Error('ToolController needs at least one tool')
    this.tools[0].onSelect?.()
  }

  get active(): Tool {
    return this.tools[this.idx]
  }

  get activeId(): string {
    return this.active.id
  }

  select(idx: number): void {
    if (idx < 0 || idx >= this.tools.length || idx === this.idx) return
    this.active.onDeselect?.()
    this.idx = idx
    this.active.onSelect?.()
  }

  /** Returns true if the key was consumed. */
  handleKey(code: string): boolean {
    if (code.startsWith('Digit')) {
      const n = Number(code.slice(5))
      if (n >= 1 && n <= this.tools.length) {
        this.select(n - 1)
        return true
      }
    }
    return this.active.onKey?.(code) ?? false
  }

  /** Returns true if the wheel was consumed. */
  handleWheel(dir: number): boolean {
    return this.active.onWheel?.(dir) ?? false
  }

  click(world: SimWorld, origin: V3, dir: V3, playerId: number, actions: ToolActions): void {
    this.active.onClick?.(world, origin, dir, playerId, actions)
  }

  frame(world: SimWorld, origin: V3, dir: V3, playerId: number): void {
    this.active.frame?.(world, origin, dir, playerId)
  }

  statusLine(): string {
    const line = this.tools
      .map((t, i) => (i === this.idx ? `[${i + 1} ${t.label}]` : `${i + 1} ${t.label}`))
      .join(' · ')
    const extra = this.active.status?.()
    return extra ? `${line}  —  ${extra}` : line
  }

  dispose(): void {
    for (const t of this.tools) t.dispose?.()
  }
}
