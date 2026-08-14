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
import { SPACE } from '../tokens.view'
import { menuResponsive } from './scale.view'

/**
 * Chrome sizes at the reference design height, and how they shrink below it.
 *
 * The menu's design space is a fraction of the viewport (see `scale.view.ts`),
 * so on a mobile-landscape viewport it is genuinely SHORT — around 340 design
 * pixels tall against 720 on a desktop. Fixed chrome would then eat it: a 56 px
 * header and a 34 px footer are 13 % of a tall menu and 26 % of a short one,
 * and the content column that is left holds two rows.
 *
 * So the chrome is proportional below the reference and fixed above it. It
 * never grows past its design value — a taller screen should buy more ROWS,
 * not a taller title bar.
 */
const REF_DESIGN_H = 700
const PAD = SPACE.s4
const HEADER_H = 56
const FOOTER_H = 34
const RAIL_W = 210
const ROW_H = 40
const TAB_W = 128
/**
 * Room reserved for the wordmark, after the brand mark.
 *
 * The header is ONE row — mark, wordmark, then tabs — and that is not only a
 * compaction. Stacked, they collapse onto each other the moment the header
 * shrinks: on a landscape phone the band is 35 design px and "DEAD" was drawn
 * straight through the HOME tab. One row cannot overlap itself.
 */
const WORDMARK_W = 82
/** Chrome never shrinks past this, or the header stops being a header. */
const MIN_CHROME_K = 0.62

const chromeScale = (h: number): number => Math.max(MIN_CHROME_K, Math.min(1, h / REF_DESIGN_H))

export interface MenuChrome {
  readonly body: Rect
  readonly header: Rect
  /**
   * The leading square of the header — the brand mark, and the menu button.
   *
   * They are the same slot deliberately. The button used to float in the
   * FRAME's corner while the menu was centred inside it, so the two were
   * separate objects that had to negotiate: the header stepped aside by a
   * measured inset, which cost the pages width and still read as two systems
   * sharing a screen. Putting the mark at the head of the tab row means the
   * menu unfolds FROM the button, and nothing has to dodge anything.
   */
  readonly mark: Rect
  readonly tabs: readonly Rect[]
  readonly rail: Rect
  readonly content: Rect
  readonly footer: Rect
}

export function menuChrome(w: number, h: number, tabCount: number): MenuChrome {
  const k = chromeScale(h)
  const pad = Math.round(PAD * k)
  const headerH = Math.round(HEADER_H * k)
  const footerH = Math.round(FOOTER_H * k)
  const gap = Math.round(SPACE.s3 * k)
  // The rail also gives ground on a narrow design space — six category names
  // do not need 210 px, and the content column needs every pixel it can get.
  const railW = Math.round(Math.min(RAIL_W, Math.max(140, w * 0.2)))

  const all = rect(pad, pad, w - pad * 2, h - pad * 2)
  const [header, belowHeader] = splitTop(all, headerH, gap)
  // The brand mark fills the header band exactly, so the icon is as tall as the
  // row it heads.
  const mark = rect(header.x, header.y, headerH, headerH)
  const [footer, aboveFooter] = splitBottom(belowHeader, footerH, gap)
  const [rail, content] = splitLeft(aboveFooter, railW, SPACE.s4)
  // Tabs are laid left to right from a FIXED width rather than sharing the
  // header equally: an equal share would resize every tab when a sixth is
  // added, moving all five the player already knows. It IS capped by the
  // header, or a sixth tab on a narrow screen runs off the edge.
  const tabsLeft = mark.x + mark.w + gap + WORDMARK_W
  const tabRoom = Math.max(1, header.x + header.w - tabsLeft)
  const tabW = Math.min(TAB_W, tabRoom / Math.max(1, tabCount))
  const tabStrip = rect(tabsLeft, header.y, tabW * tabCount, header.h)
  const tabs = tabCount > 0 ? cols(tabStrip, tabCount, 0) : []
  return { body: all, header, mark, tabs, rail, content, footer }
}

/**
 * The widest a row may be, regardless of how wide the panel is.
 *
 * A row is a LABEL and its VALUE, and the pair has to be read as a pair. Left
 * unbounded on a wide screen they end up a thousand pixels apart — measured on
 * the Keybinds tab at 1563px, "Move forward" sat 985 px from its "W" — and the
 * eye stops connecting them. The panel keeps filling the screen; the row stops
 * growing, and the leftover width becomes the quiet margin that makes the
 * column read as a column.
 */
export const MAX_ROW_W = 780

/** Bound a content column to a readable measure, left-aligned. */
export function readableColumn(r: Rect): Rect {
  return rect(r.x, r.y, Math.min(r.w, MAX_ROW_W), r.h)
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

/**
 * Keep a windowed list's offset such that `index` is visible.
 *
 * Minimal movement, deliberately: the window follows the selection only when
 * the selection would otherwise leave it, so navigating WITHIN the visible
 * rows never scrolls anything. A list that recentres on every step is much
 * harder to read than one that sits still until it has to move.
 *
 * Pure, and here rather than in the shell, because "can the player actually
 * reach the last row" is exactly the kind of question that should be answered
 * by a test rather than by scrolling to the bottom by hand.
 */
export function clampOffset(offset: number, index: number, capacity: number, total: number): number {
  if (capacity <= 0 || total <= capacity) return 0
  const max = total - capacity
  return Math.max(0, Math.min(max, index < offset ? index : index >= offset + capacity ? index - capacity + 1 : offset))
}

/**
 * Where the brand mark sits, in FRAME pixels.
 *
 * The menu button is a separate panel — it has to be, because it is up while
 * the menu is not — but it must land on EXACTLY the slot the header reserves
 * for it, or opening the menu would make the mark jump. This is the one place
 * that conversion happens, and both the button and the header read it.
 */
export function menuMarkSlot(frameW: number, frameH: number): {
  x: number
  y: number
  size: number
  scale: number
} {
  const { w, h, scale } = menuResponsive(frameW, frameH)
  const k = chromeScale(h)
  const pad = Math.round(PAD * k)
  const size = Math.round(HEADER_H * k)
  return {
    x: (frameW - w * scale) / 2 + pad * scale,
    y: (frameH - h * scale) / 2 + pad * scale,
    size,
    scale,
  }
}
