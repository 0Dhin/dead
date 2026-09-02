import { box, defineEntity } from '@schizo/engine'
import { recipeOf, terrainGeom } from '../kit'

/**
 * THE GROUND — one heightfield built from the recipe in its spawn params
 * (ADR 0094), plus the catch net under it.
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
 */
export default defineEntity({
  parts: (params) => {
    const recipe = recipeOf(params)
    const geom = terrainGeom(recipe)
    return {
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
  },
})
