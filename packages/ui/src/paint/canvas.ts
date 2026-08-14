/**
 * Canvas primitives with no opinions — rules, fills, outlines, segmented
 * tracks. Everything here takes its colour as an argument, because the moment
 * this package names a colour it stops being machinery and starts being a
 * second definition of somebody's look.
 */

import type { Rect } from '../layout/rect'

/**
 * Point the context at a fresh frame at `dpr` scale.
 *
 * `setTransform` rather than `scale`, because `scale` compounds: calling it
 * once per repaint on a long-lived context grows the transform without bound
 * and the panel silently zooms out of its own texture over a few minutes.
 */
export function beginPaint(ctx: CanvasRenderingContext2D, w: number, h: number, dpr: number): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)
}

/** A crisp 1px-family line. Canvas strokes straddle the path, so an integer
 *  coordinate puts half the line in each neighbouring pixel and a hairline
 *  comes out as two grey rows. Offsetting odd widths by half a pixel is what
 *  keeps a 1px rule looking like a rule. */
export function line(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: string,
  width = 1,
): void {
  const off = width % 2 === 1 ? 0.5 : 0
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.beginPath()
  ctx.moveTo(Math.round(x0) + (y0 === y1 ? 0 : off), Math.round(y0) + (x0 === x1 ? 0 : off))
  ctx.lineTo(Math.round(x1) + (y0 === y1 ? 0 : off), Math.round(y1) + (x0 === x1 ? 0 : off))
  ctx.stroke()
}

/** A horizontal rule across a rect's top edge — the design's rank device. */
export function ruleTop(ctx: CanvasRenderingContext2D, r: Rect, color: string, width = 1): void {
  line(ctx, r.x, r.y, r.x + r.w, r.y, color, width)
}

/** A vertical rule down a rect's leading edge — the selected marker. */
export function ruleLeft(ctx: CanvasRenderingContext2D, r: Rect, color: string, width = 2): void {
  line(ctx, r.x, r.y, r.x, r.y + r.h, color, width)
}

export function fill(ctx: CanvasRenderingContext2D, r: Rect, color: string): void {
  ctx.fillStyle = color
  ctx.fillRect(r.x, r.y, r.w, r.h)
}

/** An inset outline — the focus ring. Inset rather than centred on the edge so
 *  it never bleeds into a neighbouring row, which at 1px is the difference
 *  between "focused" and "two rows are focused". */
export function outline(ctx: CanvasRenderingContext2D, r: Rect, color: string, width = 1, pad = 2): void {
  const o = width / 2
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.strokeRect(r.x + pad + o, r.y + pad + o, Math.max(0, r.w - pad * 2 - width), Math.max(0, r.h - pad * 2 - width))
}

/**
 * A segmented track — `filled` of `cells` lit.
 *
 * Segmented rather than continuous because a quantised readout is COUNTED at a
 * glance where a continuous bar has to be estimated, and under pressure
 * counting is the faster read. It is also the one instrument shape that
 * survives being small.
 */
export function segments(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  cells: number,
  filled: number,
  on: string,
  off: string,
  gap = 2,
): void {
  if (cells <= 0) return
  const w = (r.w - gap * (cells - 1)) / cells
  for (let i = 0; i < cells; i++) {
    ctx.fillStyle = i < filled ? on : off
    ctx.fillRect(r.x + i * (w + gap), r.y, w, r.h)
  }
}

/**
 * A partial segmented track, where the LAST lit cell carries the fraction.
 *
 * `segments` alone quantises health to whole cells, so ten points of damage on
 * a ten-cell bar is invisible until it crosses a boundary and then jumps. The
 * trailing partial keeps the readout honest without giving up the count.
 */
export function segmentsFractional(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  cells: number,
  frac: number,
  on: string,
  off: string,
  gap = 2,
): void {
  if (cells <= 0) return
  const clamped = Math.max(0, Math.min(1, frac))
  const w = (r.w - gap * (cells - 1)) / cells
  const exact = clamped * cells
  for (let i = 0; i < cells; i++) {
    const x = r.x + i * (w + gap)
    ctx.fillStyle = off
    ctx.fillRect(x, r.y, w, r.h)
    const part = Math.max(0, Math.min(1, exact - i))
    if (part > 0) {
      ctx.fillStyle = on
      ctx.fillRect(x, r.y, w * part, r.h)
    }
  }
}
