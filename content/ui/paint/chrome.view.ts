/**
 * COLD LIGHT's vocabulary, as canvas draws.
 *
 * Everything a panel paints goes through here, and that is the point: the
 * design's rules — three ink tiers, three rule ranks, tracked micro-caps,
 * state as weight rather than colour — are enforced by there being no other
 * way to draw. A panel that reached for `ctx.fillStyle` directly would be
 * inventing a fifth state.
 *
 * `@schizo/ui` supplies the primitives (a line, a segmented track, a tracked
 * run); this file supplies the LOOK. The package never names a colour.
 */

import { drawClipped, drawText, line, outline, ruleTop, segmentsFractional, type Rect } from '@schizo/ui'
import {
  font,
  INK,
  INK_DIM,
  INK_FAINT,
  RAIL,
  RULE,
  SPACE,
  STATE,
  TRACKING,
  TRACKING_DISPLAY,
  FONT_UI,
  TYPE,
  WEIGHT,
  type StateName,
} from '../tokens.view'

export type Rank = 'section' | 'group' | 'row'

/** A rule of the given rank across a rect's top edge. Rank IS the hierarchy —
 *  see tokens.ts. */
export function rule(ctx: CanvasRenderingContext2D, r: Rect, rank: Rank): void {
  const spec = RULE[rank]
  ruleTop(ctx, r, spec.color, spec.width)
}

/**
 * A tracked micro-cap label. The single most characteristic mark in this UI,
 * and the one with the tightest constraints: uppercase, never a sentence, and
 * never larger than `TYPE.label` — past ~14px tracked caps stop reading as
 * technical and start reading as stretched.
 */
export function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tone: string = INK_DIM,
  align: 'left' | 'center' | 'right' = 'left',
): number {
  return drawText(ctx, text.toUpperCase(), x, y, {
    font: font('label', 'strong'),
    fill: tone,
    tracking: TRACKING,
    align,
    baseline: 'alphabetic',
  })
}

/** A live number. Mono and tabular, so it does not jitter as it changes. */
export function value(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tone: string = INK,
  align: 'left' | 'center' | 'right' = 'left',
): number {
  return drawText(ctx, text, x, y, { font: font('value', 'medium', true), fill: tone, align })
}

/** The one numeral read without looking for it. */
export function hero(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tone: string = INK,
  align: 'left' | 'center' | 'right' = 'right',
): number {
  return drawText(ctx, text, x, y, { font: font('hero', 'medium', true), fill: tone, align })
}

/**
 * A number one tier below `hero`.
 *
 * Health uses this and the magazine uses `hero`, deliberately: there is
 * exactly ONE numeral on screen at the top of the scale, and spending that
 * weight twice would flatten the hierarchy the scale exists to create. Health
 * already has the segmented meter doing its fast read; the magazine has
 * nothing else.
 */
export function bigValue(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  tone: string = INK,
  align: 'left' | 'center' | 'right' = 'left',
): number {
  return drawText(ctx, text, x, y, { font: font('title', 'strong', true), fill: tone, align })
}

/** A name or a control's title — the voice, at reading size. Clipped, never
 *  reflowed: a long value must not move a control the player reads by
 *  position. */
export function name(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  state: StateName = 'available',
): number {
  const s = STATE[state]
  return drawClipped(ctx, text, x, y, maxWidth, { font: font('name', s.weight), fill: s.ink })
}

export function title(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, tone = INK): number {
  return drawText(ctx, text, x, y, { font: font('title', 'strong'), fill: tone })
}

/**
 * THE WORDMARK — light, wide-tracked caps at display size, and the only mark
 * drawn at that size (ADR 0119). `size` is the live size (the title shrinks
 * it on a short screen) and defaults to the token; the tracking is the boot
 * screen's, so the mark the document draws before any script runs and the
 * one the scene draws after are the same word.
 */
export function wordmark(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number = TYPE.display,
  tone: string = INK,
): number {
  return drawText(ctx, text.toUpperCase(), x, y, {
    font: `${WEIGHT.light} ${size}px ${FONT_UI}`,
    fill: tone,
    tracking: TRACKING_DISPLAY,
    baseline: 'alphabetic',
  })
}

/**
 * A row label at TITLE size — for a list read standing still with nothing
 * else on screen (the title's Play / Settings / Account), where `name`'s
 * reading size is a footnote. The same four states as `name`, so the row
 * vocabulary is one vocabulary at two sizes rather than two.
 */
export function menuItem(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  state: StateName = 'available',
): number {
  const s = STATE[state]
  return drawClipped(ctx, text, x, y, maxWidth, { font: font('title', s.weight), fill: s.ink })
}

/**
 * A section head: its rule, then its label sitting under it.
 *
 * This is the device that replaced the corner ticks. A tick is decoration
 * beside the hierarchy; a labelled rule whose weight encodes its level IS the
 * hierarchy, and it costs one line instead of four corners.
 *
 * Returns the y the section's content may start at.
 */
export function sectionHead(ctx: CanvasRenderingContext2D, r: Rect, text: string, rank: Rank = 'section'): number {
  rule(ctx, r, rank)
  label(ctx, text, r.x, r.y + SPACE.s3 + 3, rank === 'section' ? INK_DIM : INK_FAINT)
  return r.y + SPACE.s3 + SPACE.s2 + 3
}

/**
 * A selectable row. The whole state vocabulary lives here so no call site can
 * invent another one:
 *
 * - **selected** — ink at 700, plus a 2px full-ink bar on the leading edge.
 * - **focused** — a 1px inset outline. Distinct from selected, because a pad
 *   user needs both at once: which row the cursor is on, and which value is
 *   currently in force.
 * - **available** / **inactive** — ink tier and weight, nothing else.
 */
export function row(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  opts: { selected?: boolean; focused?: boolean; disabled?: boolean },
): StateName {
  if (opts.focused) {
    ctx.fillStyle = RAIL
    ctx.fillRect(r.x, r.y, r.w, r.h)
    outline(ctx, r, INK, 1, 0)
  }
  if (opts.selected) line(ctx, r.x, r.y, r.x, r.y + r.h, INK, 2)
  return opts.disabled ? 'inactive' : opts.selected ? 'selected' : opts.focused ? 'focused' : 'available'
}

/**
 * THE PROMPT STRIP — a footer of `KEY verb` pairs, resolved for the device in
 * the player's hands: `ENTER Select   BACKSPACE Close   Q Prev   E Next`.
 *
 * One painter for the shell's footer and the title's (ADR 0122). They were two
 * near-copies that had already drifted — one set the verb in tracked caps, the
 * other in plain text — and a footer is the one strip a player reads on EVERY
 * screen, so it has to be one voice. `glyph` resolves an action to its device
 * glyph and returns '' for one the device cannot perform, which drops the pair
 * rather than printing a verb with no key.
 */
export function promptStrip(
  ctx: CanvasRenderingContext2D,
  r: Rect,
  prompts: ReadonlyArray<readonly [action: string, verb: string]>,
  glyph: (action: string) => string,
): void {
  rule(ctx, r, 'group')
  const y = r.y + r.h - 6
  let x = r.x
  for (const [action, verb] of prompts) {
    const g = glyph(action)
    if (!g) continue
    x += label(ctx, g, x, y, INK) + SPACE.s2
    x += drawClipped(ctx, verb, x, y, 200, { font: font('label'), fill: INK_FAINT }) + SPACE.s4
  }
}

/** A recessed rail behind grouped data. The ONLY elevation step in the design
 *  — a second would be a panel, and panels are what this is not. */
export function railFill(ctx: CanvasRenderingContext2D, r: Rect): void {
  ctx.fillStyle = RAIL
  ctx.fillRect(r.x, r.y, r.w, r.h)
}

/** A segmented meter. Counted at a glance rather than estimated, which under
 *  pressure is the faster read — and the trailing partial cell keeps it honest
 *  between boundaries. */
export function meter(ctx: CanvasRenderingContext2D, r: Rect, frac: number, cells: number, tone = INK): void {
  segmentsFractional(ctx, r, cells, frac, tone, 'rgba(242, 246, 248, 0.10)', 2)
}

