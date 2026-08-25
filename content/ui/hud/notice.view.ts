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

/**
 * A SYSTEM notice for the opening seconds of a session — the game telling the
 * player something about the game, at full strength.
 *
 * Deliberately not an opening whisper (`wave.view.ts`): those are diegetic
 * flavour, drawn faint, and a sentence like "multiplayer is parked" wearing
 * that styling reads as lore rather than as an answer. Its one consumer today
 * is a `?match=` link that could not be honoured (ADR 0053) — a player who
 * clicked an invite is owed a reason, and the console is not where they will
 * look for it.
 *
 * Wall-clock from session start, like the whispers, because there is nothing
 * to dismiss it with: the notice strip has no input.
 */
/** Seconds a boot notice owns the strip, fade included. Exported because the
 *  opening whispers have to start their clock AFTER it — sharing one strip,
 *  they would otherwise resume mid-fade and flicker in at half strength. */
export const BOOT_HOLD = 9
const BOOT_FADE = 1.5

export function bootNotice(text: string | null, ageSec: number): { text: string; alpha: number } {
  if (!text || ageSec < 0 || ageSec > BOOT_HOLD) return { text: '', alpha: 0 }
  const a = ageSec > BOOT_HOLD - BOOT_FADE ? (BOOT_HOLD - ageSec) / BOOT_FADE : 1
  return { text, alpha: a < 0 ? 0 : a > 1 ? 1 : a }
}
