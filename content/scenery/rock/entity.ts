import { box, defineEntity, num, qAxisAngle, qMul, sphere, type PartDef } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A ROCK — an outcrop of three slabs at different tilts and two boulders
 * grown into them (ADR 0094), in two tones with lichen on the top slab, so
 * a scatter of one def reads as different stones. `size` scales it, `yaw`
 * turns it; `tilt` leans the main slab. Fixed; blocks the flow raster where
 * it stands in the walker band.
 */

const DARK = 0x66645f
const MID = 0x78746c
const LIGHT = 0x8f8a80
const LICHEN = 0x7f8a64

export default defineEntity({
  parts: (params) => {
    const s = Math.max(0.4, Math.min(3, num(params, 'size', 1)))
    const yaw = num(params, 'yaw', 0)
    const tilt = Math.max(-0.5, Math.min(0.5, num(params, 'tilt', 0.18)))
    const spin = (y: number, t: number) => qMul(qAxisAngle([0, 1, 0], y), qAxisAngle([1, 0, 0], t))
    const parts: Record<string, PartDef> = {
      slab: prim(box(2.2 * s, 0.9 * s, 1.4 * s), [0, 0.3 * s, 0], DARK, spin(yaw, tilt)),
      slabB: prim(box(1.4 * s, 0.7 * s, 1.1 * s), [0.9 * s, 0.45 * s, -0.5 * s], MID, spin(yaw + 0.9, -tilt * 0.8)),
      cap: prim(box(1.1 * s, 0.35 * s, 0.9 * s), [-0.4 * s, 0.85 * s, 0.3 * s], LICHEN, spin(yaw - 0.5, tilt * 0.4)),
      boulder: prim(sphere(0.62 * s), [0.5 * s, 0.55 * s, 0.6 * s], LIGHT),
      boulderB: prim(sphere(0.38 * s), [-1.1 * s, 0.3 * s, -0.4 * s], MID),
    }
    for (const p of Object.values(parts)) p.surface = 'concrete'
    return parts
  },
})
