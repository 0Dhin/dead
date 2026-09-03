import { defineEntity, num, sphere, type PartDef } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A ROCK's collider (ADR 0094): one sphere the size of the stone, solid, so
 * it blocks the flow raster and stops a truck. What is drawn is cragged by
 * `view.ts` from the same `seed` and replaces it.
 */
export default defineEntity({
  parts: (params) => {
    const s = Math.max(0.4, Math.min(3, num(params, 'size', 1)))
    const parts: Record<string, PartDef> = {
      stone: prim(sphere(0.78 * s), [0, 0.2 * s, 0], 0x78746c),
    }
    parts.stone!.surface = 'concrete'
    return parts
  },
})
