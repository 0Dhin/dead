import { cylinder, defineEntity, num, sphere, type PartDef, type SpawnParams } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A TREE's colliders (ADR 0094): a trunk to walk into and a crown to shoot
 * into. What is DRAWN is grown by `view.ts` from these same numbers —
 * branches by space colonisation and painterly leaf cards — and replaces
 * both prims the moment it binds. The crown is a SENSOR, so a shot finds
 * leaves while a body and the flow raster only meet the trunk.
 *
 * THE UNIT TREE LIVES HERE, and the view imports it. A view may read its own
 * folder's sim file; it is the other direction S1 forbids. It used to be
 * restated in both, which is how the drawn tree and its collider would have
 * drifted apart.
 */

/** The unit tree at `size` 1: metres of height, the trunk's radius and the
 *  crown's centre and radii as fractions of that height. */
export const TREE_UNIT = {
  round: { height: 7.5, trunkR: 0.06, crownY: 0.7, crownRx: 0.42, crownRy: 0.33 },
  pine: { height: 9.5, trunkR: 0.05, crownY: 0.62, crownRx: 0.3, crownRy: 0.42 },
  bush: { height: 2.4, trunkR: 0.08, crownY: 0.35, crownRx: 0.5, crownRy: 0.32 },
  dead: { height: 6.5, trunkR: 0.06, crownY: 0.66, crownRx: 0.36, crownRy: 0.32 },
} as const

export type TreeKind = keyof typeof TREE_UNIT

export const treeKind = (params: SpawnParams): TreeKind =>
  params.kind === 'pine' || params.kind === 'dead' || params.kind === 'bush' ? params.kind : 'round'

export const treeSize = (params: SpawnParams): number =>
  Math.max(0.3, Math.min(1.8, num(params, 'size', 1)))

/** How tall the trunk collider is: up to the crown's centre, or half the
 *  height for a bush, which has no clear trunk. */
const trunkHeight = (kind: TreeKind, size: number): number => {
  const h = TREE_UNIT[kind].height * size
  return kind === 'bush' ? h * 0.5 : h * TREE_UNIT[kind].crownY
}

/**
 * The y of the trunk collider's CENTRE — which is where its BODY is, and so
 * where a model skin is bound (`ModelSync` drives the skin's group to the
 * root part's pose). The grown tree is authored from its base at y = 0, so
 * `view.ts` lowers it by exactly this or the whole tree floats: 2.6 m in the
 * air for a round tree at `size` 1, which is what shipped and was seen.
 */
export const treeRootY = (kind: TreeKind, size: number): number => trunkHeight(kind, size) / 2

export default defineEntity({
  parts: (params) => {
    const size = treeSize(params)
    const kind = treeKind(params)
    const u = TREE_UNIT[kind]
    const h = u.height * size
    const trunkH = trunkHeight(kind, size)
    const parts: Record<string, PartDef> = {
      trunk: prim(cylinder(trunkH, u.trunkR * h), [0, treeRootY(kind, size), 0], 0x6b4a2e),
      crown: prim(sphere(u.crownRx * h), [0, u.crownY * h, 0], 0x5a8a3a),
    }
    parts.crown!.sensor = true
    for (const p of Object.values(parts)) p.surface = 'wood'
    return parts
  },
})
