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
import type { SafeInsets } from '@schizo/ui'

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
 * **The floor is 1, and that is the important half of this file.**
 *
 * Below the reference height the UI does NOT shrink — it shows fewer rows at
 * full size instead. Scaling down is the intuitive move and it is wrong: an
 * 11 px tracked micro-cap at 0.47 scale is 5 physical pixels, which is not
 * small type, it is no type at all. A short screen has less room, and the
 * honest answer to less room is less content, not illegible content.
 *
 * ── This was lowered to `1 / min(dpr, CAP)` for a phone, and put back ──────
 *
 * The report behind that change was "the UI is much larger on mobile", and it
 * was read as a statement about the whole interface. It was not: the things
 * that were too large were the HEALTH and AMMO readouts, and lowering the
 * shared floor to reach them dragged the start menu and the corner button down
 * with them — which were both correct at design size and are what a player
 * actually reads, standing still, with the world paused behind them.
 *
 * So the floor is a flat 1 again and this function is exactly what it was
 * before that attempt. The correction lives in {@link hudScaleAt}, which is
 * the only surface the report was ever about. `PIXEL_RATIO_CAP` moved down
 * there with it.
 */
const MIN_SCALE = 1
/** And a ceiling, so a 4K display gets a large interface rather than a
 *  cartoon one. */
const MAX_SCALE = 2.4

/** The scale every surface shares. One policy, so the HUD and the menu can
 *  never disagree about how big this screen is. */
export function uiScale(frameH: number): number {
  return clamp(frameH / REF_H, MIN_SCALE, MAX_SCALE)
}

/**
 * The brand mark in the frame's corner: its size, and its own inset.
 *
 * Here, in the sizing policy, because THREE things read it and two of them
 * must agree to the pixel: the HUD places the corner button with it, the menu
 * sizes its frame with it — the panel's edge is the button's margin, so the
 * mark is the header's leading square rather than a thing floating over the
 * page (ADR 0122) — and the header lays its band at the mark's height.
 * `layout/hud.view.ts` re-exports it for the readouts' own arithmetic.
 *
 * Its margin is smaller than `HUD_MARGIN`: the readouts sit further in because
 * they are tilted and a tilt magnifies a panel outward past its own footprint,
 * while a corner affordance simply wants to read as being IN the corner.
 */
export const MENU_BUTTON_SIZE = 46
export const BUTTON_MARGIN = 28

/**
 * The same mark, sized for a THUMB.
 *
 * 46 px is a comfortable mouse target and a poor finger one — the guideline
 * everybody quotes is 44 and that is the FLOOR, for a control you can afford to
 * miss. This one you cannot: it is the only way into the menu on a phone, and a
 * miss reads as a dead button rather than as a near miss, because nothing else
 * happens when you tap the corner of the sky.
 *
 * The margin comes IN as the button grows, and that is the other half of the
 * report ("the icon seems too low"): a fixed 28 px inset is a twelfth of a
 * laptop's height and a fourteenth of a landscape phone's, so the same number
 * reads as further down the screen on the smaller one. Tighter into the corner
 * is what "in the corner" means at this size.
 *
 * Kept as a pair of constants rather than a scale factor because the two are
 * measured against different things — a fingertip and a frame edge — and tying
 * them together would mean tuning one by moving the other.
 */
export const MENU_BUTTON_SIZE_TOUCH = 56
export const BUTTON_MARGIN_TOUCH = 12

/**
 * Which pair applies. Takes the answer rather than asking `isHandheld()`
 * itself: this file is pure arithmetic so the layout suite can run it in node,
 * and a `matchMedia` call in here would be the one thing it could not.
 */
export function menuButtonBox(touch: boolean): { size: number; margin: number } {
  return touch
    ? { size: MENU_BUTTON_SIZE_TOUCH, margin: BUTTON_MARGIN_TOUCH }
    : { size: MENU_BUTTON_SIZE, margin: BUTTON_MARGIN }
}

/**
 * The menu's design space and magnification for a viewport (ADR 0122).
 *
 * THE PANEL TAKES THE FRAME, less the corner mark's own margin on every side.
 * It used to fill a fraction (0.88) and sit centred, and the band of world
 * past every edge was doing real work: with no material of its own, an inset
 * was the only thing that made the glass read as a surface rather than a
 * page, and the curve needed margin to curve into. The glass has a body and a
 * rim now, which is what carries that reading — so the margin can be the
 * mark's, the mark can be the header's leading square, and the pages get the
 * width back.
 *
 * Measured inside the SAFE area (a notch, a home indicator), so the header
 * cannot slip under a cut-out on a phone; a centred panel on the surface is
 * centred in the safe area, which is what makes "safe minus two margins" land
 * its top-left corner exactly on the button's.
 *
 * No cap on the design width any more. The rows are bounded on their own
 * (`MAX_ROW_W`), which is the thing a cap was protecting; the glass itself
 * spanning an ultrawide is a bezel, not a stretched row.
 */
export function menuFrame(
  frameW: number,
  frameH: number,
  insets: SafeInsets,
  touch: boolean,
): { w: number; h: number; scale: number } {
  const scale = uiScale(frameH)
  const m = menuButtonBox(touch).margin * scale
  const safeW = Math.max(1, frameW - insets.left - insets.right)
  const safeH = Math.max(1, frameH - insets.top - insets.bottom)
  return {
    w: Math.max(1, (safeW - 2 * m) / scale),
    h: Math.max(1, (safeH - 2 * m) / scale),
    scale,
  }
}

/** No notch, no home indicator — a desk. */
export const NO_INSETS: SafeInsets = { left: 0, top: 0, right: 0, bottom: 0 }

/**
 * **The HUD barely scales, and the menu fills the screen. That difference is
 * deliberate — and the mobile correction belongs HERE, not in `uiScale`.**
 *
 * The two surfaces are read in opposite ways. A menu is read deliberately,
 * standing still, and wants to own the screen, so it takes the full
 * {@link uiScale}. A combat readout is caught at the EDGE of vision while you
 * are looking at something else, and it is sized against the player's eye
 * rather than against the window: a magazine count that grows with the monitor
 * stops being peripheral and starts being furniture. Taking the full scale was
 * tried and the HUD was better before it, so the readouts take a damped share.
 *
 * That is also why "the UI is too big on mobile" is a statement about this
 * function alone. The menu and the corner button were right at design size —
 * they are what a player looks AT. It was the health bar and the magazine
 * count, the two things meant to sit at the edge of vision, that took 18 % of
 * a phone's frame height against a desktop's 9 %.
 *
 * ── Why there are two damps ───────────────────────────────────────────────
 *
 * The 0.3 damp was written for screens BIGGER than the reference — every
 * clause of its argument is furniture, the monitor, the 4K display. Applied
 * downward it inverts: at 0.3 a phone's readouts kept 71 of their 84 design
 * pixels on a viewport less than half the reference height. Applied at full
 * strength it overshoots the other way — that was shipped, looked at, and
 * reads as too small. So the two directions are two numbers, which is the
 * honest shape: they were never one decision.
 */
const HUD_SCALE_DAMP = 0.3

/**
 * How much of a SHORT screen's reduction the readouts take. Tuned by looking
 * at it on a phone, which is the only instrument for this: 0.3 (the
 * magnification damp, applied downward) left them at 0.85 and visibly
 * oversized; 1.0 (tracking the window exactly) put them at 0.5 and read as too
 * small. 0.7 lands the health panel at 14 % of a 390 px frame's height,
 * between the two, and is the number to turn if it wants to move again.
 */
const HUD_SHRINK_DAMP = 0.7

/**
 * The legibility floor, and it applies to the READOUTS only.
 *
 * A design pixel may never be physically smaller than it is on a DPR-1 screen
 * at scale 1 — `1 / dpr`, bounded by the same {@link PIXEL_RATIO_CAP} the
 * renderer uses, because pixels it does not draw cannot make type legible.
 * That is what makes shrinking safe here at all: at 0.5 on a 3× phone an 11 px
 * tracked micro-cap is still 16 physical pixels.
 *
 * On a DPR-1 screen this is 1, so the clamp below is inert and `hudScaleAt`
 * reduces to the expression it has always had.
 */
const hudMinScale = (): number => {
  // Headless (the layout tests) has no window and no pixels; DPR 1 is both the
  // honest default and the desktop case.
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  return 1 / Math.min(dpr, PIXEL_RATIO_CAP)
}

/** The scale the combat readouts take: damped hard upward, gently downward,
 *  and never below the physical legibility floor. */
export function hudScaleAt(frameH: number): number {
  const k = clamp(frameH / REF_H, hudMinScale(), MAX_SCALE)
  return k >= 1 ? 1 + (k - 1) * HUD_SCALE_DAMP : 1 + (k - 1) * HUD_SHRINK_DAMP
}
