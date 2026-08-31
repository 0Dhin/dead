import { describe, expect, it } from 'vitest'
import { box, cylinder, sphere } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { views } from '../../engine/test/fixtures/views'
import { entityBounds } from '../src/render/pools'
import { buildPalette } from '../src/render/palette'

/**
 * The palette is DERIVED from the content registry: a def is placeable iff
 * it declares `paletteHints`, and its ghost footprint auto-derives from geometry
 * unless the hints override it. This guards that seam — adding/removing a
 * placeable item must be a content-only change, never a `render/palette.ts`
 * edit. If this fails, either a def gained/lost `paletteHints` (update the list
 * below on purpose) or the derivation regressed.
 *
 * Its production consumer is the STUDIO's world tool now, not the retired
 * in-game place tool (ADR 0076) — the seam is the same and so is this test.
 */

// The curated set of placeable items in the FROZEN FIXTURE content (the fy
// set minus gym/trailer, which didn't move into the fixture pack, and minus
// the kart, removed from the framework outright). Changing a world's palette
// means changing its views — this list pins the fixtures.
const PLACEABLE = ['crate', 'ball', 'drum', 'plank', 'seesaw', 'windmill', 'truck']

describe('place palette (registry-derived)', () => {
  const palette = buildPalette(entities, views)
  const byDef = new Map(palette.map((p) => [p.def, p]))

  it('is exactly the defs that opt in via paletteHints', () => {
    expect([...byDef.keys()].sort()).toEqual([...PLACEABLE].sort())
  })

  it('does not include non-placeable defs (player, weapons, ground)', () => {
    for (const name of ['player', 'ground', 'ragdoll', 'deagle', 'rifle', 'hat', 'backpack']) {
      expect(byDef.has(name)).toBe(false)
    }
  })

  it('auto-derives axis-aligned footprints from geometry', () => {
    // These carry no size/lift override — the numbers come straight from prims.
    expect(byDef.get('crate')).toMatchObject({ size: [0.7, 0.7, 0.7], lift: 0.35 })
    expect(byDef.get('ball')).toMatchObject({ size: [0.7, 0.7, 0.7], lift: 0.35 })
    expect(byDef.get('drum')).toMatchObject({ size: [0.7, 0.9, 0.7], lift: 0.45 })
    expect(byDef.get('plank')).toMatchObject({ size: [2.4, 0.16, 0.6], lift: 0.08 })
  })

  it('honours explicit footprint overrides (rotated geometry)', () => {
    // Vehicles/windmill spin their prims via geomRot, which the bounds pass
    // ignores — so they declare the footprint themselves.
    expect(byDef.get('truck')).toMatchObject({ size: [2.4, 2.0, 5.8], lift: 0.05 })
    expect(byDef.get('windmill')).toMatchObject({ size: [3.5, 8.2, 3.2], lift: 0 })
  })

  it('carries curated spawn params through the hints', () => {
    expect(byDef.get('crate')?.params).toEqual({ size: 0.7 })
  })
})

describe('entityBounds (prim → footprint)', () => {
  it('unions prim AABBs and reports origin lift above the lowest point', () => {
    // A box centred at the origin: size = full extents, lift = half-height.
    expect(entityBounds({ b: { geometry: box(2, 1, 3) } })).toEqual({ size: [2, 1, 3], lift: 0.5 })
    // A sphere: size = diameter cubed, lift = radius.
    expect(entityBounds({ b: { geometry: sphere(0.5) } })).toEqual({ size: [1, 1, 1], lift: 0.5 })
    // Two stacked parts union: footprint spans both, lift rests the lowest.
    const stacked = entityBounds({
      base: { geometry: box(1, 0.4, 1), pos: [0, 0.2, 0] },
      top: { geometry: cylinder(0.6, 0.3), pos: [0, 0.7, 0] },
    })
    expect(stacked.size).toEqual([1, 1, 1])
    expect(stacked.lift).toBeCloseTo(0) // −0 when the lowest point is the origin; harmless
  })
})
