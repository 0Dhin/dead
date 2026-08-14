/**
 * Text on a canvas, with tracking that actually works.
 *
 * `ctx.letterSpacing` exists in Chromium and nowhere else reliably, and this
 * design's labels are tracked at 0.16em — wide enough that dropping it would
 * visibly change the UI's voice, and it is most of what makes a micro-cap read
 * as an instrument label rather than as small text. So tracked runs are spaced
 * per glyph here.
 *
 * Per-glyph spacing is not free — it is one `fillText` per character — so it
 * is only taken when `tracking` is actually set. Untracked text goes through
 * the fast path, which is every value, name and title on screen.
 */

export interface TextStyle {
  /** A full CSS font shorthand. Build it with the design's `font()` helper
   *  rather than by hand, or the type scale drifts one call site at a time. */
  readonly font: string
  readonly fill: string
  /** Ems. Omit for normal text. */
  readonly tracking?: number
  readonly align?: 'left' | 'center' | 'right'
  readonly baseline?: CanvasTextBaseline
}

/** Font size in px out of a CSS font shorthand — tracking is in ems and canvas
 *  gives us no other way to recover the size we just set. */
function sizeOf(font: string): number {
  const m = /(\d+(?:\.\d+)?)px/.exec(font)
  return m ? Number(m[1]) : 12
}

export function measureText(ctx: CanvasRenderingContext2D, text: string, style: TextStyle): number {
  ctx.font = style.font
  const base = ctx.measureText(text).width
  if (!style.tracking || text.length === 0) return base
  // The trailing glyph's spacing is not part of the run's width — including it
  // makes every centred tracked label sit half a space left of centre, which
  // is the kind of error that reads as "the layout is slightly wrong" and
  // never as "the text metric is wrong".
  return base + sizeOf(style.font) * style.tracking * (text.length - 1)
}

/**
 * Draw `text` at `x, y` and return the width drawn.
 *
 * `x` is the LEFT edge for `align: 'left'`, the centre for `'center'`, the
 * right edge for `'right'` — resolved here rather than handed to canvas,
 * because canvas's own `textAlign` cannot know about per-glyph tracking and
 * would misplace every tracked label.
 */
export function drawText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  style: TextStyle,
): number {
  ctx.font = style.font
  ctx.fillStyle = style.fill
  ctx.textBaseline = style.baseline ?? 'alphabetic'
  ctx.textAlign = 'left'
  const width = measureText(ctx, text, style)
  const align = style.align ?? 'left'
  let cursor = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x

  if (!style.tracking) {
    ctx.fillText(text, cursor, y)
    return width
  }
  const step = sizeOf(style.font) * style.tracking
  for (const ch of text) {
    ctx.fillText(ch, cursor, y)
    cursor += ctx.measureText(ch).width + step
  }
  return width
}

/**
 * Draw `text` clipped to `maxWidth`, ending in an ellipsis if it does not fit.
 *
 * The rule this serves is inherited and load-bearing: **nothing in this UI
 * reflows.** A panel that grew to fit a long value would move a control the
 * player reads by position — and the case is not hypothetical, because a
 * rebind row showing `ControlLeft` is four times the width of one showing `F`.
 * Over-long values clip; they never push anything.
 */
export function drawClipped(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  style: TextStyle,
): number {
  if (measureText(ctx, text, style) <= maxWidth) return drawText(ctx, text, x, y, style)
  let cut = text
  while (cut.length > 1 && measureText(ctx, `${cut}…`, style) > maxWidth) cut = cut.slice(0, -1)
  return drawText(ctx, `${cut}…`, x, y, style)
}
