import { defineEntity, num, sphere, type PartDef, type SpawnParams } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A MUSHROOM, or a clump of them — in the litter under the trees (ADR 0094).
 * `size` scales it and `kind` picks the cap: a red fly agaric on a pale stem,
 * a brown cap, or a pale one.
 *
 * SENSORS: a shot hits them, a boot does not — a fixed collider the size of a
 * fist would trip a running pawn.
 *
 * TWO SPHERES, where there used to be five prims shaped like the drawing
 * (ADR 0099). What is drawn is now a grown cluster from `view.ts`, the way a
 * tree and a rock are, so the def's job is only to be HITTABLE: one sphere
 * over the big cap and one over the group beside it. Five colliders standing
 * in for two drawn caps was a mismatch even before the cluster grew to seven.
 */

export const mushroomSize = (params: SpawnParams): number =>
  Math.max(0.3, Math.min(2, num(params, 'size', 1)))

export type MushroomKind = 'red' | 'brown' | 'pale'

export const mushroomKind = (params: SpawnParams): MushroomKind =>
  params.kind === 'brown' || params.kind === 'pale' ? params.kind : 'red'

/** The y of the root part's body — where a model skin binds, so `view.ts`
 *  lowers the grown cluster by exactly this or it floats (the rule
 *  `treeRootY` and `rockRootY` both keep). */
export const mushroomRootY = (size: number): number => 0.17 * size

export default defineEntity({
  parts: (params) => {
    const s = mushroomSize(params)
    const parts: Record<string, PartDef> = {
      cap: prim(sphere(0.19 * s), [0, mushroomRootY(s), 0], 0xc8402e),
      clump: prim(sphere(0.13 * s), [0.17 * s, 0.1 * s, 0.1 * s], 0xc8402e),
    }
    for (const p of Object.values(parts)) {
      p.sensor = true
      p.surface = 'wood'
    }
    return parts
  },
})
