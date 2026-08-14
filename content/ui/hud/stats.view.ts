/**
 * The performance readout — opt-in, off by default.
 *
 * This is NOT the dev sidebar and does not replace it. The backtick sidebar
 * stays exactly where it was and stays the developer's instrument: it can be
 * swept against a graphics preset within one page load, which is the only way
 * to read `gpuMs` honestly (a reload is not an A/B — see docs/performance.md).
 *
 * What this is, is the player-facing subset: the three numbers someone
 * troubleshooting their own machine wants, on the same surface as the rest of
 * the HUD, behind a setting they had to turn on.
 */

import type { HudStats } from '@schizo/client'
import { rect } from '@schizo/ui'
import { SPACE, TYPE, INK, INK_DIM } from '../tokens.view'
import { label, value } from '../paint/chrome.view'
import { sectionHead } from '../paint/chrome.view'

export function paintStats(ctx: CanvasRenderingContext2D, w: number, _h: number, s: HudStats): number {
  let y = sectionHead(ctx, rect(0, 0, w, 0), 'Performance')
  const row = (k: string, v: string): void => {
    label(ctx, k, 0, y + TYPE.label, INK_DIM)
    value(ctx, v, w, y + TYPE.label, INK, 'right')
    y += TYPE.value + SPACE.s2
  }
  row('fps', s.fps.toFixed(0))
  if (s.gpuMs !== null) row('gpu', `${s.gpuMs.toFixed(2)} ms`)
  row('draws', String(s.drawCalls))
  row('entities', String(s.entities))
  row('bodies', String(s.bodies))
  if (s.online) {
    row('online', `${s.online.peers}`)
    row('behind', `${s.online.behind}t`)
  } else {
    row('net', 'offline')
  }
  return y
}

/** Coarse: this refreshes at 4 Hz anyway, and keying the repaint on a raw
 *  float fps would rasterise the panel every frame forever. */
export function statsRev(s: HudStats): number {
  return (
    Math.round(s.fps) * 1_000_003 +
    s.drawCalls * 1009 +
    s.entities * 31 +
    s.bodies +
    Math.round((s.gpuMs ?? 0) * 100) * 7 +
    (s.online ? s.online.peers * 101 + s.online.behind : -1)
  )
}
