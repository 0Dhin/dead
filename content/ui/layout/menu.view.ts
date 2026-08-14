/**
 * The menu's geometry and its focus graph. Pure arithmetic — no canvas, no
 * three — so `site/test/ui-layout.test.ts` can assert at every window size
 * that nothing clips, nothing overlaps, and every control is reachable with a
 * stick.
 *
 * The shape is The Division's: a tab bar across the top, a category rail down
 * the left, the content beside it, and a prompt strip along the bottom. It is
 * a good shape because it is SHALLOW — every screen in the game is two moves
 * from every other, and the second move is always the same one.
 */

import {
  FocusBuilder,
  cols,
  rect,
  splitBottom,
  splitLeft,
  splitRight,
  splitTop,
  type FocusGraph,
  type Rect,
} from '@schizo/ui'
import { SPACE, TYPE } from '../tokens.view'

/** How much of the frame the menu takes, and the bounds it stops growing at.
 *
 *  Bounded above because a settings list stretched across an ultrawide is a
 *  200-character measure with the label at one end and its value at the other,
 *  and bounded below because there is a size past which the type is simply too
 *  small to sit on an angled surface (see the note on the type scale). */
export function menuSize(frameW: number, frameH: number): { w: number; h: number } {
  return {
    w: Math.max(760, Math.min(1360, frameW * 0.86)),
    h: Math.max(520, Math.min(860, frameH * 0.84)),
  }
}

const PAD = SPACE.s4
const HEADER_H = 56
const FOOTER_H = 34
const RAIL_W = 210
export const ROW_H = 40
export const TAB_W = 128

export interface MenuChrome {
  readonly body: Rect
  readonly header: Rect
  readonly tabs: readonly Rect[]
  readonly rail: Rect
  readonly content: Rect
  readonly footer: Rect
}

export function menuChrome(w: number, h: number, tabCount: number): MenuChrome {
  const all = rect(PAD, PAD, w - PAD * 2, h - PAD * 2)
  const [header, belowHeader] = splitTop(all, HEADER_H, SPACE.s3)
  const [footer, aboveFooter] = splitBottom(belowHeader, FOOTER_H, SPACE.s3)
  const [rail, content] = splitLeft(aboveFooter, RAIL_W, SPACE.s4)
  // Tabs are laid left to right from a FIXED width rather than sharing the
  // header equally: an equal share would resize every tab when a sixth is
  // added, moving all five the player already knows.
  const tabStrip = rect(header.x, header.y + HEADER_H - TYPE.title - SPACE.s2, TAB_W * tabCount, TYPE.title + SPACE.s2)
  const tabs = tabCount > 0 ? cols(tabStrip, tabCount, 0) : []
  return { body: all, header, tabs, rail, content, footer }
}

/** Rows down a column, fixed height, top-aligned. Overflow is CLIPPED — the
 *  count that fits is returned, never a scrollbar and never a reflow. */
export function rowsIn(r: Rect, count: number, rowH = ROW_H, gap = SPACE.s1): Rect[] {
  const out: Rect[] = []
  const step = rowH + gap
  const fits = Math.max(0, Math.floor((r.h + gap) / step))
  for (let i = 0; i < Math.min(count, fits); i++) out.push(rect(r.x, r.y + i * step, r.w, rowH))
  return out
}

/** How many rows a column can hold — what a tab needs to know before it
 *  decides which slice of a long list to show. */
export function rowCapacity(r: Rect, rowH = ROW_H, gap = SPACE.s1): number {
  return Math.max(0, Math.floor((r.h + gap) / (rowH + gap)))
}

export interface MenuFocus {
  readonly graph: FocusGraph
  readonly tabIds: readonly string[]
  readonly railIds: readonly string[]
  readonly rowIds: readonly string[]
}

/**
 * Build the focus graph for a laid-out menu.
 *
 * Three groups — tabs, rail, rows — and the grouping is what makes wrapping
 * feel right: running off the bottom of a settings list returns to its top
 * rather than jumping into the tab bar, while pressing left from a row still
 * crosses into the rail, because there is a real neighbour in that direction.
 *
 * Disabled ids are still DECLARED. A disabled row is drawn — an empty category
 * says so rather than vanishing — and declaring it keeps the geometry the same
 * whether or not it happens to be reachable.
 */
export function menuFocus(
  chrome: MenuChrome,
  railRects: readonly Rect[],
  rowRects: readonly Rect[],
  opts: { railDisabled?: readonly boolean[]; rowDisabled?: readonly boolean[] } = {},
): MenuFocus {
  const b = new FocusBuilder()
  const tabIds: string[] = []
  const railIds: string[] = []
  const rowIds: string[] = []
  chrome.tabs.forEach((r, i) => {
    const id = `tab:${i}`
    tabIds.push(id)
    b.add(id, r, 'tabs')
  })
  railRects.forEach((r, i) => {
    const id = `rail:${i}`
    railIds.push(id)
    b.add(id, r, 'rail', opts.railDisabled?.[i] ?? false)
  })
  rowRects.forEach((r, i) => {
    const id = `row:${i}`
    rowIds.push(id)
    b.add(id, r, 'rows', opts.rowDisabled?.[i] ?? false)
  })
  return { graph: b.build(), tabIds, railIds, rowIds }
}

/** Split a control row into its label half and its value half. The value half
 *  is fixed-width so every row's value starts at the same x — a column you can
 *  read down is worth more than a few pixels of label. */
export function controlRow(r: Rect): { label: Rect; value: Rect } {
  const valueW = Math.min(300, Math.max(140, r.w * 0.42))
  const [value, label] = splitRight(r, valueW, SPACE.s3)
  return { label, value }
}
