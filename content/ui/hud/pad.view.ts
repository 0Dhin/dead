/**
 * Combat pad — Xbox face buttons and two trigger circles.
 *
 * Circles with A / B / X / Y, not a grid of icons. FIRE is the big
 * right disc (RT). AIM is the ring left of Y — inward, not stacked
 * on FIRE. The stick is a separate well under the walking thumb.
 */
import { fill, rect } from '@schizo/ui'
import { INK, INK_DIM, font } from '../tokens.view'
import { padCells, PAD_VERBS, type PadVerb } from '../layout/hud.view'

const FACE: Partial<Record<PadVerb, string>> = {
  jump: 'A',
  crouch: 'B',
  reload: 'X',
  slotNext: 'Y',
}

export function paintCluster(
  ctx: CanvasRenderingContext2D,
  held: ReadonlySet<string>,
): void {
  const cells = padCells()
  for (const id of PAD_VERBS) {
    const live = held.has(id)
    paintMark(
      ctx,
      cells[id].x + cells[id].w / 2,
      cells[id].y + cells[id].h / 2,
      Math.min(cells[id].w, cells[id].h) / 2,
      id,
      live ? INK : INK_DIM,
      live,
    )
  }
}

export function clusterRev(held: ReadonlySet<string>): number {
  let n = 0
  for (let i = 0; i < PAD_VERBS.length; i++) {
    if (held.has(PAD_VERBS[i]!)) n |= 1 << i
  }
  return n
}

export function paintStick(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  mx: number,
  my: number,
): void {
  const cx = w / 2
  const cy = h / 2
  const r = Math.min(w, h) * 0.42
  ring(ctx, cx, cy, r, INK_DIM, 1.5)
  const travel = r * 0.62
  const nub = r * 0.28
  fill(ctx, rect(cx + mx * travel - nub, cy + my * travel - nub, nub * 2, nub * 2), INK)
}

export function stickRev(mx: number, my: number): number {
  return Math.round(mx * 24) * 49 + Math.round(my * 24)
}

function paintMark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  kind: PadVerb,
  tone: string,
  held: boolean,
): void {
  const w = held ? 2.4 : 1.5
  if (kind === 'fire') {
    ctx.beginPath()
    ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2)
    ctx.fillStyle = tone
    ctx.fill()
    return
  }
  if (kind === 'aim') {
    ring(ctx, cx, cy, r * 0.78, tone, w)
    ring(ctx, cx, cy, r * 0.28, tone, 1)
    return
  }
  ring(ctx, cx, cy, r * 0.82, tone, w)
  const glyph = FACE[kind]
  if (!glyph) return
  ctx.font = font('label', held ? 'strong' : 'medium')
  ctx.fillStyle = tone
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(glyph, cx, cy + 0.5)
}

function ring(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  tone: string,
  width: number,
): void {
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.strokeStyle = tone
  ctx.lineWidth = width
  ctx.stroke()
}