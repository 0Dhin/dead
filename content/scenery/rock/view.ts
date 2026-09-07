import * as THREE from 'three'
import type { ViewDef } from '@schizo/client/def'
import { MeshBake, linear, noise3, prng, vertexCel } from '../kit.view'
import { rockRoot, rockShapeOf, rockSize } from './entity'
import { archetypeOf, rockDetail, tintBandOf, type Stone } from './shape'

/**
 * A ROCK, DRAWN (ADR 0094, redrawn under ADR 0120) — the triangles `shape.ts`
 * grew for the collider, FLAT-shaded facet by facet so each takes its own cel
 * band, coloured here:
 *
 *   · STONE, not earth. The first palette's tan matched the dirt track and a
 *     boulder read as a clay loaf. Four bands by tint: sandstone for the rim,
 *     a pale granite, a grey-blue, a slate.
 *   · Light by how a facet faces UP, and by whether the crag pushed it IN (a
 *     hollow is darker than a knob, and a knob catches an edge of light) —
 *     which is where the banding on a rock comes from.
 *   · A MOSS CAP on the flattest tops, gated by a noise so it is a cap and not
 *     a coat; lichen speckles on the sides; a WET FOOT where the scatter says
 *     the water's level is within a band of the stone (`params.wet`).
 *
 * Geometry is cached by archetype — the same key the sim's shape uses — so a
 * hundred boulders share a few dozen bakes; the wet foot adds a bucket only
 * for the stones that stand near water.
 */

const SANDSTONE = linear(0x9c8f7e)
const GRANITE = linear(0x9b9a92)
const GREYBLUE = linear(0x7d858c)
const SLATE = linear(0x5c6672)
const MOSS = linear(0x4f7a36)
const LICHEN = linear(0xb7b59a)
const WET_COOL = linear(0x3a4a52)
const PALETTE = [SANDSTONE, GRANITE, GREYBLUE, SLATE] as const
/** How much moss the flattest top may take — a CAP: the first cut let every
 *  facet over 0.45 up take it and a boulder wore a green coat — and how far
 *  above the water's level a stone still reads as wet (the ground's own
 *  `WET_BAND`). */
const MOSS_MAX = 0.7
const MOSS_UP = 0.62
const WET_BAND = 0.9

const cache = new Map<string, THREE.BufferGeometry>()

/** Face colours for one stone, at unit size, with the wet foot baked against
 *  `wet` (the level above the entity's origin, or −∞) at `size`. */
const shade = (bake: MeshBake, st: Stone, base: readonly number[], mossO: number, lichO: number, wet: number, size: number): void => {
  const t = st.tris
  const c = st.crag
  for (let f = 0; f < t.length; f += 9) {
    const a = [t[f]!, t[f + 1]!, t[f + 2]!]
    const b = [t[f + 3]!, t[f + 4]!, t[f + 5]!]
    const d = [t[f + 6]!, t[f + 7]!, t[f + 8]!]
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!
    const vx = d[0]! - a[0]!, vy = d[1]! - a[1]!, vz = d[2]! - a[2]!
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l; ny /= l; nz /= l
    const up = Math.max(0, ny)
    const cx = (a[0]! + b[0]! + d[0]!) / 3
    const cy = (a[1]! + b[1]! + d[1]!) / 3
    const cz = (a[2]! + b[2]! + d[2]!) / 3
    // Hollow or knob: how far the crag pushed this facet, 0 deep … 1 proud.
    const k = f / 3
    const hollow = (c[k]! + c[k + 1]! + c[k + 2]!) / 3
    const hn = Math.min(1, Math.max(0, (hollow - (1 - st.cragAmp)) / (2 * st.cragAmp)))
    // Sides a good deal darker than tops, or the facets read as one plane.
    const lit = (0.42 + 0.75 * Math.pow(up, 0.8)) * st.light * (0.7 + 0.55 * hn) * (hn > 0.8 ? 1 + (hn - 0.8) * 0.7 : 1)
    let col = [base[0]! * lit, base[1]! * lit, base[2]! * lit]
    const mossGate = noise3(cx * 1.3 + mossO, cy * 1.3, cz * 1.3 + mossO)
    const mossy = Math.min(1, Math.max(0, (up - MOSS_UP) / 0.3)) * Math.min(1, Math.max(0, (mossGate - 0.5) / 0.22)) * MOSS_MAX
    const lichen = (1 - up) * Math.min(1, Math.max(0, (noise3(cx * 5.5 + lichO, cy * 5.5, cz * 5.5 + lichO) - 0.7) / 0.1)) * 0.5
    const mossLit = 0.8 + 0.4 * up
    col = col.map((v, i) => v * (1 - mossy) + MOSS[i]! * mossLit * mossy)
    col = col.map((v, i) => v * (1 - lichen) + LICHEN[i]! * lit * lichen)
    if (Number.isFinite(wet)) {
      const wetness = Math.min(1, Math.max(0, (WET_BAND + wet - cy * size) / WET_BAND))
      col = col.map((v, i) => v * (1 - wetness) + (v * 0.6 * 0.7 + WET_COOL[i]! * 0.3) * wetness)
    }
    bake.tri(a, b, d, col, [nx, ny, nz])
  }
}

export default {
  model: {
    hideParts: 'all',
    make: (params) => {
      const size = rockSize(params)
      const seed = typeof params.seed === 'number' ? params.seed : 1
      const tint = typeof params.tint === 'number' ? params.tint : 0.5
      const wet = typeof params.wet === 'number' ? params.wet : -Infinity
      const shape = rockShapeOf(params)
      // Dry stones share a bake per archetype; a stone whose foot is inside
      // the wet band bakes it against its own height and size, in half-metre
      // buckets — the sharing the scatter's draw test holds on to.
      const near = wet > -WET_BAND
      const key = `${archetypeOf(seed)}:${tintBandOf(tint)}:${rockDetail(size)}${near ? `:w${Math.round(wet * 2)}:s${Math.round(size * 2)}` : ''}`
      let geo = cache.get(key)
      if (!geo) {
        const rng = prng(seed * 977 + 5)
        const bake = new MeshBake()
        const base = PALETTE[tintBandOf(tint)]!
        for (const st of shape.stones) shade(bake, st, base, rng() * 64, rng() * 64, near ? wet : -Infinity, size)
        geo = bake.geometry()
        cache.set(key, geo)
      }
      const mesh = new THREE.Mesh(geo, vertexCel('rock', { rim: 0.06 }))
      // NOT on `REFLECT_LAYER`: seven hundred stones are seven hundred draws
      // in the mirrored pass, for a reflection of pebbles. The trees are.
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.scale.setScalar(size)
      // Into the root stone's frame — the skin binds to that body.
      const root = rockRoot(params)
      mesh.position.set(-root[0], -root[1], -root[2])
      const scene = new THREE.Group()
      scene.add(mesh)
      return { scene }
    },
  },
} satisfies ViewDef
