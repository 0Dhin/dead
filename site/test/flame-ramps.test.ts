import { describe, expect, it } from 'vitest'
import { FLAME, FLAME_JET, FLAME_LAZY } from '../../content/fx/flame.view'

/**
 * THE RAMPS MUST ACTUALLY COOL (ADR 0080 addendum) — and this is the assertion
 * that would have caught three rounds of "the fire looks wrong".
 *
 * An emissive emitter multiplies its colour by HDR (2.6) so it clears the post
 * chain's bloom threshold (1.15, `view.ts`) and glows. That is what makes fire
 * read as fire — and it is why a ramp cannot be authored by eye in hex.
 *
 * Measured live, the first three ramps put EVERY stop above the threshold in
 * every channel: sampled off the running game, each particle sat at
 * R 2.6 / G 1.9 / B 1.0. All three channels over 1.15 is white. The
 * "temperature gradient" three ADRs were written about was never once visible;
 * the plume was a blown-out white bar from nozzle to tail, at every age.
 *
 * The rule this pins: **only the HEAD of a flame ramp may bloom.** The head is
 * the white-hot core and should clip; everything after it has to fall below
 * the threshold, or the ramp is decorative and the plume is a light bulb.
 *
 * It is a real unit test because it is arithmetic. The SHAPE of a particle is
 * not — that one took looking at it, and cost a shader bug that stood for two
 * commits (see the addendum).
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

const RAMPS = { FLAME, FLAME_JET, FLAME_LAZY }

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
