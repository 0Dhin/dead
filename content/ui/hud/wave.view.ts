/**
 * Wave number + score. Top-centre, always on while a director exists —
 * unlike health, this is the match clock, not a warning.
 */
import { SPACE, TYPE, INK, INK_DIM } from '../tokens.view'
import { label, value } from '../paint/chrome.view'
import { hash } from '@schizo/ui'
import { waveLayout } from '../layout/hud.view'

export interface WaveData {
  readonly wave: number
  readonly points: number
}

export function paintWave(ctx: CanvasRenderingContext2D, w: number, h: number, d: WaveData): void {
  const L = waveLayout(w, h)
  label(ctx, 'Wave', L.label.x + L.label.w / 2, L.label.y + TYPE.label, INK_DIM, 'center')
  value(ctx, String(d.wave), L.wave.x + L.wave.w / 2, L.wave.y + TYPE.title - SPACE.s1, INK, 'center')
  value(ctx, String(d.points), L.points.x + L.points.w / 2, L.points.y + TYPE.value, INK_DIM, 'center')
}

export function waveRev(d: WaveData): number {
  return hash(d.wave, d.points)
}

/**
 * Opening-round whispers. Wall-clock, not wave index: director script
 * state does not ride the snapshot lane, so `wave === 1` is a lie in
 * match mode. First forty seconds of a session, then silence.
 *
 * Diegetic, one fact each, no key names. Soft fade in and out — a
 * thought, not a tooltip.
 */
const OPENING: readonly string[] = [
  'they prefer the back of the head',
  'the deck will not climb for them',
  'aim for the part that thinks',
  'a body that falls is finished',
  'twelve. the next ask is larger',
]

const WHISPER_HOLD = 10
const WHISPER_FADE = 2.2

export function openingWhisper(ageSec: number): { text: string; alpha: number } {
  if (ageSec < 0) return { text: '', alpha: 0 }
  const i = Math.floor(ageSec / WHISPER_HOLD)
  if (i >= OPENING.length) return { text: '', alpha: 0 }
  const t = ageSec - i * WHISPER_HOLD
  let a = 1
  if (t < WHISPER_FADE) a = t / WHISPER_FADE
  else if (t > WHISPER_HOLD - WHISPER_FADE) a = (WHISPER_HOLD - t) / WHISPER_FADE
  if (a < 0) a = 0
  if (a > 1) a = 1
  a = a * a * (3 - 2 * a)
  return { text: OPENING[i]!, alpha: a }
}
