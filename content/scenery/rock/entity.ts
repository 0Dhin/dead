import { convex, defineEntity, num, type PartDef, type SpawnParams } from '@schizo/engine'
import { prim } from '../kit'
import { rockDetail, rockShape, type RockShape } from './shape'

/**
 * A ROCK's colliders (ADR 0120): one convex hull per stone, over the very
 * points `view.ts` draws (`shape.ts` grows both). It used to be one sphere the
 * size of the stone, whose top stood half a metre over a squashed boulder and
 * whose sides stopped a body half a metre short — the collider and the
 * picture agreed on nothing but a radius. Solid, so it blocks the flow raster
 * and stops a truck; a boulder on a hill still blocks its cell.
 */

export const rockSize = (params: SpawnParams): number =>
  Math.max(0.3, Math.min(3.5, num(params, 'size', 1)))

/** The shape a spawn's params name, at unit size. */
export const rockShapeOf = (params: SpawnParams): RockShape =>
  rockShape(typeof params.seed === 'number' ? params.seed : 1, typeof params.tint === 'number' ? params.tint : 0.5, rockDetail(rockSize(params)))

/** Where the ROOT part's body sits in the entity frame — the first stone's
 *  centre, scaled. A model skin binds there, so `view.ts` authors the drawn
 *  rock in the entity frame and lowers it by exactly this (the tree's rule). */
export const rockRoot = (params: SpawnParams): [number, number, number] => {
  const s = rockSize(params)
  const r = rockShapeOf(params).root
  return [r[0] * s, r[1] * s, r[2] * s]
}

export default defineEntity({
  parts: (params) => {
    const size = rockSize(params)
    const shape = rockShapeOf(params)
    const parts: Record<string, PartDef> = {}
    shape.stones.forEach((st, i) => {
      const pts = new Float32Array(st.points.length)
      for (let k = 0; k < pts.length; k++) pts[k] = st.points[k]! * size
      const p = prim(convex(pts), [st.centre[0] * size, st.centre[1] * size, st.centre[2] * size], 0x78746c)
      p.surface = 'concrete'
      parts[i === 0 ? 'stone' : `stone${i}`] = p
    })
    return parts
  },
})
