/**
 * The reticle — four states, no colour.
 *
 * The old DOM crosshair told them apart with four hues (blue beam, green
 * carry, yellow interact, white holding). COLD LIGHT has no hue, so the states
 * are carried by SPREAD and STROKE instead, and the interact state names its
 * own key rather than implying one — which is more legible than the yellow
 * ever was, and it is device-aware for free.
 */

import { hash, line } from '@schizo/ui'
import { CROSS } from '../layout/hud.view'
import { INK, INK_DIM } from '../tokens.view'
import { label } from '../paint/chrome.view'

export interface CrossData {
  readonly state: string
  /** What to print under the reticle for the interact state — already
   *  resolved for the ACTIVE device, so a pad player is never told to press
   *  E. Empty hides it. */
  readonly promptKey: string
  /** Gun bracket spread in px (see gunSpreadPx), 0 = unarmed / no gun
   *  reticle. Pre-quantized by the caller — this is a rev input. */
  readonly spreadPx: number
  /** The dealing-side marker (DealtMarker.tick), or null. */
  readonly dealt: { kill: boolean; alpha: number } | null
}

const DOT = 2

// --- The gun reticle: four brackets whose spread IS the weapon's live cone.
// The sim republishes its deterministic spread every tick, so these brackets
// are a measurement, not a decoration — they sit tight when an aimed shot is
// promised true, open at the hip, and climb with movement (and the rifle's
// recoil). PX_PER_RAD is the projection stand-in: honest RELATIVE motion at a
// readable scale, capped well inside the panel.
const GUN_BASE = 6 // px the brackets sit at when the cone is exactly 0 — snug, never touching the dot
const PX_PER_RAD = 700 // 0.02 rad of hip cone reads as 14 px of opening
const GUN_MAX = 60 // panel half-width is 90; past this the reticle is noise
const GUN_ARM = 5
const GUN_STROKE = 1

/** Map the weapon's cone (rad) to bracket spread, quantized to 2 px so the
 *  crosshair panel repaints on real changes rather than every frame of an
 *  ease tail. */
export function gunSpreadPx(spread: number): number {
  return Math.min(GUN_MAX, Math.round((GUN_BASE + spread * PX_PER_RAD) / 2) * 2)
}

// --- The dealing-side marker: an X of four diagonal ticks around the dot —
// the one mark in the reticle's vocabulary the brackets can never make, so it
// cannot be mistaken for a state change. A kill draws it longer, heavier and
// slower to fade: the confirm is information, and information needs reading
// time (the damage tick's own rule).
const HIT_FADE = 0.28 // s — a flick; gone before the next shot at any cadence
const KILL_FADE = 0.55
const HIT_R = 7 // px from centre the ticks start…
const HIT_LEN = 7 // …and how far they run
const KILL_R = 8
const KILL_LEN = 12

/** The marker's clock — hud.view.ts pulses it off HudState.dealt and hands
 *  its `tick` to the painter (the DamageWash shape). */
export class DealtMarker {
  private kill = false
  private left = 0
  private len = 1
  pulse(kind: 'hit' | 'kill'): void {
    // A kill outranks: the follow-up hitmarker of the same burst must not
    // downgrade a confirm still on screen.
    if (this.left > 0 && this.kill && kind === 'hit') return
    this.kill = kind === 'kill'
    this.len = this.kill ? KILL_FADE : HIT_FADE
    this.left = this.len
  }
  update(dt: number): void {
    this.left = Math.max(0, this.left - dt)
  }
  get tick(): { kill: boolean; alpha: number } | null {
    return this.left > 0 ? { kill: this.kill, alpha: this.left / this.len } : null
  }
}

export function paintCrosshair(ctx: CanvasRenderingContext2D, w: number, h: number, d: CrossData): void {
  const spec = CROSS[d.state] ?? CROSS.none
  const cx = Math.round(w / 2)
  const cy = Math.round(h / 2)

  // The dot is always there. It is the only mark on screen whose position
  // never changes, and it is what the whole reticle is measured from.
  ctx.fillStyle = INK
  ctx.fillRect(cx - DOT / 2, cy - DOT / 2, DOT, DOT)

  // Which brackets: an interaction state keeps its fixed spec (the prompt is
  // the point there); an armed idle reticle ('none' + a published cone) draws
  // the LIVE spread instead.
  const gun = spec.spread === 0 && d.spreadPx > 0
  const s = gun ? d.spreadPx : spec.spread
  const a = gun ? GUN_ARM : spec.arm
  const t = gun ? GUN_STROKE : spec.stroke
  if (s > 0) {
    // Four corner brackets. Two strokes each, drawn from the corner outward,
    // so the shape opens rather than growing.
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const x = cx + sx * s
      const y = cy + sy * s
      line(ctx, x, y, x + sx * a, y, INK, t)
      line(ctx, x, y, x, y + sy * a, INK, t)
    }
  }

  if (d.dealt) {
    // The X rides INSIDE the brackets at a fixed radius — spread says where
    // the next shot may go, the marker says where the last one landed, and
    // tying the two together would make both lie.
    const r = d.dealt.kill ? KILL_R : HIT_R
    const len = d.dealt.kill ? KILL_LEN : HIT_LEN
    const tk = d.dealt.kill ? 3 : 2
    ctx.globalAlpha = d.dealt.alpha
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      line(ctx, cx + sx * r, cy + sy * r, cx + sx * (r + len), cy + sy * (r + len), INK, tk)
    }
    ctx.globalAlpha = 1
  }

  if (spec.prompt && d.promptKey) {
    label(ctx, d.promptKey, cx, cy + s + a + 16, INK_DIM, 'center')
  }
}

/** Everything that can change what this draws, as one number. A panel repaints
 *  only when its `rev` moves, so this is what stands between a still frame and
 *  a full canvas rasterise. */
export function crossRev(d: CrossData): number {
  // The marker's fade is quantized into the rev (the damage tick's trick) so
  // its animation repaints in steps rather than every frame.
  const dealt = d.dealt ? (d.dealt.kill ? 1000 : 500) + Math.round(d.dealt.alpha * 20) : 0
  return hash(d.state, d.promptKey, d.spreadPx, dealt)
}

