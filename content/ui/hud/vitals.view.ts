/**
 * Health, as a segmented meter and a number.
 *
 * Segmented because a quantised readout is COUNTED at a glance where a
 * continuous bar has to be estimated, and under pressure counting is the
 * faster read — the same reason The Division draws armour as discrete
 * rectangles. The trailing cell carries the fraction so ten points of damage
 * is visible rather than waiting for a boundary.
 *
 * Hidden at full health, which the DOM HUD also did and which is worth keeping
 * as a rule rather than an accident: **the HUD only speaks up once you are
 * hurt.** An interface that is silent when everything is fine is one you learn
 * to trust when it is not.
 */

import { SPACE, TYPE, INK, INK_DIM } from '../tokens.view'
import { bigValue, label, meter } from '../paint/chrome.view'
import { hash } from '@schizo/ui'
import { vitalsLayout } from '../layout/hud.view'

/** Ten cells, which is what you can count without counting. */
const CELLS = 10

export interface VitalsData {
  readonly hp: number
  readonly max: number
}

export function paintVitals(ctx: CanvasRenderingContext2D, w: number, h: number, d: VitalsData): void {
  const L = vitalsLayout(w, h)
  const frac = d.max > 0 ? Math.max(0, Math.min(1, d.hp / d.max)) : 0
  label(ctx, 'Health', L.label.x, L.label.y + TYPE.label, INK_DIM)
  meter(ctx, L.meter, frac, CELLS, INK)
  bigValue(ctx, String(Math.ceil(d.hp)), L.value.x, L.value.y + TYPE.title - SPACE.s1, INK, 'left')
}

export function vitalsRev(d: VitalsData): number {
  // Rounded, because health regenerates continuously: keying the repaint on
  // the raw float would rasterise this panel on every frame of every heal.
  return hash(Math.ceil(d.hp), Math.round(d.max))
}
