import { describe, expect, it } from 'vitest'
import { FLAME, FLAME_JET } from '../../content/fx/flame.view'

/**
 * THE RAMPS MUST ACTUALLY COOL (ADR 0080's addendum) — the assertion that
 * would have caught three rounds of "the fire looks wrong".
 *
 * An emissive emitter multiplies by HDR 2.6 so its core clears the post
 * chain's bloom threshold (1.15) and glows. A ramp therefore cannot be
 * authored by eye in hex: measured off the running game, every stop of the
 * first three ramps cleared it in every channel — each particle sat at
 * R 2.6 / G 1.9 / B 1.0, which is white, at every age. The gradient three ADRs
 * are named after had never been visible.
 *
 * The rule: **only the HEAD may bloom.** It is unit-testable because it is
 * arithmetic. A particle's SHAPE is not — that one took looking, and cost a
 * shader bug that stood for two commits.
 */

/** `emitters.ts` — the multiplier an `emissive` emitter bakes into its ramp. */
const HDR = 2.6
/** `content/world/view.ts` — where the post chain starts blooming. */
const BLOOM = 1.15

const channels = (hex: number): [number, number, number] => [
  (((hex >> 16) & 0xff) / 255) * HDR,
  (((hex >> 8) & 0xff) / 255) * HDR,
  ((hex & 0xff) / 255) * HDR,
]

/** Rec. 709 luma — what the eye actually reads as "bright". */
const luma = (hex: number): number => {
  const [r, g, b] = channels(hex)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

const RAMPS = { FLAME, FLAME_JET }

describe('a flame ramp cools', () => {
  for (const [name, ramp] of Object.entries(RAMPS)) {
    it(`${name}: only the head blooms`, () => {
      expect(ramp.length, 'a ramp needs stops to interpolate between').toBeGreaterThan(2)
      // The head is the white-hot core and SHOULD clip — that is the glow.
      expect(luma(ramp[0]), 'the core does not bloom, so nothing glows').toBeGreaterThan(BLOOM)
      // Everything past the SECOND stop must be under it, or the whole plume
      // saturates to white and the ramp is invisible. The second is allowed to
      // straddle: it is the shoulder of the core.
      for (let i = 2; i < ramp.length; i++) {
        expect(luma(ramp[i]), `${name}[${i}] still blooms — the plume will read white`).toBeLessThan(BLOOM)
      }
    })

    it(`${name}: falls monotonically`, () => {
      // A ramp that brightens anywhere is a plume that gets hotter as it
      // cools. Cheap to state, and it is the shape of the whole idea.
      for (let i = 1; i < ramp.length; i++) {
        expect(luma(ramp[i]), `${name}[${i}] is brighter than [${i - 1}]`).toBeLessThan(luma(ramp[i - 1]))
      }
    })

    it(`${name}: stays warm — it never goes blue`, () => {
      // Fire is red-dominant at every temperature this game draws. A stop that
      // inverted would read as a coolant leak, and RGB-lerping across it bands.
      for (const stop of ramp) {
        const [r, g, b] = channels(stop)
        expect(r, `${name} stop went cold`).toBeGreaterThanOrEqual(g)
        expect(g, `${name} stop went cold`).toBeGreaterThanOrEqual(b)
      }
    })

    it(`${name}: ends near black, so the tail can vanish`, () => {
      // Additive blending has no dark: the tail cannot be dirtied, only faded.
      // So the last stop has to be nearly nothing on its own, and the opacity
      // fade finishes it.
      expect(luma(ramp[ramp.length - 1]), 'the tail is still lighting the scene').toBeLessThan(0.25)
    })
  }
})
