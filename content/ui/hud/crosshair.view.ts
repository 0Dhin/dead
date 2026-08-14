/**
 * The reticle — four states, no colour.
 *
 * The old DOM crosshair told them apart with four hues (blue beam, green
 * carry, yellow interact, white holding). COLD LIGHT has no hue, so the states
 * are carried by SPREAD and STROKE instead, and the interact state names its
 * own key rather than implying one — which is more legible than the yellow
 * ever was, and it is device-aware for free.
 */

import { line, type Rect } from '@schizo/ui'
import { CROSS } from '../layout/hud.view'
import { INK, INK_DIM } from '../tokens.view'
import { label } from '../paint/chrome.view'

export interface CrossData {
  readonly state: string
  /** What to print under the reticle for the interact state — already
   *  resolved for the ACTIVE device, so a pad player is never told to press
   *  E. Empty hides it. */
  readonly promptKey: string
}

const DOT = 2

export function paintCrosshair(ctx: CanvasRenderingContext2D, w: number, h: number, d: CrossData): void {
  const spec = CROSS[d.state] ?? CROSS.none
  const cx = Math.round(w / 2)
  const cy = Math.round(h / 2)

  // The dot is always there. It is the only mark on screen whose position
  // never changes, and it is what the whole reticle is measured from.
  ctx.fillStyle = INK
  ctx.fillRect(cx - DOT / 2, cy - DOT / 2, DOT, DOT)
  if (spec.spread === 0) return

  // Four corner brackets. Two strokes each, drawn from the corner outward, so
  // the shape opens rather than growing.
  const s = spec.spread
  const a = spec.arm
  const t = spec.stroke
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

  if (spec.prompt && d.promptKey) {
    label(ctx, d.promptKey, cx, cy + s + a + 16, INK_DIM, 'center')
  }
}

/** Everything that can change what this draws, as one number. A panel repaints
 *  only when its `rev` moves, so this is what stands between a still frame and
 *  a full canvas rasterise. */
export function crossRev(d: CrossData): number {
  let h = 0
  const s = `${d.state}|${d.promptKey}`
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return h
}

export type { Rect }
