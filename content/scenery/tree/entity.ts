import { cylinder, defineEntity, num, sphere, type PartDef } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A TREE's colliders (ADR 0094): a trunk to walk into and a crown to shoot
 * into. What is DRAWN is grown by `view.ts` from the same params — branches
 * by space colonisation and painterly leaf cards — and replaces both prims
 * the moment it binds. The numbers here are the unit shapes in `view.ts`
 * scaled by `size`; the crown is a SENSOR so a shot finds leaves while a
 * body and the flow raster only meet the trunk.
 */

/** Unit heights and crown placements, matching `TREE_SHAPES` in view.ts —
 *  restated here because sim code may not import a view (S1). */
const UNIT = {
  round: { height: 7.5, trunkR: 0.06, crownY: 0.7, crownR: 0.42 },
  pine: { height: 9.5, trunkR: 0.05, crownY: 0.62, crownR: 0.3 },
  bush: { height: 2.4, trunkR: 0.08, crownY: 0.35, crownR: 0.5 },
  dead: { height: 6.5, trunkR: 0.06, crownY: 0.66, crownR: 0.36 },
} as const

export default defineEntity({
  parts: (params) => {
    const size = Math.max(0.3, Math.min(1.8, num(params, 'size', 1)))
    const kind = params.kind === 'pine' || params.kind === 'dead' || params.kind === 'bush' ? params.kind : 'round'
    const u = UNIT[kind]
    const h = u.height * size
    const trunkH = kind === 'bush' ? h * 0.5 : h * u.crownY
    const parts: Record<string, PartDef> = {
      trunk: prim(cylinder(trunkH, u.trunkR * h), [0, trunkH / 2, 0], 0x6b4a2e),
      crown: prim(sphere(u.crownR * h), [0, u.crownY * h, 0], 0x5a8a3a),
    }
    parts.crown!.sensor = true
    for (const p of Object.values(parts)) p.surface = 'wood'
    return parts
  },
})
