import * as THREE from 'three'
import { vertexColor } from 'three/tsl'
import { makeCelMaterial } from '@schizo/client/materials'

/**
 * SCENERY, GENERATED — what the procedural skins share (ADR 0094): a seeded
 * PRNG, a coherent noise, a mesh baked from flat arrays with the attributes
 * the cel material reads, and that material with vertex colours driving it.
 * Render domain: `Math.random`-class freedom, but everything here is SEEDED
 * so a tree is the same tree every session and on every replica's screen.
 */

/**
 * The layer the water's planar reflection renders (`content/world/water.view.ts`):
 * the ground and the grown scenery join it; bodies, grass and the sheets do
 * not. Declared here rather than beside the water because an entity folder may
 * import this kit and not `content/world` (P1).
 */
export const REFLECT_LAYER = 2

/** mulberry32 — the same generator the dust seeds with. */
export function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const hash3 = (ix: number, iy: number, iz: number): number => {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 1274126177)) >>> 0
  h = (h ^ (h >>> 13)) >>> 0
  h = Math.imul(h, 1274126177) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const smooth = (t: number): number => t * t * (3 - 2 * t)
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

/** Coherent 3D value noise in [0, 1) — the snake's rock crag, verbatim. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const iz = Math.floor(z)
  const ux = smooth(x - ix)
  const uy = smooth(y - iy)
  const uz = smooth(z - iz)
  const c00 = lerp(hash3(ix, iy, iz), hash3(ix + 1, iy, iz), ux)
  const c10 = lerp(hash3(ix, iy + 1, iz), hash3(ix + 1, iy + 1, iz), ux)
  const c01 = lerp(hash3(ix, iy, iz + 1), hash3(ix + 1, iy, iz + 1), ux)
  const c11 = lerp(hash3(ix, iy + 1, iz + 1), hash3(ix + 1, iy + 1, iz + 1), ux)
  return lerp(lerp(c00, c10, uy), lerp(c01, c11, uy), uz)
}

/** sRGB hex → linear rgb, the space vertex colours are read in. */
export const linear = (hex: number): [number, number, number] => {
  const c = new THREE.Color(hex)
  return [c.r, c.g, c.b]
}

/** A growing, non-indexed mesh: triangles with a colour and, optionally, a
 *  normal per vertex. Flat-shaded when no normal is given. */
export class MeshBake {
  readonly pos: number[] = []
  readonly col: number[] = []
  readonly nrm: number[] = []

  tri(a: number[], b: number[], c: number[], colour: number[], normal?: number[]): void {
    this.pos.push(...a, ...b, ...c)
    for (let k = 0; k < 3; k++) this.col.push(...colour)
    if (normal) for (let k = 0; k < 3; k++) this.nrm.push(...normal)
    else {
      const ux = b[0]! - a[0]!, uy = b[1]! - a[1]!, uz = b[2]! - a[2]!
      const vx = c[0]! - a[0]!, vy = c[1]! - a[1]!, vz = c[2]! - a[2]!
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const l = Math.hypot(nx, ny, nz) || 1
      nx /= l; ny /= l; nz /= l
      for (let k = 0; k < 3; k++) this.nrm.push(nx, ny, nz)
    }
  }

  /** Two triangles. */
  quad(a: number[], b: number[], c: number[], d: number[], colour: number[], normal?: number[]): void {
    this.tri(a, b, c, colour, normal)
    this.tri(a, c, d, colour, normal)
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    // The cel material dissolves through `aFade` and reads it unconditionally.
    g.setAttribute('aFade', new THREE.Float32BufferAttribute(new Float32Array(this.pos.length / 3).fill(1), 1))
    g.computeBoundingSphere()
    return g
  }
}

/**
 * Sit a geometry ON the ground: translate it so its lowest vertex is `sink`
 * metres below y = 0. A generated shape does not know where its own base
 * ended up — a cragged stone's flat bottom lands wherever the noise put it —
 * and a skin is only planted if its base is.
 */
export function bed(geo: THREE.BufferGeometry, sink = 0): THREE.BufferGeometry {
  geo.computeBoundingBox()
  const min = geo.boundingBox?.min.y ?? 0
  geo.translate(0, -min - sink, 0)
  geo.computeBoundingSphere()
  return geo
}

/** The stock cel material driven by the baked vertex colours. Built once per
 *  look and shared — the WebGPU backend keys pipelines by shader anyway. */
const materials = new Map<string, THREE.Material>()
export function vertexCel(key: string, opts: { rim?: number; twoSided?: boolean } = {}): THREE.Material {
  let m = materials.get(key)
  if (!m) {
    m = makeCelMaterial({ colorNode: vertexColor(), rimStrength: opts.rim ?? 0.08 })
    if (opts.twoSided) m.side = THREE.DoubleSide
    materials.set(key, m)
  }
  return m
}
