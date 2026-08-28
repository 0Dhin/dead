/**
 * The reticle — four states, no colour.
 *
 * The old DOM crosshair told them apart with four hues (blue beam, green
 * carry, yellow interact, white holding). COLD LIGHT has no hue, so the states
 * are carried by SPREAD and STROKE instead, and the interact state names its
 * own key rather than implying one — which is more legible than the yellow
 * ever was, and it is device-aware for free.
 *
 * Every mark here also carries a CONTOUR under it (ADR 0071): the reticle is
 * read on the frame the muzzle flash blooms behind it.
 */

import { hash } from '@schizo/ui'
import { CROSS } from '../layout/hud.view'
import { CONTOUR, INK, INK_DIM } from '../tokens.view'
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

/** How far the contour stands proud of its mark, every side (px). One pixel
 *  separates a mark from a bloom; two starts reading as an outline. */
const CONTOUR_PAD = 1

/**
 * One `beginPath`/`stroke` for a whole set of segments, because `line()` in
 * `@schizo/ui` composites each call separately — and a PARTIALLY transparent
 * colour drawn twice is not the same colour. The contour is 0.6 alpha, so two
 * overlapping strokes gave `1 − 0.4² = 0.84` where they crossed: a visibly
 * darker knuckle at every bracket corner, and 0.94 with a hitmarker over it.
 * Stroking one path composites the union exactly once.
 *
 * The half-pixel offset is `line()`'s own rule, kept identical so the contour
 * and the ink land on the same grid.
 */
function strokeAll(
  ctx: CanvasRenderingContext2D,
  segs: readonly (readonly [number, number, number, number])[],
  color: string,
  width: number,
): void {
  const off = width % 2 === 1 ? 0.5 : 0
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.beginPath()
  for (const [x0, y0, x1, y1] of segs) {
    ctx.moveTo(Math.round(x0) + (y0 === y1 ? 0 : off), Math.round(y0) + (x0 === x1 ? 0 : off))
    ctx.lineTo(Math.round(x1) + (y0 === y1 ? 0 : off), Math.round(y1) + (x0 === x1 ? 0 : off))
  }
  ctx.stroke()
}

const CORNERS = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
] as const

export function paintCrosshair(ctx: CanvasRenderingContext2D, w: number, h: number, d: CrossData): void {
  const spec = CROSS[d.state] ?? CROSS.none
  const cx = Math.round(w / 2)
  const cy = Math.round(h / 2)

  // Which brackets: an interaction state keeps its fixed spec (the prompt is
  // the point there); an armed idle reticle ('none' + a published cone) draws
  // the LIVE spread instead.
  const gun = spec.spread === 0 && d.spreadPx > 0
  const s = gun ? d.spreadPx : spec.spread
  const a = gun ? GUN_ARM : spec.arm
  const t = gun ? GUN_STROKE : spec.stroke

  // Every centre mark draws TWICE: its CONTOUR one pixel proud, then its ink
  // over it. Contours for ALL of them land before any ink, or the hitmarker's
  // contour cuts the bracket ink it crosses at the corner — reachable at a
  // snug gun reticle, where the brackets sit at 6 px and the marker starts at
  // 7. See CONTOUR (ADR 0071) for why the reticle gets a ground at all.
  const P = CONTOUR_PAD
  type Seg = readonly [number, number, number, number]
  const bracketSegs = (pad: number): Seg[] => {
    const out: Seg[] = []
    for (const [sx, sy] of CORNERS) {
      const x = cx + sx * s
      const y = cy + sy * s
      out.push([x - sx * pad, y, x + sx * (a + pad), y])
      out.push([x, y - sy * pad, x, y + sy * (a + pad)])
    }
    return out
  }
  const dealt = d.dealt
  const r = dealt ? (dealt.kill ? KILL_R : HIT_R) : 0
  const len = dealt ? (dealt.kill ? KILL_LEN : HIT_LEN) : 0
  const tk = dealt ? (dealt.kill ? 3 : 2) : 0
  // The X rides INSIDE the brackets at a fixed radius — spread says where the
  // next shot may go, the marker says where the last one landed, and tying the
  // two together would make both lie.
  const tickSegs = (pad: number): Seg[] =>
    CORNERS.map(([sx, sy]) => [
      cx + sx * (r - pad), cy + sy * (r - pad),
      cx + sx * (r + len + pad), cy + sy * (r + len + pad),
    ] as const)

  // --- every contour…
  ctx.fillStyle = CONTOUR
  ctx.fillRect(cx - DOT / 2 - P, cy - DOT / 2 - P, DOT + P * 2, DOT + P * 2)
  if (s > 0) strokeAll(ctx, bracketSegs(P), CONTOUR, t + P * 2)
  if (dealt) {
    ctx.globalAlpha = dealt.alpha
    strokeAll(ctx, tickSegs(P), CONTOUR, tk + P * 2)
    ctx.globalAlpha = 1
  }

  // --- …then every ink.
  // The dot is always there. It is the only mark on screen whose position
  // never changes, and it is what the whole reticle is measured from.
  ctx.fillStyle = INK
  ctx.fillRect(cx - DOT / 2, cy - DOT / 2, DOT, DOT)
  // Four corner brackets. Two strokes each, drawn from the corner outward, so
  // the shape opens rather than growing.
  if (s > 0) strokeAll(ctx, bracketSegs(0), INK, t)
  if (dealt) {
    ctx.globalAlpha = dealt.alpha
    strokeAll(ctx, tickSegs(0), INK, tk)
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

