/**
 * The title screen's geometry (ADR 0119). Pure arithmetic — no canvas, no
 * three — so `site/test/title.test.ts` can hold, at every window size, that
 * the two panels fit the frame, sit a margin in from it, never overlap, and
 * that every row is reachable with a stick.
 *
 * Two panels, and the corners they own are the composition: the WORDMARK
 * top-left where the eye enters a frame, the LIST bottom-right where a hand
 * rests. Everything between them is the world, which is the point of the
 * screen. They are laid out as a STACK — the mark takes whatever height is
 * left above the list — so on a short frame they give way to each other
 * rather than crossing, and panels crossing is the one thing this surface
 * cannot draw (ADR 0017: `NoBlending`, so overlap is a hard edge).
 */

import { FocusBuilder, rect, type FocusGraph, type Rect } from '@schizo/ui'
import { SPACE, TYPE } from '../tokens.view'
import { uiScale } from '../layout/scale.view'
import { focusIdOf, parseFocus } from '../layout/menu.view'

/**
 * Smoothstep, for the title's own fades — its arrival, its leave, and the
 * HUD's answering fade-in as the readouts take the screen.
 *
 * Here, and shared with `hud/hud.view.ts`, because those three are ONE
 * curve seen from two files: the title fades the surface out and the HUD
 * fades it back in, and a cross-fade whose halves used different easings
 * would read as a hitch at the join. (The repo has this one-liner in nine
 * other places, each local to what it eases; unifying those is not this
 * change's business — not adding a tenth and an eleventh is.)
 */
export const smooth = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))

/**
 * There are NO cinematic bars on the title, and the layout is what changed
 * when they went (ADR 0119's addendum).
 *
 * The shot masked 7 % of the height top and bottom, and the two panels were
 * inset by `bar + margin / 2` to clear them — a mark drawn on the mask is a
 * mark drawn on nothing. So the bars were carrying most of the vertical
 * inset, and simply zeroing them would have left the wordmark half a margin
 * from the top edge. The inset is a whole `TITLE_MARGIN` on all four sides
 * now: on a full-bleed frame the marks sit a frame margin in, which is what
 * that token has always meant everywhere else.
 *
 * The bars are still in the shot book — the DEATH shot wears them at 0.11,
 * which is the moment they were built for. The title just stops asking.
 */

/**
 * Design px from the frame edge, and the FLOOR it may never go under.
 *
 * A fixed 64 is a twelfth of a laptop's height and a sixth of a landscape
 * phone's, so the same number reads as further from the corner on the small
 * screen — `menuButtonBox` makes the same argument for the corner button.
 * So the margin shrinks with the frame below the reference height and stops
 * at `TITLE_MARGIN_MIN`, which is also what a thumb gets outright: a
 * fingertip wants to be nearer the corner, not further in.
 */
const TITLE_MARGIN = SPACE.s5
const TITLE_MARGIN_MIN = 28

/**
 * The chrome scales DOWN below a reference design height and never up — the
 * menu's own rule (`layout/menu.view.ts`): a taller screen buys the world
 * more room, not the list a taller row. 720 is the shortest desktop design
 * space; 0.75 keeps a row above the 40 px a finger needs.
 */
const TITLE_REF_H = 720
const TITLE_SCALE_MIN = 0.75
export const titleScale = (designH: number): number =>
  Math.max(TITLE_SCALE_MIN, Math.min(1, designH / TITLE_REF_H))

/** The wordmark panel at the reference height; the live height is what is
 *  left above the list, never below the floor. */
export const MARK_W = 620
export const MARK_H = 150
/** The floor, at which the word is 47 px — still a mark, on a frame with
 *  little room above the list. */
export const MARK_H_MIN = 84
/** The mark's type size as a share of its panel — 84 at the full height,
 *  which is `TYPE.display`. */
const MARK_TYPE_SHARE = TYPE.display / MARK_H

/** The list panel. Rows are tall on purpose: three or four words read
 *  standing still, and each is a thumb target. */
export const MENU_W = 400
const TITLE_ROW_H = 52
const TITLE_ROW_GAP = SPACE.s1
const TITLE_HEAD_H = TYPE.label + SPACE.s3
const TITLE_FOOTER_H = 30
const TITLE_PAD = SPACE.s3

/** The list panel's height for `rows` rows, at chrome scale `s`. */
export function menuHeight(rows: number, s = 1): number {
  const n = Math.max(1, rows)
  return Math.round(
    TITLE_PAD * s * 2 + TITLE_HEAD_H * s + n * TITLE_ROW_H * s + (n - 1) * TITLE_ROW_GAP + SPACE.s3 * s + TITLE_FOOTER_H * s,
  )
}

export interface PanelPlace {
  /** Design px. */
  readonly w: number
  readonly h: number
  /** Screen px from the panel's anchor (the surface's convention). */
  readonly offset: readonly [number, number]
}

export interface TitleFrame {
  /** The UI scale every surface shares. */
  readonly k: number
  /** The chrome scale below the reference height. */
  readonly s: number
  /** Screen px: the inset both panels take from the frame. */
  readonly margin: number
  readonly mark: PanelPlace
  readonly menu: PanelPlace
}

/**
 * Where the two panels sit for a frame. `rows` is the LONGEST list the menu
 * will show, so the panel is sized once and the lists lay out inside it.
 */
export function titleFrame(fw: number, fh: number, touch: boolean, rows: number): TitleFrame {
  const k = uiScale(fh)
  const designH = fh / k
  const s = titleScale(designH)
  // One expression for both devices: a thumb asks for the floor, a pointer
  // asks for the full margin scaled down on a short frame, and both stop at
  // the floor.
  const want = touch ? TITLE_MARGIN_MIN : TITLE_MARGIN * Math.min(1, designH / TITLE_REF_H)
  const margin = Math.max(TITLE_MARGIN_MIN, want) * k
  const menuH = menuHeight(rows, s)
  // Both panels give up width before they give up the frame: a portrait
  // phone is narrower in design px than the list's design width.
  const roomW = fw / k - (2 * margin) / k
  const menu: PanelPlace = { w: Math.round(Math.min(MENU_W, roomW)), h: menuH, offset: [-margin, -margin] }
  // What is left above the list, less the two insets AND a third margin
  // between the panels — the mark takes it, floored so the word stays a word
  // on a phone.
  const above = (fh - menuH * k - 3 * margin) / k
  const markH = Math.round(Math.max(MARK_H_MIN, Math.min(MARK_H, above)))
  const markW = Math.round(Math.min(MARK_W, roomW))
  const mark: PanelPlace = { w: markW, h: markH, offset: [margin, margin] }
  return { k, s, margin, mark, menu }
}

/** A panel's footprint on screen, for the test that holds the two apart. */
export function footprint(
  anchor: 'top-left' | 'bottom-right',
  fw: number,
  fh: number,
  p: PanelPlace,
  k: number,
): Rect {
  const w = p.w * k
  const h = p.h * k
  return anchor === 'top-left'
    ? rect(p.offset[0], p.offset[1], w, h)
    : rect(fw + p.offset[0] - w, fh + p.offset[1] - h, w, h)
}

interface MarkLayout {
  /** The wordmark's baseline row, and its type size. */
  readonly word: Rect
  readonly size: number
  /** The section rule under it, and the line under that. */
  readonly rule: Rect
  readonly line: Rect
}

export function markLayout(w: number, h: number): MarkLayout {
  const size = Math.round(h * MARK_TYPE_SHARE)
  const word = rect(0, 0, w, size)
  const ruleY = size + SPACE.s2
  return {
    word,
    size,
    rule: rect(0, ruleY, w, 0),
    line: rect(0, ruleY + SPACE.s3, w, TYPE.label + SPACE.s2),
  }
}

interface TitleMenuLayout {
  readonly head: Rect
  readonly rows: readonly Rect[]
  readonly footer: Rect
}

/**
 * The list's rows, laid from the BOTTOM up so a shorter list hugs the corner
 * the panel is anchored to rather than floating at the top of it.
 */
export function titleMenuLayout(w: number, h: number, count: number, s = 1): TitleMenuLayout {
  const pad = TITLE_PAD * s
  const rowH = TITLE_ROW_H * s
  const footerH = TITLE_FOOTER_H * s
  const head = rect(pad, pad, w - pad * 2, TITLE_HEAD_H * s)
  const footer = rect(pad, h - pad - footerH, w - pad * 2, footerH)
  const rows: Rect[] = []
  const bottom = footer.y - SPACE.s3 * s
  for (let i = 0; i < count; i++) {
    const fromEnd = count - i
    const y = bottom - fromEnd * rowH - (fromEnd - 1) * TITLE_ROW_GAP
    rows.push(rect(pad, y, w - pad * 2, rowH))
  }
  return { head, rows, footer }
}

/** The title's rows are the menu's `row:` ids — ONE spelling, parsed by the
 *  one parser (`layout/menu.view.ts` records the bug a second copy shipped). */
export const rowId = (i: number): string => focusIdOf('row', i)
export const rowIndexOf = (id: string | null): number | null => {
  const at = parseFocus(id)
  return at?.kind === 'row' ? at.index : null
}

/** One group, so the stick wraps within the list rather than leaving it. */
export function titleFocus(rows: readonly Rect[]): FocusGraph {
  const b = new FocusBuilder()
  rows.forEach((r, i) => b.add(rowId(i), r, 'rows'))
  return b.build()
}
