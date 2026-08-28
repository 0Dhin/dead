/**
 * ADR 0071's contour rule, as a gate.
 *
 * Every centre mark draws twice — CONTOUR one pixel proud, then ink — and
 * ALL the contours have to land before ANY ink. The reason is an overlap that
 * is easy to reintroduce and hard to see: at a snug gun reticle the brackets
 * sit at 6 px and the hitmarker starts at 7, so a marker contour drawn after
 * the bracket ink cuts a dark notch across it for the 0.28 s the marker is up.
 *
 * The first cut of this shipped with exactly that order and the ADR claiming
 * otherwise, which is why the rule is a test rather than a sentence.
 */
import { describe, expect, it } from 'vitest'
import { paintCrosshair } from '../../content/ui/hud/crosshair.view'
import { CONTOUR, INK } from '../../content/ui/tokens.view'

/** A canvas double that records only which colour each mark was drawn in. */
function recorder(): { ops: string[]; ctx: CanvasRenderingContext2D } {
  const ops: string[] = []
  let fill = ''
  let stroke = ''
  const ctx = {
    set fillStyle(v: string) { fill = v },
    get fillStyle() { return fill },
    set strokeStyle(v: string) { stroke = v },
    get strokeStyle() { return stroke },
    lineWidth: 1,
    globalAlpha: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect: () => { ops.push(fill) },
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    stroke: () => { ops.push(stroke) },
    fillText: () => {},
    measureText: () => ({ width: 0 }),
    save: () => {},
    restore: () => {},
    translate: () => {},
    rotate: () => {},
  } as unknown as CanvasRenderingContext2D
  return { ops, ctx }
}

const paint = (spreadPx: number, dealt: { kill: boolean; alpha: number } | null): string[] => {
  const { ops, ctx } = recorder()
  paintCrosshair(ctx, 180, 180, { state: 'none', promptKey: '', spreadPx, dealt })
  return ops
}

describe('the reticle contours', () => {
  // The snug armed reticle WITH a hitmarker up: brackets at their base inset
  // and the marker crossing them. This is the case the rule exists for.
  for (const [name, spread, dealt] of [
    ['armed + hitmarker', 6, { kill: false, alpha: 1 }],
    ['armed + kill confirm', 6, { kill: true, alpha: 1 }],
    ['bloomed + hitmarker', 40, { kill: false, alpha: 0.5 }],
    ['armed, no marker', 6, null],
    ['unarmed', 0, null],
  ] as const) {
    it(`draw every contour before any ink — ${name}`, () => {
      const ops = paint(spread, dealt)
      const lastContour = ops.lastIndexOf(CONTOUR)
      const firstInk = ops.indexOf(INK)
      expect(ops.length, 'something was drawn').toBeGreaterThan(0)
      expect(firstInk, 'the reticle drew ink').toBeGreaterThanOrEqual(0)
      expect(lastContour, 'the reticle drew a contour').toBeGreaterThanOrEqual(0)
      expect(lastContour, 'a contour landed after ink').toBeLessThan(firstInk)
    })
  }

  it('gives every ink mark a contour under it', () => {
    const ops = paint(6, { kill: false, alpha: 1 })
    expect(ops.filter((o) => o === CONTOUR).length).toBe(ops.filter((o) => o === INK).length)
  })
})
