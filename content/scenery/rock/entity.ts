import { box, defineEntity, num, qAxisAngle, qMul, sphere, type PartDef } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A ROCK — a tilted slab with a boulder grown into it (ADR 0094), so the
 * silhouette is neither a cube nor a ball. `size` scales it, `yaw` and
 * `tilt` (radians) turn the slab so a scatter of one def never lines up.
 * Fixed; blocks the flow raster where it stands in the walker band.
 *
 * The rotation is built from `qAxisAngle`, which is the deterministic pair
 * underneath — spawn-time placement is sim domain.
 */

const DARK = 0x66645f
const LIGHT = 0x878179

export default defineEntity({
  parts: (params) => {
    const size = Math.max(0.4, Math.min(3, num(params, 'size', 1)))
    const yaw = num(params, 'yaw', 0)
    const tilt = Math.max(-0.5, Math.min(0.5, num(params, 'tilt', 0.18)))
    const rot = qMul(qAxisAngle([0, 1, 0], yaw), qAxisAngle([1, 0, 0], tilt))
    const parts: Record<string, PartDef> = {
      slab: prim(box(2.2 * size, 0.9 * size, 1.4 * size), [0, 0.3 * size, 0], DARK, rot),
      boulder: prim(sphere(0.7 * size), [0.5 * size, 0.55 * size, 0.2 * size], LIGHT),
    }
    for (const p of Object.values(parts)) p.surface = 'concrete'
    return parts
  },
})
