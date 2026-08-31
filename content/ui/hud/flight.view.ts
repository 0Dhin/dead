/**
 * The jetpack's tank — the same segmented meter as health, in the same corner,
 * for the same reason (ADR 0076).
 *
 * ── WHY IT LOOKS LIKE VITALS ──
 *
 * It is the second resource this game asks you to watch, and the first one
 * taught the player how a resource reads here: ten cells, counted rather than
 * estimated, with the trailing cell carrying the fraction. Inventing a second
 * visual language for the second resource would cost the player a lesson and
 * buy nothing. It stacks directly above health, so the bottom-left corner is
 * "what am I running out of" and there is one place to look.
 *
 * ── AND WHY IT HIDES ──
 *
 * `vitals.view.ts` states the rule: **the HUD only speaks up once you are
 * hurt.** The same rule, one resource over — a full tank says nothing, and the
 * gauge appears when you take off or when you land with the tank still
 * refilling. Not owning a pack means it never appears at all, which is the
 * whole of "no readout for a thing you do not have".
 *
 * The one place it deliberately DOES shout: empty. A tank that runs dry drops
 * you out of the sky, and the frames before that are the frames the number has
 * to be readable in — so the label swaps rather than the ink, which is the
 * achromatic UI's only way to raise its voice.
 */

import { SPACE, TYPE, INK, INK_DIM, INK_FAINT } from '../tokens.view'
import { bigValue, label, meter } from '../paint/chrome.view'
import { hash } from '@schizo/ui'
import { vitalsLayout } from '../layout/hud.view'

/** Ten cells, matching Health — the two read as one instrument. */
const CELLS = 10

/** Below this the tank is about to cut out; the label says so. A tenth is one
 *  whole cell, so the word changes on a boundary the eye already sees. */
const LOW = 0.1

export interface FlightData {
  readonly fuel: number
  readonly flying: boolean
}

export function paintFlight(ctx: CanvasRenderingContext2D, w: number, h: number, d: FlightData): void {
  const L = vitalsLayout(w, h)
  const frac = Math.max(0, Math.min(1, d.fuel))
  const low = frac <= LOW
  // Idle on the ground with a part tank, the readout is REFILLING and there is
  // nothing to act on — a tier back, the same move the magazine makes while it
  // is reloading. Low is never dimmed, airborne or not: it is the one state
  // you have to read.
  const tone = d.flying || low ? INK : INK_FAINT
  label(ctx, low ? 'Thrust — low' : d.flying ? 'Thrust' : 'Refuelling', L.label.x, L.label.y + TYPE.label, INK_DIM)
  meter(ctx, L.meter, frac, CELLS, tone)
  bigValue(ctx, `${Math.round(frac * 100)}%`, L.value.x, L.value.y + TYPE.title - SPACE.s1, tone, 'left')
}

export function flightRev(d: FlightData): number {
  // Quantised to the percent the readout actually prints. The tank moves every
  // tick of a flight, so keying on the raw float would rasterise this panel on
  // every frame of every takeoff — the lesson `vitalsRev` records about regen.
  return hash(Math.round(d.fuel * 100), d.flying ? 1 : 0)
}
