import { cone, cylinder, defineEntity, num, sphere, type PartDef } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A TREE — a trunk and a canopy, in the plaza's own prim vocabulary
 * (ADR 0094). Two silhouettes: `round` (three overlapping spheres, the
 * Breath of the Wild broadleaf) and `pine` (two stacked cones). Scaled by
 * `size` at spawn so a scatter of one def reads as a wood rather than a
 * plantation; `tint` picks one of three greens so no two neighbours match.
 *
 * All parts fixed, and only the TRUNK matters to the walkers: the canopy
 * starts above the flow raster's 2 m band, so a tree blocks one cell and
 * shades a dozen. Every number is literal arithmetic on `size` — the
 * determinism domain, no trig.
 */

/** The three canopy greens. Deliberately the terrain's own family
 *  (`terrain.view.ts`), a little deeper — a canopy is grass with shade in it. */
const GREENS = [0x5a8a3a, 0x4d7d38, 0x6a9a44] as const
const TRUNK = 0x6b4a2e
const PINE = [0x3f6f36, 0x386532, 0x4a7a3c] as const

export default defineEntity({
  parts: (params) => {
    const size = Math.max(0.5, Math.min(1.8, num(params, 'size', 1)))
    const kind = params.kind === 'pine' ? 'pine' : 'round'
    const tintI = Math.max(0, Math.min(2, Math.round(num(params, 'tint', 0))))
    const parts: Record<string, PartDef> = {}
    if (kind === 'round') {
      const trunkH = 3.6 * size
      parts.trunk = prim(cylinder(trunkH, 0.26 * size), [0, trunkH / 2, 0], TRUNK)
      const green = GREENS[tintI]!
      const c = 5.1 * size
      parts.crown = prim(sphere(2.3 * size), [0, c, 0], green)
      parts.crownE = prim(sphere(1.7 * size), [1.5 * size, c - 0.6 * size, 0.4 * size], green)
      parts.crownW = prim(sphere(1.6 * size), [-1.3 * size, c - 0.3 * size, -0.7 * size], green)
    } else {
      const trunkH = 2.4 * size
      parts.trunk = prim(cylinder(trunkH, 0.22 * size), [0, trunkH / 2, 0], TRUNK)
      const green = PINE[tintI]!
      const lowerH = 5.2 * size
      parts.lower = prim(cone(lowerH, 2.2 * size), [0, trunkH + lowerH / 2 - 0.4 * size, 0], green)
      const upperH = 3.6 * size
      parts.upper = prim(cone(upperH, 1.4 * size), [0, trunkH + lowerH * 0.55 + upperH / 2, 0], green)
    }
    for (const p of Object.values(parts)) p.surface = 'wood'
    return parts
  },
})
