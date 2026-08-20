/**
 * Combat pad — Xbox face letters, AIM, FIRE in the corner rest.
  *
  * A = jump, B = flashlight (chest lamp), X = use, Y = next weapon.
  * Crouch is double-tap on the walk stick, so it has no mark. FIRE is
  * the big disc (own panel). AIM is the ring left of Y.
 */
import { fill, rect } from '@schizo/ui'
import { INK, INK_DIM, font } from '../tokens.view'
import { padCells, CLUSTER_VERBS, PAD_DRIVE, type PadVerb } from '../layout/hud.view'

const FACE: Partial<Record<PadVerb, string>> = {
  jump: 'A',
  crouch: 'B',
  interact: 'X',
  slotNext: 'Y',
}

export function paintCluster(
  ctx: CanvasRenderingContext2D,
  held: ReadonlySet<string>,
): void {
  const cells = padCells()
  for (const id of CLUSTER_VERBS) {
    const live = held.has(id) || (!!PAD_DRIVE[id] && held.has(PAD_DRIVE[id]!))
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

export function paintFire(ctx: CanvasRenderingContext2D, w: number, h: number, held: boolean): void {
  const cx = w / 2
  const cy = h / 2
  const r = Math.min(w, h) * 0.42
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fillStyle = held ? INK : INK_DIM
  ctx.fill()
}

export function clusterRev(held: ReadonlySet<string>): number {
  let n = 0
  for (let i = 0; i < CLUSTER_VERBS.length; i++) {
    const id = CLUSTER_VERBS[i]!
    const d = PAD_DRIVE[id]
    if (held.has(id) || (d && held.has(d))) n |= 1 << i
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
