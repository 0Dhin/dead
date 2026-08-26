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
 * Room reserved for the wordmark, at the head of the tab row.
 *
 * The header is ONE row — wordmark, then tabs — and that is not only a
 * compaction. Stacked, they collapse onto each other the moment the header
 * shrinks: on a landscape phone the band is 35 design px and "DEAD" was drawn
 * straight through the HOME tab. One row cannot overlap itself.
 */
const WORDMARK_W = 88
/** Chrome never shrinks past this, or the header stops being a header. */
const MIN_CHROME_K = 0.62

const chromeScale = (h: number): number => Math.max(MIN_CHROME_K, Math.min(1, h / REF_DESIGN_H))

export interface MenuChrome {
  readonly body: Rect
  /** The header AFTER stepping aside for the menu button. */
  readonly header: Rect
  /** The full header band, for rules that should span the panel. */
  readonly headerFull: Rect
  readonly tabs: readonly Rect[]
  readonly rail: Rect
  readonly content: Rect
  readonly footer: Rect
}

/**
 * The content column, with a SUB-TAB strip taken off its top.
 *
 * A second level of tabs, inside one rail category — Controls holds a page per
 * device (ADR 0022). Kept as a separate function rather than folded into
 * `menuChrome` because most categories have no strip at all, and a chrome that
 * always reserved the band would put a permanent empty gap above every other
 * page to avoid a reflow that only ever happens when the player deliberately
 * changes category.
 *
 * `count` 0 means no strip: the column is returned whole and the segments are
 * empty, so a caller never has to branch on whether one exists.
 */
export function withSubtabs(content: Rect, count: number): { strip: Rect; list: Rect; segs: readonly Rect[] } {
  if (count <= 0) return { strip: rect(content.x, content.y, content.w, 0), list: content, segs: [] }
  const h = Math.round(SUBTAB_H)
  const [strip, list] = splitTop(content, h, SPACE.s3)
  // Segments are laid from a FIXED width, capped by the column — the same call
  // the top tab strip makes, and for the same reason: sharing the width
  // equally would resize every segment when a third arrived, moving the two
  // the player already knows.
  const segW = Math.min(SUBTAB_W, strip.w / Math.max(1, count))
  return { strip, list, segs: cols(rect(strip.x, strip.y, segW * count, strip.h), count, 0) }
}

/** The strip's own height and the width of one segment. Shorter and narrower
 *  than the top tab bar: it is a refinement WITHIN a page, and a sub-tab that
 *  competed with the tab above it for weight would read as a second top-level
 *  navigation rather than as a filter on this one. */
const SUBTAB_H = 30
const SUBTAB_W = 168

export function menuChrome(w: number, h: number, tabCount: number, headerInset = 0): MenuChrome {
  const k = chromeScale(h)
  const pad = Math.round(PAD * k)
  const headerH = Math.round(HEADER_H * k)
  const footerH = Math.round(FOOTER_H * k)
  const gap = Math.round(SPACE.s3 * k)
  // The rail also gives ground on a narrow design space — six category names
  // do not need 210 px, and the content column needs every pixel it can get.
  const railW = Math.round(Math.min(RAIL_W, Math.max(140, w * 0.2)))

  const all = rect(pad, pad, w - pad * 2, h - pad * 2)
  const [headerFull, belowHeader] = splitTop(all, headerH, gap)
  // The menu button lives in the FRAME's corner and the menu is centred in it,
  // so on a narrow screen the two overlap — the panel's left edge creeps inside
  // the button. The caller measures the actual overlap and the header steps
  // aside by exactly that much: zero indent on a wide screen, and the wordmark
  // never sits under the button on a small one.
  const header = rect(headerFull.x + headerInset, headerFull.y, Math.max(1, headerFull.w - headerInset), headerFull.h)
  const [footer, aboveFooter] = splitBottom(belowHeader, footerH, gap)
  const [rail, content] = splitLeft(aboveFooter, railW, SPACE.s4)
  // Tabs are laid left to right from a FIXED width rather than sharing the
  // header equally: an equal share would resize every tab when a sixth is
  // added, moving all five the player already knows. It IS capped by the
  // header, or a sixth tab on a narrow screen runs off the edge.
  const tabsLeft = header.x + WORDMARK_W
  const tabRoom = Math.max(1, header.x + header.w - tabsLeft)
  const tabW = Math.min(TAB_W, tabRoom / Math.max(1, tabCount))
  const tabStrip = rect(tabsLeft, header.y, tabW * tabCount, header.h)
  const tabs = tabCount > 0 ? cols(tabStrip, tabCount, 0) : []
  return { body: all, header, headerFull, tabs, rail, content, footer }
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
/**
 * One row to the next, top to top.
 *
 * Exported for the FINGER: a list dragged by a thumb moves by whole rows (the
 * window is an index, not a pixel offset), so the gesture has to know what one
 * row of travel is worth. Derived from the same two numbers `rowsIn` steps by,
 * beside it, because a second guess at the pitch is a list that slides a little
 * faster than the finger holding it.
 */
export const ROW_STEP = ROW_H + SPACE.s1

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

/**
 * SCROLLBARS, and the reason the gutter is reserved whether or not one is
 * drawn.
 *
 * Both of the menu's lists are windowed — the rail of categories and the rows
 * of content — and until now the only sign that a list continued was
 * `moreMark`, a short rule at the cut edge. It said "there is more"; it never
 * said HOW MUCH more or WHERE you were in it, which on a sixteen-row keybind
 * list showing four is most of the question.
 *
 * The bar is the slider's idiom turned on its side, deliberately: a channel at
 * `TRACK` and a thumb at full ink, sized to the fraction visible and placed at
 * the fraction scrolled. Nothing in this language is an arrow or a chevron
 * (see `moreMark`'s epitaph in the git history) and nothing here needs to be —
 * a proportional bar is a mark the design system already contains.
 *
 * **The gutter is reserved ALWAYS.** Taking the width only when a bar is
 * needed would re-flow every row the moment a list grew past its window, and
 * "nothing reflows" is the rule the whole layout is built on: a row must never
 * move under a player who is reading it.
 */
const SCROLL_GUTTER = 12
const SCROLL_BAR_W = 3
/** Shortest a thumb may be. Without a floor, a long list produces a sliver
 *  that is invisible at a glance and unhittable with a pointer. */
export const SCROLL_THUMB_MIN = 18

/** Split a list's rect into the part its rows occupy and the strip its bar
 *  lives in. The bar strip is the right-hand edge; rows never enter it. */
export function withScrollGutter(r: Rect): { list: Rect; bar: Rect } {
  const gutter = Math.min(SCROLL_GUTTER, Math.max(0, r.w * 0.25))
  return {
    list: rect(r.x, r.y, Math.max(1, r.w - gutter), r.h),
    bar: rect(r.x + r.w - SCROLL_BAR_W, r.y, SCROLL_BAR_W, r.h),
  }
}

/**
 * The thumb inside a bar strip, or null when everything fits and no bar should
 * be drawn at all.
 *
 * `offset` is the first visible index, `shown` how many fit, `total` how many
 * there are — the same three numbers the windowing already keeps.
 */
export function scrollThumb(bar: Rect, offset: number, shown: number, total: number): Rect | null {
  if (shown <= 0 || total <= shown) return null
  const h = thumbHeight(bar, shown, total)
  const maxOffset = total - shown
  const t = maxOffset <= 0 ? 0 : Math.max(0, Math.min(1, offset / maxOffset))
  return rect(bar.x, bar.y + (bar.h - h) * t, bar.w, h)
}

/** How tall the thumb is. Shared with {@link dragTo} rather than spelled twice
 *  — the drag maps a pixel to an offset by inverting exactly this, and two
 *  copies of the formula is a grab that drifts off its own ink. */
const thumbHeight = (bar: Rect, shown: number, total: number): number =>
  Math.max(SCROLL_THUMB_MIN, Math.min(bar.h, (bar.h * shown) / total))

/**
 * Where a DRAGGED thumb should scroll to — the inverse of {@link scrollThumb}.
 *
 * Jumps to the position rather than paging, and the difference from a click on
 * the track is the whole point: a drag is a continuous statement about WHERE in
 * the list you want to be, so following it exactly is what makes the thumb feel
 * attached to the hand. `grabDy` is where inside the thumb the drag started,
 * kept so the thumb does not snap its centre to the cursor on the first pixel.
 */
export function dragTo(bar: Rect, y: number, grabDy: number, shown: number, total: number): number {
  const maxOffset = total - shown
  if (maxOffset <= 0) return 0
  const travel = bar.h - thumbHeight(bar, shown, total)
  if (travel <= 0) return 0
  const frac = (y - grabDy - bar.y) / travel
  return Math.max(0, Math.min(maxOffset, Math.round(frac * maxOffset)))
}

/**
 * Where a click on the bar STRIP should scroll to — the classic page-up /
 * page-down either side of the thumb.
 *
 * Paging rather than jumping to the click: a windowed list here moves past a
 * fixed cursor, and teleporting the content half a list away loses the reader's
 * place in a way a page does not. Returns the new offset, clamped.
 */
export function pageTo(thumb: Rect, clickY: number, offset: number, shown: number, total: number): number {
  const dir = clickY < thumb.y ? -1 : clickY > thumb.y + thumb.h ? 1 : 0
  if (dir === 0) return offset
  return Math.max(0, Math.min(total - shown, offset + dir * shown))
}

/**
 * WHAT A FOCUS ID MEANS — one spelling, parsed once.
 *
 * The ids used to be built and read apart with hand-counted offsets:
 * `id.startsWith('rail:')` then `Number(id.slice(5))`, `id.startsWith('row:')`
 * then `Number(id.slice(4))`, in six places. It shipped a bug that is obvious
 * only once written down: **`'tab:'` and `'row:'` are both four characters**,
 * so a branch that had already ruled out `rail:` and went straight to
 * `slice(4)` happily read a focused TAB as a row index. Pressing A on a
 * focused tab did not switch tabs — it fired whatever settings row happened to
 * sit at that index, flipping a toggle or opening a rebind capture.
 *
 * A parser makes that unrepresentable rather than merely fixed.
 */
export type FocusKind = 'tab' | 'sub' | 'rail' | 'row'
export interface FocusRef {
  readonly kind: FocusKind
  readonly index: number
}

/** The id for a node. The ONLY place these strings are built. */
export const focusIdOf = (kind: FocusKind, index: number): string => `${kind}:${index}`

/** …and the only place they are read. Null for an id this menu did not make. */
export function parseFocus(id: string | null | undefined): FocusRef | null {
  if (!id) return null
  const sep = id.indexOf(':')
  if (sep < 0) return null
  const kind = id.slice(0, sep)
  if (kind !== 'tab' && kind !== 'sub' && kind !== 'rail' && kind !== 'row') return null
  const index = Number(id.slice(sep + 1))
  return Number.isInteger(index) && index >= 0 ? { kind, index } : null
}

/**
 * Where focus goes when the menu has none and the player asks for some.
 *
 * NOT `FocusGraph.first()`, and that difference is a bug you can see. `first()`
 * is "top-most, then left-most", which in this layout is always a TAB — so
 * every path that reached for a starting node handed the outline to HOME:
 * switching to a tab flashed the Home tab before the pointer's next move
 * corrected it, and the first nav press on a fresh screen landed on the tab bar
 * rather than in the page.
 *
 * The body of the page is the answer: the first rail category, or the first
 * focusable row when a tab has no rail. A tab is the fallback rather than the
 * default, for a page like Progression whose content is a single unfocusable
 * note and which genuinely has nothing else to offer.
 */
export function entryFocus(graph: FocusGraph): string | null {
  return graph.nodes.find((n) => n.group !== 'tabs')?.id ?? graph.first()
}

export interface MenuFocus {
  readonly graph: FocusGraph
  readonly tabIds: readonly string[]
  readonly subIds: readonly string[]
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
  opts: { subRects?: readonly Rect[]; rowDisabled?: readonly boolean[] } = {},
): MenuFocus {
  const b = new FocusBuilder()
  const tabIds: string[] = []
  const subIds: string[] = []
  const railIds: string[] = []
  const rowIds: string[] = []
  chrome.tabs.forEach((r, i) => {
    const id = focusIdOf('tab', i)
    tabIds.push(id)
    b.add(id, r, 'tabs')
  })
  // The sub-tab strip needs no navigation rules of its own: `FocusGraph`
  // derives neighbours GEOMETRICALLY and a group name only decides where
  // running off the end wraps to. The strip sits above the rows and below the
  // tabs, so Down reaches a row and Up reaches a tab because that is where
  // they are.
  ;(opts.subRects ?? []).forEach((r, i) => {
    const id = focusIdOf('sub', i)
    subIds.push(id)
    b.add(id, r, 'subtabs')
  })
  railRects.forEach((r, i) => {
    const id = focusIdOf('rail', i)
    railIds.push(id)
    b.add(id, r, 'rail')
  })
  rowRects.forEach((r, i) => {
    const id = focusIdOf('row', i)
    rowIds.push(id)
    b.add(id, r, 'rows', opts.rowDisabled?.[i] ?? false)
  })
  return { graph: b.build(), tabIds, subIds, railIds, rowIds }
}

/**
 * The slider's TRACK inside a control row — the bar that is drawn, and the bar
 * a click is measured against.
 *
 * Shared because the two have to agree exactly: the paint drew the track and
 * the pointer had nothing to hit-test, so sliders were mouse-inoperable. Two
 * copies of this rectangle would put the grab a few pixels off the ink, which
 * is the kind of wrong that reads as the control being unreliable.
 *
 * The gap on the right is where the formatted value is printed, right-aligned.
 */
const SLIDER_VALUE_GAP = 74
export function sliderTrack(row: Rect): Rect {
  const { value } = controlRow(row)
  return rect(value.x, row.y + row.h / 2 - 2, value.w - SLIDER_VALUE_GAP, 4)
}

/**
 * One cell of a choice row's segmented strip.
 *
 * SHARED FOR THE SAME REASON `sliderTrack` IS, and it was missing for the same
 * reason: the paint drew the segments and the pointer had nothing to hit-test,
 * so clicking a choice row advanced it by ONE wherever you clicked. The strip
 * looked like a set of buttons and behaved like a spinner — to get from the
 * first option to the fifth you clicked the fifth four times and watched it go
 * somewhere else three of them.
 *
 * The vertical inset matches the fill the paint draws, so the lit cell and the
 * clickable cell are the same rectangle rather than two that nearly agree.
 */
const CHOICE_INSET_Y = 6
export function choiceCell(row: Rect, i: number, n: number): Rect {
  const { value } = controlRow(row)
  const w = value.w / Math.max(1, n)
  return rect(value.x + i * w, row.y + CHOICE_INSET_Y, w, row.h - CHOICE_INSET_Y * 2)
}

/**
 * Which cell of a choice row a pointer landed in, or -1 for the label half.
 *
 * The label half is deliberately dead rather than falling back to "advance by
 * one": a strip of named options is a set of targets, and a click that lands
 * beside them should do nothing rather than something arbitrary.
 */
export function choiceCellAt(row: Rect, n: number, x: number): number {
  const { value } = controlRow(row)
  if (n <= 0 || x < value.x || x > value.x + value.w) return -1
  const w = value.w / n
  return Math.max(0, Math.min(n - 1, Math.floor((x - value.x) / w)))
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
/** Where a windowed list ends up after a step: the new first-visible index,
 *  and where the focused row now sits inside the window. */
export interface ListStep {
  readonly offset: number
  readonly visible: number
}

/**
 * Step a windowed list toward the next FOCUSABLE row, scrolling if it is not
 * already on screen. Null when the graph should handle the move itself.
 *
 * The predicate is the whole point, and its absence was a bug a controller
 * could not get past. The old rule was "scroll when focus is on the LAST
 * VISIBLE row" — which assumes the last visible row can hold focus, and group
 * headings cannot. On the Gamepad controls page the eleventh visible row is
 * the "Aim assist" heading, so the deepest focus could ever reach was the
 * tenth, the edge test never fired, and the list stopped dead with two thirds
 * of it below the fold. A MOUSE never noticed: the wheel moves the offset
 * directly and never consults focus at all, which is exactly why this reads as
 * "scrolling works on keyboard and not on controller".
 *
 * Scrolling to REVEAL the target rather than stepping one row also means a run
 * of headings costs one press instead of three, and the window moves the least
 * it can — the target arrives at the near edge, not the middle.
 */
export function revealNext(
  dir: 1 | -1,
  at: { offset: number; visible: number; shown: number; total: number },
  focusable: (index: number) => boolean,
): ListStep | null {
  const { offset, visible, shown, total } = at
  if (shown <= 0) return null
  for (let i = offset + visible + dir; i >= 0 && i < total; i += dir) {
    if (!focusable(i)) continue
    // Already on screen: nothing to scroll, and the focus graph moves focus
    // better than this could — it knows the geometry.
    if (i >= offset && i < offset + shown) return null
    const max = Math.max(0, total - shown)
    const next = Math.max(0, Math.min(max, dir === 1 ? i - shown + 1 : i))
    return { offset: next, visible: i - next }
  }
  return null
}

export function clampOffset(offset: number, index: number, capacity: number, total: number): number {
  if (capacity <= 0 || total <= capacity) return 0
  const max = total - capacity
  return Math.max(0, Math.min(max, index < offset ? index : index >= offset + capacity ? index - capacity + 1 : offset))
}

