import { describe, expect, it } from 'vitest'
import truck, { view as truckView } from '../../content/vehicles/truck/entity'
import { VehicleFlags } from '../../content/vehicles/kit'

/**
 * The truck's headlights are the only real light source in the night world,
 * and a shadow-casting light is one of the most expensive things a frame can
 * carry here: every instanced pool is `frustumCulled = false`, so each one
 * re-renders the WHOLE instance set into its own depth map, and every lit
 * fragment pays a PCF-soft lookup per light.
 *
 * So the arrangement is deliberate and worth pinning. A `beam` is built per
 * PART, which makes the obvious spelling — both lenses in the lamp group that
 * tints them — quietly cost double. This is the test that fails if someone
 * puts it back.
 */
const lamps = truckView.lamps ?? []
const beams = lamps.filter((g) => g.beam)
const parts = (truck as unknown as { parts: Record<string, { pos: [number, number, number] }> }).parts

describe('the truck after dark', () => {
  it('throws ONE shadow-casting beam, not one per lens', () => {
    // Two spotlights 1.4 m apart also looked worse than one: each cone is
    // ~31 m across at 20 m, so they overlapped almost perfectly and each LIT
    // the other's shadow — a zombie in the road threw two half-shadows with a
    // small dark core, where the night wants one long black silhouette.
    const casters = beams.filter((g) => g.beam?.shadow === true)
    expect(casters).toHaveLength(1)
    expect(casters[0].parts).toHaveLength(1)
  })

  it('aims that beam down the centreline, not out of the lens it hangs on', () => {
    // The beam rides one lens's body, so its offset has to cancel that lens's
    // own x or the whole pool sits half a truck off to one side.
    const g = beams.find((b) => b.beam?.shadow === true)!
    const lens = parts[g.parts[0]]
    const off = g.beam?.offset ?? [0, 0, 0]
    expect(lens.pos[0] + off[0]).toBeCloseTo(0, 6)
    // …and still clears its own bumper face at z −2.88 (nose is −Z).
    expect(lens.pos[2] + off[2]).toBeLessThan(-2.88)
  })

  it('still lights BOTH lenses, though only one carries the beam', () => {
    // The regression this split invites: move the beam onto one part and take
    // the other lens's glow with it, leaving the truck visibly one-eyed.
    const lit = new Set(
      lamps.filter((g) => (g.when.flag ?? 0) & VehicleFlags.LIGHTS).flatMap((g) => g.parts),
    )
    expect(lit.has('headL')).toBe(true)
    expect(lit.has('headR')).toBe(true)
  })

  it('gates every beam behind a flag, so none of them is ever simply on', () => {
    // An ungated beam is a shadow pass the player can never switch off.
    for (const g of beams) expect((g.when.flag ?? 0) !== 0 || g.when.possessed === true).toBe(true)
  })
})
