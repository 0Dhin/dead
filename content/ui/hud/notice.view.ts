/**
 * The notice strip — one line, bottom-centre, for a thing that has silently
 * changed under the player.
 *
 * Its one consumer today is the wheel claim: the place palette and the beam
 * reach quietly repurpose the wheel, and with the mode hidden behind a closed
 * panel that reads as "zoom randomly broke". Naming the claimant and the way
 * back is the entire job.
 *
 * It is a strip rather than a pill because a pill is a shape, and this design
 * has no shapes — a rule above the text says the same thing in one line.
 */

import { INK_DIM, INK_FAINT, TYPE } from '../tokens.view'
import { rule } from '../paint/chrome.view'
import { drawClipped, rect } from '@schizo/ui'
import { font } from '../tokens.view'

export function paintNotice(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  text: string,
  opts?: { alpha?: number; whisper?: boolean },
): void {
  if (!text) return
  const alpha = opts?.alpha ?? 1
  if (alpha <= 0.01) return
  ctx.save()
  ctx.globalAlpha = alpha
  const r = rect(0, h - TYPE.name - 10, w, TYPE.name + 10)
  if (!opts?.whisper) rule(ctx, r, 'row')
  drawClipped(ctx, text, w / 2, h - 6, w - 24, {
    font: font('name'),
    fill: opts?.whisper ? INK_FAINT : INK_DIM,
    align: 'center',
  })
  ctx.restore()
}

