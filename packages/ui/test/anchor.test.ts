import { describe, expect, it } from 'vitest'
import { anchorEdgePx } from '../src/surface/scene'

/** A landscape phone in fullscreen: the notch on the left only, the home
 *  indicator along the bottom. */
const W = 844
const H = 390
const NOTCH = 47
const HOME = 21

describe('anchoring under a notch', () => {
  it('centres a centred panel on the SCREEN, not the safe area — the crosshair is where the shot goes', () => {
    const size = 180
    const left = anchorEdgePx(W, NOTCH, 0, 0.5, size)
    const top = anchorEdgePx(H, 0, HOME, 0.5, size)
    expect(left + size / 2).toBe(W / 2)
    expect(top + size / 2).toBe(H / 2)
  })

  it('keeps edge-anchored panels inside the safe edges', () => {
    expect(anchorEdgePx(W, NOTCH, 0, 0, 300)).toBe(NOTCH)
    expect(anchorEdgePx(H, 0, HOME, 1, 84)).toBe(H - HOME - 84)
  })

  it('is unchanged on a desk with no insets', () => {
    for (const f of [0, 0.5, 1]) expect(anchorEdgePx(1280, 0, 0, f, 200)).toBe(f * 1280 - f * 200)
  })
})
