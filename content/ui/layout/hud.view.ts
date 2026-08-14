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

import { rect, splitTop, type Rect } from '@schizo/ui'
import { SPACE, TYPE } from '../tokens.view'

/** Panel sizes in CSS px at scale 1. Fixed, never content-driven: a readout
 *  that grew would move a thing the player reads by position. */
export const HUD_SIZE = {
  crosshair: { w: 180, h: 180 },
  vitals: { w: 300, h: 84 },
  ammo: { w: 260, h: 96 },
  notice: { w: 420, h: 40 },
  stats: { w: 320, h: 210 },
} as const

/**
 * Inset from the frame edge, in design px.
 *
 * Generous for two reasons. The outer thirds of an angled panel are read at a
 * shallow angle, so anything in the last few pixels is being read edge-on —
 * and the readouts DRIFT, so a margin is also the headroom the drift moves
 * inside. At 28 they were close enough to the edge that the lag carried them
 * off it while turning; the margin has to be comfortably larger than the
 * drift's own throw.
 */
export const HUD_MARGIN = 44

/**
 * The angle, in degrees.
 *
 * Left-hand panels take a POSITIVE yaw and right-hand ones a negative yaw,
 * which turns each panel's OUTER edge toward the player and its inner edge
 * away. The set then reads as a shallow cockpit wrapped around them rather
 * than as a handful of stickers at random angles — the same concave reading
 * The Division's HUD uses, and the reason its angle looks deliberate.
 */
export const YAW_LEFT = 9
export const YAW_RIGHT = -9
/** Bottom panels sit below eye line, so they tilt back a little to face it. */
export const PITCH_BOTTOM = -5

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
  // Same spread as carry, but it names its key — the difference is the word,
  // which is far more legible than a hue would have been anyway.
  interact: { spread: 11, stroke: 1, arm: 6, prompt: true },
  // Tight and heavy: you already have it. Closing in reads as "held".
  holding: { spread: 5, stroke: 2, arm: 5, prompt: false },
}
