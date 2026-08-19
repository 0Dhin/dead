/**
 * THE ROUND CARD — which wave, how far through it, and what it has been worth.
 * Top-centre, always on while a director exists: unlike health this is the
 * match clock, not a warning.
 *
 * It reads as one instrument in two states, which is the whole design:
 *
 *   FIGHTING   WAVE / 7 / a segmented bar of kills-so-far / score
 *   BREATHER   WAVE / 8 / the seconds until it starts / score
 *
 * The numeral already names the INCOMING wave during the pause (the Director
 * bumps at the clear), so the breather needs no separate title — the card is
 * already saying "8", and the row under it changes from what you did to how
 * long you have. Same four rows, same height, in both states: a panel that
 * resizes is a panel the eye has to re-find, and this one sits where a player
 * glances mid-fight.
 */
import { SPACE, TYPE, INK, INK_DIM, INK_FAINT } from '../tokens.view'
import { bigValue, label, meter, value } from '../paint/chrome.view'
import { hash, rect } from '@schizo/ui'
import { WAVE_METER_H, waveLayout } from '../layout/hud.view'

export interface WaveData {
  readonly wave: number
  /** Deaths banked this wave, and the wave's total quota. */
  readonly kills: number
  readonly target: number
  /** Ticks of breather left; 0 while fighting. */
  readonly pauseCd: number
  readonly points: number
  /** Active drop: 0 none, 1 insta-kill, 2 double, 3 bullet-time. Matches powerups.ts. */
  readonly buff?: number
  /** Ticks left on that drop. */
  readonly buffLeft?: number
}

/** Cells in the progress bar. Twelve is wave 1's whole quota, so the earliest
 *  rounds read one-cell-per-body and the later ones read as a proportion —
 *  the right resolution at both ends without a rule that changes. */
const PROGRESS_CELLS = 12

/**
 * Grouped thousands, thin-spaced. A score is the one number here that grows
 * without bound, and five unbroken digits is where a tabular numeral stops
 * being readable at a glance. Thin space rather than a comma: the comma is a
 * different width in the mono face and makes the row jitter as it crosses a
 * boundary.
 */
const groupThousands = (n: number): string => {
  const s = String(n)
  let out = ''
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += '\u2009'
    out += s[i]
  }
  return out
}

/**
 * Right-aligned against the frame edge, like the magazine, and for the same
 * reason: a number that changes width should grow AWAY from the edge rather
 * than push at it.
 *
 * That alignment is also what retired the zero-padding. `07` existed because a
 * CENTRED numeral changing width drags the whole mark sideways; against a
 * fixed right edge with tabular figures it cannot, so the zero was taking a
 * glyph of space to solve a problem that no longer exists.
 */
export function paintWave(ctx: CanvasRenderingContext2D, w: number, h: number, d: WaveData): void {
  const L = waveLayout(w, h)
  const breather = d.pauseCd > 0
  const right = L.wave.x + L.wave.w

  // ONE BASELINE for the label and the numeral. `bigValue` hands back the width
  // it drew, so the label lands just left of it without measuring anything
  // twice — and a whole row of tracked micro-caps stops being a fifth of the
  // card's height to say one word.
  const numW = bigValue(ctx, String(d.wave), right, L.wave.y + TYPE.title - SPACE.s1, INK, 'right')
  label(
    ctx,
    breather ? 'Next' : 'Wave',
    right - numW - SPACE.s2,
    L.wave.y + TYPE.title - SPACE.s1,
    INK_DIM,
    'right',
  )

  if (breather) {
    // Seconds, counted down, where the bar would be — a bar that filled
    // backwards would read as the round DRAINING rather than arriving. FAINT,
    // not DIM: nothing is happening and the card should recede rather than
    // compete with a reload. `value`, not `label`: a countdown is a live
    // number, and `label` uppercases (it is the treatment for instrument
    // NAMES), which turned the unit into a capital "S".
    //
    // The row is `TYPE.value` tall so this baseline and the score's cannot
    // share pixels — a 3 px meter row put both numerals on top of each other.
    value(ctx, `${Math.ceil(d.pauseCd / 60)}s`, right, L.meter.y + TYPE.value, INK_FAINT, 'right')
  } else if (d.target > 0) {
    // Kills against the quota — the fact the card could not express before, so
    // a player saw WHICH wave and never how much of it was left. Clamped: the
    // quota is what the Director queued, and a straggler from a previous wave
    // dying inside this one must not overflow the bar.
    // The bar is a 3 px mark centred in the number-tall row, so fighting and
    // the breather share a slot without the bar growing into a second meter.
    const bar = rect(L.meter.x, L.meter.y + (L.meter.h - WAVE_METER_H) / 2, L.meter.w, WAVE_METER_H)
    meter(ctx, bar, Math.min(1, d.kills / d.target), PROGRESS_CELLS, INK_DIM)
  }

  value(ctx, groupThousands(d.points), right, L.points.y + TYPE.value, INK_DIM, 'right')
}

/** Repaint key. The countdown is quantised to SECONDS on purpose — `pauseCd`
 *  changes every tick and would repaint this panel 60 times a second to redraw
 *  the same glyphs for 59 of them. */
export function waveRev(d: WaveData): number {
  return hash(d.wave, d.points, d.kills, d.target, Math.ceil(d.pauseCd / 60), d.buff ?? 0, Math.ceil((d.buffLeft ?? 0) / 60))
}

/** Notice-strip copy. Empty when nothing is running. Numbers match powerups.ts. */
export function buffLabel(d: WaveData | null): string {
  if (!d || !d.buff || d.buff <= 0 || !d.buffLeft || d.buffLeft <= 0) return ''
  const name = d.buff === 1 ? 'insta-kill' : d.buff === 2 ? 'double damage' : d.buff === 3 ? 'bullet time' : ''
  if (!name) return ''
  return `${name}  ${Math.ceil(d.buffLeft / 60)}s`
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
