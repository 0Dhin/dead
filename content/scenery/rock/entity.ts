import { defineEntity, num, sphere, type PartDef, type SpawnParams } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A ROCK's collider (ADR 0094): one sphere the size of the stone, solid, so
 * it blocks the flow raster and stops a truck. What is drawn is cragged by
 * `view.ts` from the same `seed` and replaces it.
 */

export const rockSize = (params: SpawnParams): number =>
  Math.max(0.4, Math.min(3, num(params, 'size', 1)))

/** The y of the stone collider's centre — where its body is, and so where a
 *  model skin binds. `view.ts` lowers the drawn stone by this, the way
 *  `treeRootY` does. */
export const rockRootY = (size: number): number => 0.2 * size

export default defineEntity({
  parts: (params) => {
    const s = rockSize(params)
    const parts: Record<string, PartDef> = {
      stone: prim(sphere(0.78 * s), [0, rockRootY(s), 0], 0x78746c),
    }
    parts.stone!.surface = 'concrete'
    return parts
  },
})
