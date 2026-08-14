/**
 * The magazine, and the speedometer that shares its corner.
 *
 * They share deliberately: you cannot drive and wield, so the corner is never
 * contested and the player only ever learns one place to look for "the big
 * number about the thing in my hands". The DOM HUD made the same call.
 *
 * The magazine is the one `hero`-sized numeral in the game. That ratio — 40px
 * mono against an 11px tracked cap — is most of what carries hierarchy in a UI
 * with no colour to spend.
 */

import { SPACE, TYPE, INK, INK_DIM, INK_FAINT } from '../tokens.view'
import { hero, label, value } from '../paint/chrome.view'
import { hash } from '@schizo/ui'
import { ammoLayout } from '../layout/hud.view'

export interface AmmoData {
  readonly mag: number
  readonly size: number
  readonly reloading: boolean
}

export function paintAmmo(ctx: CanvasRenderingContext2D, w: number, h: number, d: AmmoData): void {
  const L = ammoLayout(w, h)
  // The whole readout drops a tier while the mag swaps — it is briefly not
  // telling you anything you can act on, and saying so is more useful than a
  // number that looks live and is not.
  const tone = d.reloading ? INK_FAINT : INK
  label(ctx, d.reloading ? 'Reloading' : 'Magazine', L.label.x + L.label.w, L.label.y + TYPE.label, INK_DIM, 'right')
  hero(ctx, String(d.mag), L.mag.x + L.mag.w, L.mag.y + TYPE.hero - SPACE.s1, tone, 'right')
  value(ctx, `/ ${d.size}`, L.reserve.x + L.reserve.w, L.reserve.y + TYPE.value, INK_DIM, 'right')
}

export function ammoRev(d: AmmoData): number {
  return hash(d.mag, d.size, d.reloading)
}

export function paintSpeed(ctx: CanvasRenderingContext2D, w: number, h: number, kmh: number): void {
  const L = ammoLayout(w, h)
  label(ctx, 'Speed', L.label.x + L.label.w, L.label.y + TYPE.label, INK_DIM, 'right')
  hero(ctx, String(kmh), L.mag.x + L.mag.w, L.mag.y + TYPE.hero - SPACE.s1, INK, 'right')
  value(ctx, 'km/h', L.reserve.x + L.reserve.w, L.reserve.y + TYPE.value, INK_DIM, 'right')
}
