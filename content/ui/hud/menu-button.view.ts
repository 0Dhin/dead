/**
 * The menu button — top-left, icon only.
 *
 * ── The icon is the design system, compressed ─────────────────────────────
 *
 * Three stacked rules at the three RANKS: 2px ink, 1px dim, 1px faint. It
 * reads unmistakably as "menu" because three stacked bars always do, and it is
 * the only glyph in the game that is made of nothing but the language's own
 * marks — no new stroke weight, no new tint, no shape that appears nowhere
 * else. A generic hamburger would have been three identical bars, which says
 * "web page"; ranking them says COLD LIGHT.
 *
 * It is a placeholder for a logo, and it is built so that swapping one in is a
 * one-function change: `paintMenuIcon` is the only thing that draws, and an
 * SVG can be rasterised into the same rect without touching the panel, the hit
 * test or the states.
 */

import { fill, line, rect } from '@schizo/ui'
import { INK, INK_DIM, INK_FAINT, RAIL } from '../tokens.view'

/** Design px. Comfortably past the ~44 px touch target a landscape phone
 *  wants, and the panel scales with everything else so that holds anywhere. */
export const MENU_BUTTON_SIZE = 46
/**
 * Its own inset from the frame corner, smaller than `HUD_MARGIN`.
 *
 * The readouts need a wide margin because they DRIFT and the margin is the
 * headroom that motion moves inside. The button is a corner affordance and
 * wants to read as being IN the corner, so it sits closer in.
 */
export const BUTTON_MARGIN = 28

/**
 * Bar geometry as a FRACTION of the slot, not a fixed size.
 *
 * The slot is the menu header's own band, which shrinks with the chrome on a
 * short screen — so a fixed 22px bar would fill a 35px band and rattle around
 * a 56px one. Proportional, the mark is the same shape at every size, which is
 * what a logo has to be.
 */
const BAR_W = 0.46
const BAR_GAP = 0.13

export interface MenuButtonState {
  readonly hover: boolean
  /** The menu is open — the button is the way back out. */
  readonly active: boolean
}

export function paintMenuIcon(ctx: CanvasRenderingContext2D, w: number, h: number, s: MenuButtonState): void {
  const box = rect(0, 0, w, h)
  // The only surface treatment in the design is the recessed rail, so that is
  // what "you are pointing at this" looks like. No border, no glow, no radius.
  if (s.hover || s.active) fill(ctx, box, RAIL)

  const cx = w / 2
  const cy = h / 2
  const barW = w * BAR_W
  const gap = h * BAR_GAP
  const x0 = cx - barW / 2
  const x1 = cx + barW / 2
  // The top rule is the heavy one, and it thickens with the slot so the rank
  // survives at a phone's 35px band.
  const heavy = Math.max(2, Math.round(h * 0.045))
  // Lit, the three bars flatten to one weight — the icon "closes up", which is
  // the closest thing to a pressed state a language with no accent colour has.
  const lit = s.hover || s.active
  const bars: Array<[number, string]> = lit
    ? [
        [heavy, INK],
        [heavy, INK],
        [heavy, INK],
      ]
    : [
        [heavy, INK],
        [1, INK_DIM],
        [1, INK_FAINT],
      ]
  bars.forEach(([weight, tone], i) => {
    const y = cy + (i - 1) * gap
    line(ctx, x0, y, x1, y, tone, weight)
  })
}

export function menuIconRev(s: MenuButtonState): number {
  return (s.hover ? 1 : 0) + (s.active ? 2 : 0)
}

