/**
 * Where every mark on the combat HUD goes. Pure arithmetic — no canvas, no
 * three, no DOM, so `site/test/ui-layout.test.ts` can assert the whole thing
 * fits at every scale in a millisecond.
 *
 * Each readout is its own small panel rather than one big one, and that is a
 * cost decision as much as a compositional one: a panel repaints as a unit, so
 * a magazine that ticks down every shot would otherwise drag the health bar,
 * the notice pill and the crosshair through a full canvas rasterise with it.
 */

import { rect, splitTop, type Rect, type SafeInsets } from '@schizo/ui'
import { SPACE, TYPE } from '../tokens.view'
import { hudScaleAt, uiScale } from './scale.view'

/** The bottom-left readout size, shared by the two that stack there. */
const READOUT = { w: 300, h: 84 }

/** Panel sizes in CSS px at scale 1. Fixed, never content-driven: a readout
 *  that grew would move a thing the player reads by position. */
export const HUD_SIZE = {
  crosshair: { w: 180, h: 180 },
  // Health, and the jetpack tank stacked directly above it — ONE size, named
  // twice. They must match: the two read as one instrument, and the tank's
  // panel offsets itself by `vitals.h`, so a divergence would overlap them
  // (ADR 0076).
  vitals: READOUT,
  flight: READOUT,
  ammo: { w: 260, h: 96 },
  notice: { w: 420, h: 40 },
  // 372 → 456: the CPU breakdown (sim/rig/avatars/cpu) added four rows at
  // ROW 21. The panel CLIPS rather than reflows (nothing here reflows, by
  // design), so a readout added without paying for its height is a readout
  // nobody can see.
  stats: { w: 306, h: 456 },
  // Top-RIGHT round card, and small: three short rows against the edge. It was
  // 260×92 centred, which is a lot of glass for two numbers and a bar.
  wave: { w: 150, h: 56 },
} as const

/**
 * Inset from the frame edge, in design px.
 *
 * **A tilted panel does not stay inside its own footprint, and the margin has
 * to pay for that.** Yawing by `a` brings the near half of a panel
 * `(w/2)·sin(a)` closer to the camera, and since projected size goes as `1/z`
 * that half is magnified — its outer edge moves further out than the layout
 * says. Measured on the health readout at 16°: a 44 px margin rendered as
 * about 14, which is not clipped but reads as nearly clipped.
 *
 * The arithmetic, for the next time an angle moves: at `DIST` 10 with a
 * 300-design-px panel the near edge gains ~5 %, which on a readout centred
 * ~590 px off-axis is ~30 px of outward drift. 60 leaves ~30 visible, which is
 * a margin you can see.
 */
export const HUD_MARGIN = 60

/**
 * The brand mark in the frame's corner: its size, and its own inset.
 *
 * Here rather than beside its painter because both the HUD (which places it)
 * and the MENU (which steps its header aside for it) need the numbers — and
 * with them next to the painter those two folders imported each other, which
 * is a cycle for two integers.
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
 * The combat pad — a console face diamond, AIM, a lamp, and FIRE in the
 * thumb-rest corner (the shoot disc is not on the diamond).
 *
 *   LT aim    Y next     (lamp where RT used to sit)
  *          X use    B light
  *             A jump
  *                          FIRE  ← bottom-right rest
  *
  * B is the flashlight (head lamp, works unarmed). Crouch is double-tap
  * left stick. X is interact: a tap and a hold are both Use (equip / board / doors).
 *
 * While driving, the same marks remap (fire→throttle, aim→brake,
 * X→exit, A→handbrake, lamp→headlights). Letters stay.
 */
export const PAD_FACE = 40
export const PAD_FIRE = 60
export const PAD_AIM = 36
/** Centre-to-centre. 18 kissed the rings; 28 leaves a thumb of air. */
export const PAD_REACH = 34
export const PAD_MARGIN = 22
/** Extra bezel so FIRE is not in the phone's swipe edge. */
export const PAD_FIRE_BEZEL = 24
export const PAD_GAP = 16
/** Left/right breathing room so a disc is not cropped by the quad. */
export const PAD_INSET = 10
/** Travel the floating well reports. Matches the touch radius, roughly. */
export const PAD_STICK = 120

const FACE_SPAN = PAD_FACE + PAD_REACH * 2
/** Face diamond + AIM + lamp. FIRE is its own corner disc. */
export const PAD_CLUSTER = {
  w: PAD_INSET * 2 + PAD_AIM + PAD_GAP + FACE_SPAN + PAD_GAP + PAD_AIM,
  h: FACE_SPAN,
} as const

/**
 * Below the UI reference (820) `uiScale` is 1, so a tablet landscape and a
 * phone landscape used to share 32 px discs. Grow with height once the
 * frame is taller than a phone-landscape, then padLayout clamps
 * to the wave↔ammo slot so 640×360 still clears the card.
 */
const PAD_REF_H = 520

/** Cluster stacked over the fire disc, magazine above the cluster — one
 *  right-edge column, bottom-up: fire → cluster → ammo. The fit reserves this
 *  shrunken height so the column clears the wave card; reserving the FULL
 *  height here is what previously shrank the diamond. */
export const AMMO_HANDHELD_SCALE = 0.8

function padFit(fw: number, fh: number, padScale: number): number {
  const want = Math.max(uiScale(fh), fh / PAD_REF_H) * padScale
  const hk = hudScaleAt(fh)
  // Ammo is hud-scaled, not pad-scaled — subtracting it from room (not
  // folding it into `column`) is what keeps k from eating the magazine.
  const ammoH = HUD_SIZE.ammo.h * hk * AMMO_HANDHELD_SCALE
  const column =
    PAD_CLUSTER.h + PAD_GAP + PAD_FIRE + PAD_MARGIN + PAD_FIRE_BEZEL + PAD_GAP
  const top = HUD_MARGIN * hk + HUD_SIZE.wave.h * hk + PAD_GAP * hk
  const room = fh - top - ammoH
  return Math.max(0.1, Math.min(want, room / column, (fw * 0.48) / Math.max(PAD_CLUSTER.w, PAD_FIRE)))
}

export const CLUSTER_VERBS = ['jump', 'crouch', 'interact', 'slotNext', 'aim'] as const
export const PAD_VERBS = [...CLUSTER_VERBS, 'fire'] as const
export type PadVerb = (typeof PAD_VERBS)[number]

/** On-foot mark → driving verb. Same plates, vehicle context. */
export const PAD_DRIVE: Partial<Record<PadVerb, string>> = {
  jump: 'handbrake',
  interact: 'exitVehicle',
  aim: 'brake',
  fire: 'throttle',
}

/** Design-px cells inside the cluster panel (top-left origin). FIRE is not here. */
export function padCells(): Record<(typeof CLUSTER_VERBS)[number], Rect> {
  const face = PAD_FACE
  const half = face / 2
  const pad = PAD_INSET
  const dx = pad + PAD_AIM + PAD_GAP + half + PAD_REACH
  const dy = FACE_SPAN / 2 + 1
  const yRow = dy - PAD_REACH
  return {
    slotNext: rect(dx - half, yRow - half, face, face),
    // Xbox diamond: X on the LEFT, B on the RIGHT.
    interact: rect(dx - PAD_REACH - half, dy - half, face, face),
    crouch: rect(dx + PAD_REACH - half, dy - half, face, face),
    jump: rect(dx - half, dy + PAD_REACH - half, face, face),
    aim: rect(pad, yRow - PAD_AIM / 2, PAD_AIM, PAD_AIM),
  }
}

export function padVerbAt(x: number, y: number): PadVerb | null {
  const cells = padCells()
  let best: PadVerb | null = null
  let bestD = Infinity
  for (const id of CLUSTER_VERBS) {
    const c = cells[id]
    const cx = c.x + c.w / 2
    const cy = c.y + c.h / 2
    const reach = (Math.min(c.w, c.h) / 2 + 10) ** 2
    const d = (x - cx) ** 2 + (y - cy) ** 2
    if (d < reach && d < bestD) {
      bestD = d
      best = id
    }
  }
  return best
}

export interface PadLayout {
  readonly jump: Rect
  readonly crouch: Rect
  readonly interact: Rect
  readonly slotNext: Rect
  readonly aim: Rect
  readonly fire: Rect
  readonly cluster: Rect
}

/** Screen-space boxes. ONE right-edge column (see `padFit`): the diamond
 *  hangs under the wave card, the magazine sits under it, the fire disc
 *  rests on the bezel at the bottom — everything right-aligned to the same
 *  edge, so nothing floats mid-screen and the ammo reads right above the
 *  shoot thumb's rest. */
export function padLayout(fw: number, fh: number, padScale = 1): PadLayout {
  const k = padFit(fw, fh, padScale)
  const g = PAD_GAP * k
  const clusterW = PAD_CLUSTER.w * k
  const clusterH = PAD_CLUSTER.h * k
  // Right edge for the pad marks — inside the bezel, at the frame edge.
  const right = fw - (PAD_MARGIN + PAD_FIRE_BEZEL) * k
  // Bottom-up: fire on the bezel, cluster above it. Magazine is placed by
  // the HUD above the cluster — hanging the diamond from the desktop ammo
  // slot shoved both into the wave card.
  const fire = rect(right - PAD_FIRE * k, fh - (PAD_MARGIN + PAD_FIRE_BEZEL) * k - PAD_FIRE * k, PAD_FIRE * k, PAD_FIRE * k)
  const cluster = rect(right - clusterW, fire.y - g - clusterH, clusterW, clusterH)
  const cells = padCells()
  const placed = (id: (typeof CLUSTER_VERBS)[number]) =>
    rect(cluster.x + cells[id].x * k, cluster.y + cells[id].y * k, cells[id].w * k, cells[id].h * k)
  return {
      jump: placed('jump'),
      crouch: placed('crouch'),
      interact: placed('interact'),
      slotNext: placed('slotNext'),
      aim: placed('aim'),
      fire,
      cluster,
    }
}

/**
 * The angle, in degrees — **the whole effect, now that nothing moves.**
 *
 * Left-hand panels take a POSITIVE yaw and right-hand ones a negative yaw,
 * which turns each panel's OUTER edge toward the player and its inner edge
 * away. The set reads as a shallow cockpit wrapped around them rather than as
 * a handful of stickers at random angles — the same concave reading The
 * Division's HUD uses, and the reason its angle looks deliberate.
 *
 * Pushed from 9° to 16°. At 9 the tilt worked subliminally while a damped
 * look-lag carried the visible half of the effect; with that lag gone (ADR
 * 0017's addendum) the angle has to carry it alone, and it can — a static
 * angle reads as PLACEMENT, which is what makes a readout feel mounted in the
 * scene rather than stuck on the glass.
 *
 * Not further, and the limit is legibility rather than taste: past ~20° the
 * far edge of a panel is read at a shallow enough angle that tracked micro-caps
 * begin to mush, which is the ancestor's whole lesson about type on geometry.
 */
export const YAW_LEFT = 16
export const YAW_RIGHT = -16
/** Bottom panels sit below eye line, so they tilt back to face it. */
export const PITCH_BOTTOM = -10

/**
 * How much the readouts bow.
 *
 * The menu has had a curve from the start and the readouts were flat, so they
 * were tilted but not *curved glass* — and the chromatic fringe, which only
 * exists on a bend, never applied to them at all. A gentle bow gives them the
 * same material as the menu, so the interface reads as one system seen from
 * different angles rather than as two treatments.
 *
 * Gentler than the menu's, because these are small panels read at a glance and
 * a curve costs a little legibility at the ends of every line — but not much
 * gentler: the bend is the material, and a readout that barely curves reads as
 * a flat sticker that happens to be rotated.
 */
export const HUD_BOW = 0.22

export interface VitalsLayout {
  readonly label: Rect
  readonly meter: Rect
  readonly value: Rect
}

export function vitalsLayout(w: number, h: number): VitalsLayout {
  const body = rect(0, 0, w, h)
  const [head, rest] = splitTop(body, TYPE.label + SPACE.s2, SPACE.s2)
  return {
    label: head,
    meter: rect(rest.x, rest.y, rest.w, 14),
    value: rect(rest.x, rest.y + 14 + SPACE.s2, rest.w, TYPE.title),
  }
}

export interface AmmoLayout {
  readonly label: Rect
  readonly mag: Rect
  readonly reserve: Rect
}

export interface WaveLayout {
  /** The numeral's row. The LABEL shares this baseline, placed to its left at
   *  paint time off the numeral's measured width — so "WAVE 7" reads as one
   *  mark rather than a stack, which is the whole of the space saving. */
  readonly wave: Rect
  /** Round progress while fighting; the breather countdown between rounds.
   *  Tall enough for a live number — the bar is a 3 px mark *inside* this
   *  row, not the row itself. A 3 px row was why "15s" sat on the score. */
  readonly meter: Rect
  readonly points: Rect
}

/**
 * WAVE — three short rows against the right edge, and nothing else.
 *
 *     WAVE 7      label and numeral on ONE baseline
 *     ▮▮▮▮▯▯▯▯    progress
 *        2 310    score
 *
 * It was a centred masthead with a hairline under it. Three things went:
 *
 * · THE RULE. It separated an identity from a datum that were already
 *   separated by being different sizes in different tiers — a mark that
 *   describes a distinction the type is making anyway is ornament, and this
 *   design's whole argument is that it has none.
 * · THE CENTRE. Right-aligned now, against the frame edge, like the magazine.
 *   Numbers that change grow AWAY from the edge rather than pushing at it.
 * · THE PADDING. `07` existed because a centred numeral changing width shifts
 *   the whole mark sideways; against a right edge with tabular figures it
 *   cannot, so the zero was doing nothing but taking space.
 *
 * The label sharing the numeral's baseline is what actually shrinks it: a row
 * of tracked micro-caps was a fifth of the card's height to say a word that
 * fits beside the number.
 */
export function waveLayout(w: number, h: number): WaveLayout {
  const body = rect(0, 0, w, h)
  const meterY = body.y + TYPE.title + SPACE.s1
  return {
    wave: rect(body.x, body.y, body.w, TYPE.title),
    meter: rect(body.x, meterY, body.w, TYPE.value),
    points: rect(body.x, meterY + TYPE.value + SPACE.s1, body.w, TYPE.value),
  }
}

/** Height of the progress bar. Matches the vitals meters — one instrument
 *  vocabulary across the HUD, not two. The row it sits in is `TYPE.value`,
 *  because the breather paints a countdown in this same slot. */
export const WAVE_METER_H = 3

export function ammoLayout(w: number, h: number): AmmoLayout {
  const body = rect(0, 0, w, h)
  const [head, rest] = splitTop(body, TYPE.label + SPACE.s2, SPACE.s2)
  return {
    label: head,
    // Right-aligned: the magazine is the number that changes, and a number
    // that changes width should grow away from the frame edge, not toward it.
    mag: rect(rest.x, rest.y, rest.w, TYPE.hero),
    reserve: rect(rest.x, rest.y + TYPE.hero + SPACE.s1, rest.w, TYPE.value),
  }
}

/**
 * Crosshair geometry, all relative to the panel's centre.
 *
 * The four cursor states are told apart by SPREAD and STROKE, never by colour
 * — there is no hue anywhere in this UI, so the shape has to carry it. That is
 * the one place the achromatic decision costs design work rather than saving
 * it, and this table is the whole of it.
 */
export interface CrossSpec {
  readonly spread: number
  readonly stroke: number
  readonly arm: number
  /** Show the bound-key glyph under the reticle. */
  readonly prompt: boolean
}

export const CROSS: Record<string, CrossSpec> = {
  none: { spread: 0, stroke: 0, arm: 0, prompt: false },
  // Wide and heavy — a beam tool reaches, so the reticle opens up.
  beam: { spread: 13, stroke: 2, arm: 7, prompt: false },
  // Mid spread, light stroke: something is carryable but not held.
  carry: { spread: 9, stroke: 1, arm: 6, prompt: false },
  // Same spread as carry, but it names its key AND what the key will do — the
  // difference is the word, which is far more legible than a hue would have
  // been anyway.
  //
  // ONE row for all four interact flavours (equip / wear / board / interact),
  // because the reticle draws them identically: the split (ADR 0021) exists so
  // the prompt can read "E  Equip" rather than a bare "E", not so the reticle
  // can teach a four-shape code nobody asked for. `hud.view.ts` collapses them
  // to this key — four identical rows here would be four places to keep in
  // step for a difference that does not exist.
  interact: { spread: 11, stroke: 1, arm: 6, prompt: true },
  // Tight and heavy: you already have it. Closing in reads as "held".
  holding: { spread: 5, stroke: 2, arm: 5, prompt: false },
}

// ── The safe area ──────────────────────────────────────────────────────────

const NO_INSETS: SafeInsets = { left: 0, top: 0, right: 0, bottom: 0 }

/** A CSS length as read back from `getComputedStyle` — "44px", or nothing
 *  on a browser that has never heard of the property — to a non-negative
 *  number of pixels. Pure, so the site test can hold it. */
export function parseInsets(left: string, top: string, right: string, bottom: string): SafeInsets {
  const px = (v: string): number => {
    const n = Number.parseFloat(v)
    return Number.isFinite(n) && n > 0 ? n : 0
  }
  return { left: px(left), top: px(top), right: px(right), bottom: px(bottom) }
}

let probe: HTMLElement | null = null

/**
 * How far each screen edge is under a notch, a rounded corner or a home
 * indicator, in CSS px — for the surface to anchor the readouts inside
 * (`UiSurface.resize`).
 *
 * `viewport-fit=cover` (site/index.html) lets the canvas reach under the
 * notch, which is what a fullscreen game wants and exactly what puts the
 * health readout behind it. The browser's only answer is the CSS
 * `env(safe-area-inset-*)` functions, which cannot be read from script
 * directly — so a hidden element is padded by them once and its computed
 * padding read back on every resize. Zero everywhere on a desk, and on any
 * browser without the environment variables.
 */
export function safeInsets(): SafeInsets {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return NO_INSETS
  if (probe === null) {
    probe = document.createElement('div')
    probe.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;' +
      'padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)'
    document.body.appendChild(probe)
  }
  const cs = getComputedStyle(probe)
  return parseInsets(cs.paddingLeft, cs.paddingTop, cs.paddingRight, cs.paddingBottom)
}
