import { describe, expect, it } from 'vitest'
import { parseInsets } from '../../content/ui/layout/hud.view'

/** The safe-area probe's parser (ADR 0114): what the HUD does with what the
 *  browser hands back for `env(safe-area-inset-*)`. */
describe('the safe-area insets', () => {
  it('read pixel lengths and treat anything else as no inset', () => {
    expect(parseInsets('44px', '0px', '44px', '34px')).toEqual({ left: 44, top: 0, right: 44, bottom: 34 })
    // A browser with no environment variables computes the padding as 0px;
    // an older one may hand back an empty string; neither is an inset.
    expect(parseInsets('', '0px', 'auto', '-3px')).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    expect(parseInsets('12.5px', '1e2px', '0', '')).toEqual({ left: 12.5, top: 100, right: 0, bottom: 0 })
  })
})
