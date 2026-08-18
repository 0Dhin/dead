/**
 * How COLD LIGHT sizes itself to a screen.
 *
 * ── The model, and why the obvious one is wrong ───────────────────────────
 *
 * The first cut declared panel sizes in CSS pixels and clamped them
 * (`clamp(760px, 86vw, 1360px)`). CSS pixels map 1:1 to SCREEN pixels here, so
 * that is a FIXED PHYSICAL SIZE — and it fails at both ends. On a 2560-wide
 * display the menu sat in the middle occupying barely half the width, looking
 * lost; on a mobile landscape viewport 390 px tall the minimum height of 520
 * was TALLER THAN THE SCREEN, so it simply hung off both edges.
 *
 * The fix is the one every game UI arrives at: **a design space plus a scale
 * factor**. Layout is always computed in design pixels, so a row is the same
 * shape everywhere and the type scale never has to be re-tuned per device. The
 * panel's FOOTPRINT is then magnified to fill a fixed FRACTION of the viewport.
 * One layout, any screen.
 *
 * ── Why the scale is driven by HEIGHT ─────────────────────────────────────
 *
 * Height, not width, and not the diagonal. A UI's readability is bounded by
 * how many rows fit and how tall the type is; width only decides how much air
 * sits between a label and its value. Driving off width would make an
 * ultrawide monitor scale the type up as if it were a bigger screen, when it
 * is exactly as tall as the 16:9 one beside it.
 */

import { PIXEL_RATIO_CAP } from '@schizo/client'

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))

/**
 * The viewport height the design is drawn for. At exactly this height the
 * scale is 1 and a design pixel is a screen pixel.
 *
 * 820 rather than 1080: it is a little under the shortest common desktop
 * viewport (a 1080p monitor with browser chrome lands near 940), so ordinary
 * laptops sit at scale 1 and only genuinely large displays magnify. Choosing
 * 1080 would have put every laptop BELOW 1, shrinking type on exactly the
 * screens that can least afford it.
 */
const REF_H = 820

/**
 * **The floor, and that is the important half of this file.**
 *
 * Below the reference height the UI does not shrink *below legibility* — it
 * shows fewer rows at full size instead. Scaling down freely is the intuitive
 * move and it is wrong: an 11 px tracked micro-cap at 0.47 scale is 5 physical
 * pixels, which is not small type, it is no type at all. A short screen has
 * less room, and the honest answer to less room is less content, not
 * illegible content.
 *
 * ── The correction: that argument is about PHYSICAL pixels ────────────────
 *
 * "5 physical pixels" is only true at 1 device pixel per CSS pixel. A phone
 * draws 2 or 3, so the same 0.47 scale puts that cap at 10–15 physical pixels
 * — legible, and the floor of a flat 1 was never protecting it. What the flat
 * floor did instead was pin the interface at design size on a 390 px-tall
 * viewport, where it occupies well over twice the fraction of the screen it
 * does on a 940 px desktop. That is the "much larger on mobile" report, and it
 * is this constant.
 *
 * So the floor is expressed the way the argument always meant it: **a design
 * pixel may never be physically smaller than it is on a DPR-1 screen at scale
 * 1.** `1 / dpr` is exactly that boundary, bounded by the same
 * {@link PIXEL_RATIO_CAP} the renderer uses, because pixels it does not draw
 * cannot make type legible.
 *
 * **On a desktop this is arithmetically identical to the old constant** —
 * `dpr` is 1, so the floor is 1 — which is the point: the fix reaches only
 * screens that are both short and dense, i.e. phones.
 */
const minScale = (): number => {
  // Headless (the layout tests) has no window and no pixels; DPR 1 is both the
  // honest default and the desktop case the old constant encoded.
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  return 1 / Math.min(dpr, PIXEL_RATIO_CAP)
}
/** And a ceiling, so a 4K display gets a large interface rather than a
 *  cartoon one. */
const MAX_SCALE = 2.4

/**
 * Fraction of the viewport the menu fills.
 *
 * An INSET panel, not a full-bleed one. Taking it to 0.96 was tried and
 * reverted: the menu stops reading as a surface standing in the world and
 * starts reading as a page, and the curve — which is the whole reason the
 * thing is geometry rather than DOM — has no margin left to curve into. The
 * band of world visible past every edge is doing real work.
 *
 * The margin it costs is the margin the design wants.
 */
export const MENU_FILL = 0.88

/**
 * Design width is capped even when the screen is wider.
 *
 * A settings row stretched across an ultrawide puts the label at one end and
 * its value at the other with a metre of nothing between — the row stops being
 * readable as a pair. The menu centres in the leftover space instead, which is
 * what the extra width is actually good for.
 */
const MAX_DESIGN_W = 1600

/** The scale every surface shares. One policy, so the HUD and the menu can
 *  never disagree about how big this screen is. */
export function uiScale(frameH: number): number {
  return clamp(frameH / REF_H, minScale(), MAX_SCALE)
}

/** The menu's design space and magnification for a viewport. */
export function menuResponsive(frameW: number, frameH: number): { w: number; h: number; scale: number } {
  const scale = uiScale(frameH)
  return {
    w: Math.min(MAX_DESIGN_W, (frameW * MENU_FILL) / scale),
    h: (frameH * MENU_FILL) / scale,
    scale,
  }
}

/**
 * **The HUD barely scales, and the menu fills the screen. That difference is
 * deliberate — but it was only ever an argument about BIG screens.**
 *
 * The two surfaces are read in opposite ways. A menu is read deliberately,
 * standing still, and wants to own the screen, so it takes the full
 * {@link uiScale}. A combat readout is caught at the EDGE of vision while you
 * are looking at something else, and it is sized against the player's eye
 * rather than against the window: a magazine count that grows with the monitor
 * stops being peripheral and starts being furniture. Taking the full scale was
 * tried and the HUD was better before it, so the readouts take a heavily
 * damped share of the MAGNIFICATION.
 *
 * ── Why the damping is one-sided ──────────────────────────────────────────
 *
 * Read that argument again and every clause of it is about a screen that is
 * BIGGER than the reference: furniture, the monitor, the 4K display. None of
 * it says anything about a screen that is smaller, and applied downward it
 * inverts into the opposite of what it wants. On a 390 px-tall landscape phone
 * the scale is 0.5, but damped it lands at 0.85 — so the health readout keeps
 * 71 of its 84 design pixels on a viewport less than half the reference
 * height, and takes 18 % of the screen where a desktop gives it 9 %. The
 * readout that was supposed to sit at the edge of vision is the largest thing
 * on the screen, and the reticle covers two-fifths of the frame's height.
 *
 * That is the "health bar and ammo are too big on mobile" report, and it is
 * this damping rather than the floor {@link uiScale} already fixed — the floor
 * decides what a design pixel is worth, and then the HUD threw seventy percent
 * of the answer away.
 *
 * So the damp applies to magnification only. Above the reference the HUD
 * creeps up as it always did; below it the readouts take the FULL reduction,
 * which is the one that puts a phone back at the screen fraction a desktop
 * gets.
 *
 * **Nothing at or above scale 1 can move**, and on a DPR-1 screen `uiScale`
 * floors at exactly 1, so the new branch is unreachable on every desktop,
 * laptop and monitor at 1 device pixel per CSS pixel. A DPR-2 laptop with a
 * viewport shorter than {@link REF_H} does move — by 1.7 % at 800 px, the
 * remainder of the same correction the floor started — and that is the honest
 * statement of the boundary rather than the flat "no desktop changes" the
 * floor's own note claimed.
 */
const HUD_SCALE_DAMP = 0.3

/** The scale the combat readouts take: damped upward, full downward. */
export function hudScaleAt(frameH: number): number {
  const k = uiScale(frameH)
  return k >= 1 ? 1 + (k - 1) * HUD_SCALE_DAMP : k
}
