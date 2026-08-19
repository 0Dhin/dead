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
import { bigValue, label, meter, rule, value } from '../paint/chrome.view'
import { hash } from '@schizo/ui'
import { waveLayout } from '../layout/hud.view'

export interface WaveData {
  readonly wave: number
  /** Deaths banked this wave, and the wave's total quota. */
  readonly kills: number
  readonly target: number
  /** Ticks of breather left; 0 while fighting. */
  readonly pauseCd: number
  readonly points: number
}

/** Cells in the progress bar. Twelve is wave 1's whole quota, so the earliest
 *  rounds read one-cell-per-body and the later ones read as a proportion —
 *  the right resolution at both ends without a rule that changes. */
const PROGRESS_CELLS = 12

/**
 * Zero-padded to two digits.
 *
 * Tabular figures stop a number JITTERING as it changes; padding stops it
 * changing WIDTH. Both matter here for the same reason and neither is enough
 * alone: this numeral is centred, so 9 → 10 would shift the whole masthead a
 * half-glyph sideways under the player's eye. Past 99 it simply grows, which
 * is a wave nobody has reached and a good problem to have.
 */
const pad2 = (n: number): string => (n < 10 ? `0${n}` : String(n))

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

export function paintWave(ctx: CanvasRenderingContext2D, w: number, h: number, d: WaveData): void {
  const L = waveLayout(w, h)
  const breather = d.pauseCd > 0
  const cx = L.label.x + L.label.w / 2

  // THE MASTHEAD. The label carries the state, so the numeral never has to:
  // the Director bumps the wave number AT THE CLEAR, so through the breather
  // it already names the round that has not started. "WAVE 8" would be false
  // for those eight seconds; "NEXT 8" is exactly true.
  label(ctx, breather ? 'Next' : 'Wave', cx, L.label.y + TYPE.label, INK_DIM, 'center')
  bigValue(ctx, pad2(d.wave), L.wave.x + L.wave.w / 2, L.wave.y + TYPE.title - SPACE.s1, INK, 'center')

  // …and the hairline under it. `group` rank: it separates identity from data,
  // it does not divide the card into two panels (tokens.view.ts RULE).
  rule(ctx, L.rule, 'group')

  // THE DATA ROW, two columns. The bar is the subject, the score its footnote.
  const rowBase = L.meter.y + TYPE.value
  if (breather) {
    // Seconds, counted down, where the bar would be — a bar that filled
    // backwards would read as the round DRAINING rather than arriving. FAINT,
    // not DIM: nothing is happening for eight seconds and the card should
    // recede rather than compete with a reload.
    // `value`, not `label`: a countdown is a live NUMBER, and `label` is the
    // tracked micro-cap treatment for instrument NAMES — it uppercases, which
    // turned the unit into a capital "7S" and read as an abbreviation rather
    // than seconds.
    value(ctx, `${Math.ceil(d.pauseCd / 60)}s`, L.meter.x, rowBase, INK_FAINT, 'left')
  } else if (d.target > 0) {
    // Kills against the quota — the fact the old card could not express, so a
    // player saw WHICH wave and never how much of it was left. Clamped: the
    // quota is what the Director queued, and a straggler from a previous wave
    // dying inside this one must not overflow the bar.
    const frac = Math.min(1, d.kills / d.target)
    // Vertically centred in the row: a 3 px bar sitting on a 13 px text
    // baseline would hang below the score beside it.
    const bar = { x: L.meter.x, y: L.meter.y + Math.round((TYPE.value - METER_H) / 2), w: L.meter.w, h: METER_H }
    meter(ctx, bar, frac, PROGRESS_CELLS, INK_DIM)
  }
  value(ctx, groupThousands(d.points), L.points.x + L.points.w, rowBase, INK_DIM, 'right')
}

/** Height of the progress bar. Matches the vitals meters — one instrument
 *  vocabulary across the HUD, not two. */
const METER_H = 3

/** Repaint key. The countdown is quantised to SECONDS on purpose — `pauseCd`
 *  changes every tick and would repaint this panel 60 times a second to redraw
 *  the same glyphs for 59 of them. */
export function waveRev(d: WaveData): number {
  return hash(d.wave, d.points, d.kills, d.target, Math.ceil(d.pauseCd / 60))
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
