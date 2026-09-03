import { cylinder, defineEntity, num, sphere, type PartDef } from '@schizo/engine'
import { prim } from '../kit'

/**
 * A MUSHROOM, or a clump of them — a stem and a domed cap, in the litter
 * under the trees (ADR 0094). `size` scales it, `kind` picks the cap: a red
 * fly agaric on a pale stem, a brown cap, or a pale one. SENSORS: a shot
 * hits them, a boot does not — a fixed collider the size of a fist would
 * trip a running pawn.
 */

const CAPS = { red: 0xc8402e, brown: 0x8b6a3f, pale: 0xd9cbb0 } as const
const STEM = 0xe6ddc6
const GILLS = 0xb8a98a

export default defineEntity({
  parts: (params) => {
    const s = Math.max(0.3, Math.min(2, num(params, 'size', 1)))
    const kind = params.kind === 'brown' || params.kind === 'pale' ? params.kind : 'red'
    const cap = CAPS[kind]
    const stemH = 0.26 * s
    const parts: Record<string, PartDef> = {
      stem: prim(cylinder(stemH, 0.05 * s), [0, stemH / 2, 0], STEM),
      gills: prim(cylinder(0.05 * s, 0.14 * s), [0, stemH - 0.01 * s, 0], GILLS),
      cap: prim(sphere(0.18 * s), [0, stemH + 0.02 * s, 0], cap),
      // A smaller one beside it, so a clump is a clump.
      stemB: prim(cylinder(stemH * 0.6, 0.035 * s), [0.16 * s, stemH * 0.3, 0.09 * s], STEM),
      capB: prim(sphere(0.11 * s), [0.16 * s, stemH * 0.6 + 0.02 * s, 0.09 * s], cap),
    }
    for (const p of Object.values(parts)) {
      p.sensor = true
      p.surface = 'wood'
    }
    return parts
  },
})
