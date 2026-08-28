// The bracket ink seam (ADR 0071): the kit's stock hues stay the default —
// they match its own DomHud fallback — and a world's overrides win per state
// without disturbing the rest.
import { describe, expect, it } from 'vitest'
import { bracketPalette } from '../src/render/aim'

describe('bracketPalette', () => {
  it('defaults to the stock hued family', () => {
    const p = bracketPalette()
    expect(p.beam).toBe(0x7dc4ff)
    expect(p.equip).toBe(0xffe36a)
    expect(p.holding).toBe(0xffffff)
  })

  it('a world override wins per state and leaves the rest stock', () => {
    const p = bracketPalette({ beam: 0xf2f6f8, holding: 0xffffff })
    expect(p.beam).toBe(0xf2f6f8)
    expect(p.carry, 'unnamed states keep the stock hue').toBe(0x7dff9a)
  })
})
