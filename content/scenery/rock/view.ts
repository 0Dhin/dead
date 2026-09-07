import * as THREE from 'three'
import type { ViewDef } from '@schizo/client/def'
import { MeshBake, REFLECT_LAYER, bed, linear, noise3, prng, vertexCel } from '../kit.view'
import { rockRootY, rockSize } from './entity'

/**
 * A ROCK, CRAGGED (ADR 0094) — the snake's rock, ported: a low icosahedron
 * displaced radially by a coherent noise so no two are alike, squashed per
 * axis, flattened underneath so it sits, and FLAT-SHADED so every facet
 * takes its own cel band. Colour is a stone palette — tan, grey, slate by
 * the rock's own tint — lit at the tops and dark in the crevices by how far
 * a facet faces up, with a touch of moss on the flattest tops. One to three
 * stones per skin, the small ones grown into the big one's side.
 *
 * Replaces every prim of the `rock` def; the sim keeps one sphere to hit.
 */

const TAN = linear(0x9d8c6e)
const GREY = linear(0x8c8c90)
const SLATE = linear(0x66707e)
const MOSS = linear(0x4c6b34)
/** Crag: how far the noise pushes a vertex (fraction of radius) and how fine
 *  it is; how low the base is cut. */
const CRAG = 0.34
const CRAG_FREQ = 1.6
const BASE = 0.62

function stone(bake: MeshBake, rng: () => number, cx: number, cy: number, cz: number, r: number, tint: number): void {
  const ico = new THREE.IcosahedronGeometry(1, 1)
  const src = ico.getAttribute('position').array as Float32Array
  const n = ico.getAttribute('position').count
  const sx = r * (0.85 + rng() * 0.4)
  const sy = r * (0.55 + rng() * 0.4)
  const sz = r * (0.85 + rng() * 0.4)
  const yaw = rng() * Math.PI * 2
  const cosY = Math.cos(yaw)
  const sinY = Math.sin(yaw)
  const ox = rng() * 64
  const oy = rng() * 64
  const oz = rng() * 64
  const crag = CRAG * (0.6 + rng() * 0.8)
  const light = 0.9 + rng() * 0.32
  const base = tint < 0.45 ? TAN : tint < 0.7 ? GREY : SLATE
  const verts: number[][] = []
  const cragOf: number[] = []
  for (let v = 0; v < n; v++) {
    let x = src[v * 3]!
    let y = src[v * 3 + 1]!
    let z = src[v * 3 + 2]!
    const c = 1 + (noise3(x * CRAG_FREQ + ox, y * CRAG_FREQ + oy, z * CRAG_FREQ + oz) - 0.5) * 2 * crag
    x *= c; y *= c; z *= c
    if (y < -BASE) y = -BASE
    x *= sx; y *= sy; z *= sz
    verts.push([cx + x * cosY - z * sinY, cy + y, cz + x * sinY + z * cosY])
    cragOf.push(c)
  }
  for (let f = 0; f < n; f += 3) {
    const a = verts[f]!, b = verts[f + 1]!, c = verts[f + 2]!
    const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!
    const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l; ny /= l; nz /= l
    const up = Math.max(0, ny)
    // Sunlit tops, dark crevices: the facet's tilt, and how far the crag
    // pushed it IN (a hollow reads darker than a knob).
    const hollow = (cragOf[f]! + cragOf[f + 1]! + cragOf[f + 2]!) / 3
    const lit = (0.5 + 0.7 * Math.pow(up, 0.7)) * light * (0.85 + 0.3 * (hollow - 1 + crag) / (2 * crag))
    const mossy = up > 0.8 ? 0.3 * (up - 0.8) / 0.2 : 0
    const col = [0, 1, 2].map((k) => base[k]! * lit * (1 - mossy) + MOSS[k]! * mossy)
    bake.tri(a, b, c, col, [nx, ny, nz])
  }
  ico.dispose()
}

const cache = new Map<string, THREE.BufferGeometry>()
const ARCHETYPES = 12

function rockGeometry(seed: number, tint: number): THREE.BufferGeometry {
  const key = `${seed % ARCHETYPES}:${Math.round(tint * 3)}`
  let g = cache.get(key)
  if (g) return g
  const rng = prng(seed * 7919 + 13)
  const bake = new MeshBake()
  stone(bake, rng, 0, 0.2, 0, 1, tint)
  const extra = rng() < 0.65 ? 1 + (rng() < 0.4 ? 1 : 0) : 0
  for (let k = 0; k < extra; k++) {
    const a = rng() * Math.PI * 2
    const d = 0.8 + rng() * 0.4
    stone(bake, rng, Math.cos(a) * d, 0.05, Math.sin(a) * d, 0.35 + rng() * 0.3, tint)
  }
  // Bedded flat: the crag decides where a stone's underside ends up, so the
  // bake is shifted until its lowest vertex is the stone's foot.
  g = bed(bake.geometry())
  cache.set(key, g)
  return g
}

export default {
  model: {
    hideParts: 'all',
    make: (params) => {
      const size = rockSize(params)
      const seed = typeof params.seed === 'number' ? params.seed : 1
      const tint = typeof params.tint === 'number' ? params.tint : 0.5
      const mesh = new THREE.Mesh(rockGeometry(seed, tint), vertexCel('rock', { rim: 0.06 }))
      mesh.layers.enable(REFLECT_LAYER)
      mesh.castShadow = true
      mesh.receiveShadow = true
      mesh.scale.setScalar(size)
      // Down into the stone collider's frame — the same rule the tree keeps.
      mesh.position.y = -rockRootY(size)
      const scene = new THREE.Group()
      scene.add(mesh)
      return { scene }
    },
  },
} satisfies ViewDef
