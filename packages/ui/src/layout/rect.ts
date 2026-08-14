/**
 * Rectangles, in a panel's own CSS-pixel space. Pure arithmetic — no canvas,
 * no three, no DOM.
 *
 * The separation is the point, and it is not hypothetical. The ancestor's
 * console clipped twice: once when a bay grew two rows, once when a fourth
 * weapon overflowed a fixed height. Both were found by looking, at one window
 * size, after shipping. A layout that returns rectangles can be asserted to
 * fit at EVERY size in a millisecond, which is why the geometry lives apart
 * from the painting.
 *
 * The house rule inherited with it: **nothing here grows to fit its content.**
 * A surface that reflowed would move a control the player reads by position,
 * mid-fight, because a value got longer. Things that cannot fit are clipped or
 * scaled, never stacked.
 */

export interface Rect {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

export const rect = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h })

export const EMPTY: Rect = { x: 0, y: 0, w: 0, h: 0 }

/**
 * Sub-pixel slack for fit tests.
 *
 * Not a fudge — an exact comparison here produces FALSE FAILURES, which is
 * worse than none at all. Dividing a rect into n gapped rows and summing back
 * up lands on 100.00000000000001 for most n, so an exact `contains` reports an
 * overflow of one ten-trillionth of a pixel and a real layout bug is then
 * indistinguishable from float noise in the same report. A thousandth of a
 * pixel is far below anything that can be drawn and far above IEEE drift.
 */
const FIT_EPS = 1e-3

/** Is this point inside? Half-open on the far edges, so abutting rectangles
 *  never both claim the same pixel — which is what makes `overlaps` and the
 *  hit test agree. */
export function hit(r: Rect, px: number, py: number): boolean {
  return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h
}

/**
 * Do these two overlap by an amount anyone could see?
 *
 * Slack for the same reason `contains` has it, and it took a real false alarm
 * to notice the asymmetry: laying five tabs across a strip, the fourth's right
 * edge came out 1.1e-13 PAST the fifth's left edge, because `(x + 3w) + w` and
 * `x + 4w` are not the same float. A strict comparison called that an overlap
 * and failed the layout suite over a ten-trillionth of a pixel.
 */
export function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x + FIT_EPS < b.x + b.w &&
    b.x + FIT_EPS < a.x + a.w &&
    a.y + FIT_EPS < b.y + b.h &&
    b.y + FIT_EPS < a.y + a.h
  )
}

/** Is `inner` fully inside `outer`? Zero-size rects count as contained — an
 *  absent instrument is not an overflow. */
export function contains(outer: Rect, inner: Rect): boolean {
  if (inner.w === 0 && inner.h === 0) return true
  return (
    inner.x >= outer.x - FIT_EPS &&
    inner.y >= outer.y - FIT_EPS &&
    inner.x + inner.w <= outer.x + outer.w + FIT_EPS &&
    inner.y + inner.h <= outer.y + outer.h + FIT_EPS
  )
}

export const cx = (r: Rect): number => r.x + r.w / 2
export const cy = (r: Rect): number => r.y + r.h / 2

/** Shrink on every side. Never inverts: an over-inset rect collapses to a
 *  zero-size rect at its own centre rather than going negative, because a
 *  negative width silently breaks every downstream `hit` and `contains`. */
export function inset(r: Rect, dx: number, dy = dx): Rect {
  const w = Math.max(0, r.w - dx * 2)
  const h = Math.max(0, r.h - dy * 2)
  return { x: r.x + (r.w - w) / 2, y: r.y + (r.h - h) / 2, w, h }
}

/** Split `n` rows out of a rect, `gap` between each. Equal heights. */
export function rows(r: Rect, n: number, gap = 0): Rect[] {
  if (n <= 0) return []
  const h = (r.h - gap * (n - 1)) / n
  return Array.from({ length: n }, (_, i) => ({ x: r.x, y: r.y + i * (h + gap), w: r.w, h }))
}

export function cols(r: Rect, n: number, gap = 0): Rect[] {
  if (n <= 0) return []
  const w = (r.w - gap * (n - 1)) / n
  return Array.from({ length: n }, (_, i) => ({ x: r.x + i * (w + gap), y: r.y, w, h: r.h }))
}

/** Take `h` off the top; the remainder is the rest, with `gap` between. */
export function splitTop(r: Rect, h: number, gap = 0): [Rect, Rect] {
  const take = Math.min(h, r.h)
  return [
    { x: r.x, y: r.y, w: r.w, h: take },
    { x: r.x, y: r.y + take + gap, w: r.w, h: Math.max(0, r.h - take - gap) },
  ]
}

export function splitBottom(r: Rect, h: number, gap = 0): [Rect, Rect] {
  const take = Math.min(h, r.h)
  return [
    { x: r.x, y: r.y + r.h - take, w: r.w, h: take },
    { x: r.x, y: r.y, w: r.w, h: Math.max(0, r.h - take - gap) },
  ]
}

/** Take `w` off the left; the remainder is the rest. */
export function splitLeft(r: Rect, w: number, gap = 0): [Rect, Rect] {
  const take = Math.min(w, r.w)
  return [
    { x: r.x, y: r.y, w: take, h: r.h },
    { x: r.x + take + gap, y: r.y, w: Math.max(0, r.w - take - gap), h: r.h },
  ]
}

export function splitRight(r: Rect, w: number, gap = 0): [Rect, Rect] {
  const take = Math.min(w, r.w)
  return [
    { x: r.x + r.w - take, y: r.y, w: take, h: r.h },
    { x: r.x, y: r.y, w: Math.max(0, r.w - take - gap), h: r.h },
  ]
}

/** A stack of fixed-height rows down a rect, returning what is left. Used by
 *  every panel that lists things: ask for each row, keep the remainder. */
export function stack(r: Rect, heights: readonly number[], gap = 0): { rows: Rect[]; rest: Rect } {
  const out: Rect[] = []
  let cur = r
  for (const h of heights) {
    const [row, rest] = splitTop(cur, h, gap)
    out.push(row)
    cur = rest
  }
  return { rows: out, rest: cur }
}
