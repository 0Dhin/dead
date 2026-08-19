import { describe, expect, it } from 'vitest'
import { paintWave, waveRev, type WaveData } from '../../content/ui/hud/wave.view'
import { HUD_SIZE } from '../../content/ui/layout/hud.view'

/**
 * THE ROUND CARD, ACTUALLY DRAWN.
 *
 * `ui-layout.test.ts` proves the rectangles do not collide. Nothing in this
 * repo has ever RUN a paint function — a missing import, a typo'd rect field,
 * a null deref inside a branch that only the breather reaches, all of it shipped
 * silently and was found by looking at the screen, if at all.
 *
 * So this drives the real `paintWave` against a recording 2D context. It cannot
 * tell you the card looks good; it can tell you it draws, that both states draw
 * DIFFERENT things, and that the numbers reaching the glass are the ones the
 * Director meant. That is the half a test can hold.
 */

interface Rec {
  texts: { text: string; x: number; y: number; align: string }[]
  fills: { x: number; y: number; w: number; h: number }[]
  strokes: number
}

/** A permissive stand-in: records the calls that carry meaning and swallows the
 *  rest, so the paint layer's font/measure chatter needs no maintenance here. */
const recorder = (): { ctx: CanvasRenderingContext2D; rec: Rec } => {
  const rec: Rec = { texts: [], fills: [], strokes: 0 }
  const state = { font: '', fillStyle: '', textAlign: 'left', textBaseline: 'alphabetic', lineWidth: 1, strokeStyle: '', letterSpacing: '' }
  const ctx = {
    ...state,
    measureText: (t: string) => ({ width: t.length * 6 }),
    fillText: (text: string, x: number, y?: number) => rec.texts.push({ text, x, y: y ?? 0, align: String(ctx.textAlign) }),
    fillRect: (x: number, y: number, w: number, h: number) => rec.fills.push({ x, y, w, h }),
    strokeRect: () => {},
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => {
      rec.strokes++
    },
    save: () => {},
    restore: () => {},
    clearRect: () => {},
  } as unknown as CanvasRenderingContext2D
  return { ctx, rec }
}

const draw = (d: WaveData): Rec => {
  const { ctx, rec } = recorder()
  paintWave(ctx, HUD_SIZE.wave.w, HUD_SIZE.wave.h, d)
  return rec
}

const FIGHTING: WaveData = { wave: 7, kills: 5, target: 32, pauseCd: 0, points: 2310 }
const BREATHER: WaveData = { wave: 8, kills: 32, target: 32, pauseCd: 350, points: 2310 }

/** Letters land one `fillText` at a time (the tracked-caps path), so the text a
 *  reader sees is the concatenation, not any single call. */
const joined = (rec: Rec): string => rec.texts.map((t) => t.text).join('')

describe('the round card draws', () => {
  it('paints without throwing, in both states', () => {
    expect(() => draw(FIGHTING)).not.toThrow()
    expect(() => draw(BREATHER)).not.toThrow()
  })

  it('the label carries the state — WAVE while fighting, NEXT on the breather', () => {
    // The whole reason the label is not a constant: the Director bumps the wave
    // number AT THE CLEAR, so through the breather the card already shows the
    // round that has not started. "WAVE 8" is false for those eight seconds.
    expect(joined(draw(FIGHTING)).toUpperCase()).toContain('WAVE')
    expect(joined(draw(BREATHER)).toUpperCase()).toContain('NEXT')
    expect(joined(draw(BREATHER)).toUpperCase()).not.toContain('WAVE')
  })

  it('does not pad the numeral — the right edge already holds it still', () => {
    // It used to render `07`, and that was correct while the card was CENTRED:
    // a centred numeral changing width drags the whole mark sideways, and only
    // padding stops it. Right-aligned against the frame edge with tabular
    // figures it cannot move, so the zero was a glyph of space solving a
    // problem that no longer exists.
    expect(joined(draw({ ...FIGHTING, wave: 7 }))).toContain('7')
    expect(joined(draw({ ...FIGHTING, wave: 7 }))).not.toContain('07')
    expect(joined(draw({ ...FIGHTING, wave: 12 }))).toContain('12')
  })

  it('groups the score, and does not group what does not need it', () => {
    expect(joined(draw({ ...FIGHTING, points: 2310 }))).toContain('2 310')
    expect(joined(draw({ ...FIGHTING, points: 940 }))).toContain('940')
    expect(joined(draw({ ...FIGHTING, points: 940 }))).not.toContain(' ')
  })

  it('draws the progress bar while fighting and the countdown while not', () => {
    // The bar is filled cells: `fillRect`s. The countdown is glyphs.
    const fight = draw(FIGHTING)
    const rest = draw(BREATHER)
    expect(fight.fills.length, 'no meter cells while fighting').toBeGreaterThan(0)
    expect(joined(rest)).toContain('6s') // ceil(350 / 60)
    expect(rest.fills.length, 'the bar kept drawing through the breather').toBeLessThan(fight.fills.length)
  })

  it('keeps the countdown off the score', () => {
    // The bug: the meter row was 3 px tall and both numerals were painted at
    // `row.y + TYPE.value`, so "15s" sat on "120". The row is a number tall
    // now; the two baselines have to be at least a value-size apart.
    const rec = draw(BREATHER)
    const count = rec.texts.find((t) => t.text === '6s')
    const score = rec.texts.find((t) => t.text.includes('310'))
    expect(count, 'the countdown').toBeDefined()
    expect(score, 'the score').toBeDefined()
    expect(score!.y - count!.y, 'countdown and score share a baseline').toBeGreaterThanOrEqual(13)
  })

  it('draws no rule — the card carries no mark that is not a number', () => {
    // There WAS a hairline under the numeral. It separated an identity from a
    // datum that the type tiers already separate by being different sizes, so
    // it described a distinction nothing else was failing to make. A mark that
    // does no work is ornament, and this design's argument is that it has none.
    expect(draw(FIGHTING).strokes, 'a rule came back').toBe(0)
    expect(draw(BREATHER).strokes, 'a rule came back on the breather').toBe(0)
  })

  it('puts the label on the numeral\'s line, not above it', () => {
    // The height saving. A row of tracked micro-caps was a fifth of the card to
    // say one word that fits beside the number — so the two share a baseline,
    // and the label is placed off the numeral's measured width.
    const rec = draw(FIGHTING)
    const wave = rec.texts.find((t) => t.text === '7')
    const w = rec.texts.find((t) => t.text.toUpperCase() === 'W')
    expect(wave, 'the numeral').toBeDefined()
    expect(w, 'the label').toBeDefined()
    expect(w!.x, 'the label is not left of the numeral').toBeLessThan(wave!.x)
  })

  it('survives the round where there is nothing to show yet', () => {
    // `target` is 0 for the tick between a wave clearing and its queue being
    // built — a divide that would have been NaN, and a bar drawn at NaN width.
    const rec = draw({ wave: 1, kills: 0, target: 0, pauseCd: 0, points: 0 })
    for (const f of rec.fills) {
      expect(Number.isFinite(f.w), 'a cell was drawn at a non-finite width').toBe(true)
    }
  })

  it('repaints on what changed, and not on what did not', () => {
    // `pauseCd` ticks 60 times a second and the card shows whole seconds, so
    // keying the repaint on the raw counter would rasterise this panel every
    // frame of an eight-second breather to redraw the same glyphs.
    expect(waveRev(BREATHER)).toBe(waveRev({ ...BREATHER, pauseCd: BREATHER.pauseCd - 1 }))
    // …but a tick that CROSSES a second must repaint, or the number on the
    // glass and the number in the state disagree for up to 59 frames.
    expect(waveRev(BREATHER)).not.toBe(waveRev({ ...BREATHER, pauseCd: BREATHER.pauseCd - 60 }))
    expect(waveRev(FIGHTING)).not.toBe(waveRev({ ...FIGHTING, kills: FIGHTING.kills + 1 }))
  })
})
