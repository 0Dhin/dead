/**
 * The focus graph (ADR 0018).
 *
 * A pointer picks a control by pointing at it. **A gamepad cannot**, and
 * neither can a keyboard — both navigate by moving focus between controls, so
 * a layout that returns only a bag of rectangles is unusable on a pad no
 * matter how good it looks. That is why this lives at the bottom of the UI
 * package rather than arriving later as a feature: retrofitting a focus model
 * after the panels exist means rewriting every one of them.
 *
 * Neighbours are resolved GEOMETRICALLY rather than hand-authored. Hand-wired
 * up/down/left/right is the obvious spelling and it is a maintenance trap: it
 * is four more fields per control to keep in step with a layout that already
 * moves, and the failure it produces — one unreachable control — is invisible
 * to a mouse user and therefore never found by looking. Deriving from the
 * rectangles means the navigation cannot disagree with what is on screen.
 *
 * ── The contract, and what `focus.test.ts` asserts ───────────────────────
 *
 * For any graph with two or more enabled nodes:
 *
 *   1. `next()` never returns `null`, in any direction, from any node.
 *      You can always get somewhere; there are no dead ends.
 *   2. `next()` never returns a disabled or unknown id.
 *   3. Every enabled node is reachable from every other enabled node.
 *      Nothing can be stranded.
 *
 * (1) and (3) together are what "you can never get stuck" means, and they are
 * cheap to check exhaustively — which is the whole reason this module has no
 * canvas and no three in it.
 */

import { cx, cy, hit, type Rect } from './rect'

export type Dir = 'up' | 'down' | 'left' | 'right'

export interface FocusNode {
  readonly id: string
  readonly rect: Rect
  /**
   * Nodes sharing a group are siblings — a list, a row of tabs, a settings
   * category. Grouping only affects WRAPPING: running off the end of a group
   * returns to its other end rather than leaving it, which is what makes a
   * long settings list feel bounded instead of spilling into the tab bar.
   */
  readonly group: string
  /** Drawn, but never focusable. A disabled node is skipped entirely — it is
   *  never returned by `next`, `first`, or `at`. */
  readonly disabled?: boolean
}

/**
 * Alignment is DECISIVE, not weighted — if anything shares your row, pressing
 * right moves along that row, however far away it is.
 *
 * The first version of this scored aligned and diagonal candidates together
 * with a 4× penalty on sideways offset, and a test caught it doing the wrong
 * thing on the settings layout: from a category in the left rail, `right`
 * chose a tab 85px away and 70px UP over the control row 380px away and
 * perfectly level with it. No penalty factor fixes that in general, because
 * the two distances are unrelated — a wide panel can always out-distance the
 * penalty. Partitioning removes the tuning problem entirely.
 *
 * `PERP` then only breaks ties within a partition, where both candidates are
 * already the same kind of move.
 */
const PERP = 0.25

/** Centres closer than this on the primary axis are not "in that direction" at
 *  all. Guards against a node nominating itself through float noise when two
 *  rects share a centre line. */
const EPS = 0.5

const AXIS: Record<Dir, { primary: 'x' | 'y'; sign: 1 | -1 }> = {
  right: { primary: 'x', sign: 1 },
  left: { primary: 'x', sign: -1 },
  down: { primary: 'y', sign: 1 },
  up: { primary: 'y', sign: -1 },
}

function spansOverlap(a: Rect, b: Rect, axis: 'x' | 'y'): boolean {
  if (axis === 'x') return a.x < b.x + b.w && b.x < a.x + a.w
  return a.y < b.y + b.h && b.y < a.y + a.h
}

export class FocusGraph {
  /** Enabled nodes only, in the order they were declared. Declaration order is
   *  the tiebreak everywhere, so a layout that lists its controls top-down
   *  gets sensible behaviour for free. */
  readonly nodes: readonly FocusNode[]
  private readonly byId = new Map<string, FocusNode>()

  constructor(all: readonly FocusNode[]) {
    this.nodes = all.filter((n) => !n.disabled)
    for (const n of this.nodes) this.byId.set(n.id, n)
  }

  get size(): number {
    return this.nodes.length
  }

  has(id: string): boolean {
    return this.byId.has(id)
  }

  node(id: string): FocusNode | null {
    return this.byId.get(id) ?? null
  }

  /** Where focus starts: top-most, then left-most. Not simply the first
   *  declared, because a panel is free to declare its tab bar last. */
  first(): string | null {
    let best: FocusNode | null = null
    for (const n of this.nodes) {
      if (best === null || n.rect.y < best.rect.y || (n.rect.y === best.rect.y && n.rect.x < best.rect.x)) best = n
    }
    return best?.id ?? null
  }

  /** Nodes of a group, in declaration order — the order tab-cycling uses. */
  group(name: string): readonly FocusNode[] {
    return this.nodes.filter((n) => n.group === name)
  }

  /** The enabled node under a point, for keeping focus in step with the
   *  pointer. Later declarations win, matching paint order. */
  at(px: number, py: number): string | null {
    let found: string | null = null
    for (const n of this.nodes) if (hit(n.rect, px, py)) found = n.id
    return found
  }

  /**
   * Re-seat a focus id against this graph — call it after any rebuild.
   *
   * A layout that changes (a tab switch, a category with new controls) can
   * delete the focused node out from under the cursor. Returning `first()`
   * would send focus to the top of the screen on every rebuild, which reads as
   * the UI fighting you; instead the nearest node by centre distance inherits
   * it, so focus stays roughly where the player left it.
   */
  reseat(id: string | null, previous?: Rect): string | null {
    if (id !== null && this.byId.has(id)) return id
    if (previous === undefined) return this.first()
    let best: FocusNode | null = null
    let bestD = Infinity
    for (const n of this.nodes) {
      const dx = cx(n.rect) - cx(previous)
      const dy = cy(n.rect) - cy(previous)
      const d = dx * dx + dy * dy
      if (d < bestD) {
        bestD = d
        best = n
      }
    }
    return best?.id ?? null
  }

  /**
   * The neighbour in `dir`, or `null` only when there is genuinely nowhere to
   * go (a graph of fewer than two enabled nodes).
   *
   * Falls back through three stages, and the fallbacks are what make the
   * no-dead-ends guarantee hold: a direct candidate, then a wrap to the far
   * end of the source's own group, then a wrap across the whole graph.
   */
  next(from: string, dir: Dir): string | null {
    const src = this.byId.get(from)
    if (!src || this.nodes.length < 2) return null
    const { primary, sign } = AXIS[dir]
    const perp = primary === 'x' ? 'y' : 'x'
    const sp = primary === 'x' ? cx(src.rect) : cy(src.rect)
    const sq = perp === 'x' ? cx(src.rect) : cy(src.rect)

    // Two candidate pools, and the aligned one wins outright if it has anyone
    // in it. Only if nothing shares the source's span does a diagonal move
    // become the answer — which is what stops `right` ever meaning "up and to
    // the right" while something sits plainly to the right.
    let aligned: FocusNode | null = null
    let alignedScore = Infinity
    let diagonal: FocusNode | null = null
    let diagonalScore = Infinity
    for (const n of this.nodes) {
      if (n.id === from) continue
      const np = primary === 'x' ? cx(n.rect) : cy(n.rect)
      const along = (np - sp) * sign
      if (along <= EPS) continue
      const nq = perp === 'x' ? cx(n.rect) : cy(n.rect)
      const score = along + Math.abs(nq - sq) * PERP
      if (spansOverlap(src.rect, n.rect, perp)) {
        if (score < alignedScore) {
          alignedScore = score
          aligned = n
        }
      } else if (score < diagonalScore) {
        diagonalScore = score
        diagonal = n
      }
    }
    const best = aligned ?? diagonal
    if (best) return best.id

    // Nothing ahead: wrap to the far end, so a stick held against an edge
    // returns to the other side instead of going dead. Within the group first
    // — a settings list should cycle itself rather than jumping to the tab bar.
    const wrapped = this.wrap(src, dir, this.group(src.group))
    if (wrapped) return wrapped
    return this.wrap(src, dir, this.nodes)
  }

  /** The node furthest OPPOSITE `dir` among `pool` — i.e. the far end to wrap
   *  to. Returns null if the pool holds nothing but the source. */
  private wrap(src: FocusNode, dir: Dir, pool: readonly FocusNode[]): string | null {
    const { primary, sign } = AXIS[dir]
    let best: FocusNode | null = null
    let bestP = Infinity
    for (const n of pool) {
      if (n.id === src.id) continue
      const np = (primary === 'x' ? cx(n.rect) : cy(n.rect)) * sign
      if (np < bestP) {
        bestP = np
        best = n
      }
    }
    return best?.id ?? null
  }
}

/** Convenience for panels that build their nodes as they lay out. */
export class FocusBuilder {
  private readonly out: FocusNode[] = []

  add(id: string, rect: Rect, group: string, disabled = false): Rect {
    this.out.push({ id, rect, group, disabled })
    return rect
  }

  build(): FocusGraph {
    return new FocusGraph(this.out)
  }
}
