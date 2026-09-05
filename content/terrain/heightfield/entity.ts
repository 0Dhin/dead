import { box, cylinder, defineEntity, type PartDef } from '@schizo/engine'
import { POOL_BANK, POOL_DEPTH_DEFAULT, poolBound, poolsOf, recipeOf, terrainGeom } from '../kit'

/**
 * THE GROUND — one heightfield built from the recipe in its spawn params
 * (ADR 0094), plus the catch net under it, plus THE WATER (ADR 0105): one
 * liquid volume per pool stamp, the same footprint the basin was dug to.
 *
 * The recipe travels as PARAMS rather than being imported: this folder is a
 * copy-portable unit (P1) and must not know which world it is standing in.
 * `content/world/terrain.ts` is where the shipped recipe lives, and
 * `layout.ts` hands it over on the first line of the map.
 *
 * The NET is the slab's old catch floor, kept for the same reason it was
 * added: fast debris tunnels a thin ground and free-falls forever otherwise,
 * streaming the whole way down. A second floor 40 m under the lowest point
 * catches it out of sight; the engine's kill floor backstops the rest.
 *
 * A POOL is a liquid part (`PartDef.liquid`): a fixed sensor whose TOP is the
 * water's surface, so `ctx.waterAt` answers the recipe's own level, the step
 * floats what falls in, the flow raster blocks the deep middle, and a shot
 * finds `surface: 'water'`. Its bottom sits well under the dug floor — a
 * body that tunnels the bed for a tick is still in water. The prim pools
 * skip it; `content/world/water.view.ts` draws the surface.
 */

/** m the volume reaches under the basin's deepest point. */
const POOL_UNDER = 2

export default defineEntity({
  parts: (params) => {
    const recipe = recipeOf(params)
    const geom = terrainGeom(recipe)
    const parts: Record<string, PartDef> = {
      ground: {
        geometry: geom,
        fixed: true,
        friction: 0.8,
        restitution: 0, // the engine default (0.1) averages into every wheel contact as bounce
        surface: 'grass',
        color: 0x5e7d3e,
      },
      net: {
        geometry: box(recipe.size, 2, recipe.size),
        pos: [0, geom.minY - 40, 0],
        fixed: true,
        friction: 0.8,
        color: 0x2e3630,
      },
    }
    poolsOf(recipe).forEach((s, i) => {
      const height = (s.depth ?? POOL_DEPTH_DEFAULT) + POOL_BANK + POOL_UNDER
      // The BOUNDING footprint of a wobbled edge (`poolBound`): the volume is
      // where water may be, the ground says where it is.
      const grow = 1 + (s.wobble ?? 0)
      parts[`water${i}`] = {
        geometry: s.shape === 'disc' ? cylinder(height, poolBound(s)) : box((s.hx ?? 0) * 2 * grow, height, (s.hz ?? 0) * 2 * grow),
        pos: [s.x, s.h - height / 2, s.z],
        fixed: true,
        liquid: true,
        surface: 'water',
        color: 0x3d7fa6,
      }
    })
    return parts
  },
})
