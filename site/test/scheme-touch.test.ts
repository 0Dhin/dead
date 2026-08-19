import { describe, expect, it } from 'vitest'
import { ActionMap, Bindings, GamepadReader } from '@schizo/client'
import { DEAD_SCHEME } from '../../content/ui/bindings.view'

/**
 * The SHIPPED scheme moves under a thumb.
 *
 * `packages/client/test/touch.test.ts` asserts this against `STOCK_SCHEME`,
 * which is the kit's default and NOT what this site plays with — `main.ts`
 * passes `DEAD_SCHEME`. The gap matters because touch has no bindings of its
 * own (ADR 0035): it arrives as the left stick, so anything that overrides
 * `moveForward` and friends without carrying the stick binding across kills
 * touch AND gamepad movement at once, silently, in the game but not in the
 * kit's own tests. This is the site's half of that guarantee.
 */
describe('the shipped control scheme', () => {
  it('moves the pawn from a thumb on the left stick', () => {
    const pad = new GamepadReader()
    pad.virtual = () => [0, -1] // pushed forward
    const map = new ActionMap(DEAD_SCHEME.actions, new Bindings(DEAD_SCHEME.defaults), {
      key: () => false,
      mouse: () => false,
      pad,
    })
    map.update()
    expect(map.axes()[2]).toBeCloseTo(-1, 6) // −Z is forward
  })

  it('steers the truck from the same thumb', () => {
    const pad = new GamepadReader()
    pad.virtual = () => [1, 0]
    const map = new ActionMap(DEAD_SCHEME.actions, new Bindings(DEAD_SCHEME.defaults), {
      key: () => false,
      mouse: () => false,
      pad,
    })
    map.contexts.push('vehicle')
    map.update()
    expect(map.held('steerRight')).toBe(true)
  })
})
