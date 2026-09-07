import { dCos, dSin } from '@schizo/engine'
import { noise3, prng } from '../kit'

/**
 * A ROCK'S SHAPE (ADR 0120) — grown ONCE, from the seed, for both halves.
 *
 * The collider used to be one sphere and the skin a cragged mesh, and the two
 * had nothing in common but a radius: a squashed stone's top sat half a metre
 * under the sphere's, its sides half a metre inside. So the shape is computed
 * here, in the SIM domain (`entity.ts` reaches it, hence `dSin`/`dCos`, and
 * `Math.sqrt`/`floor`/`imul` only), and `entity.ts` makes one convex hull per
 * stone from these points while `view.ts` draws these same triangles. What you
 * stand on is what you see, by construction rather than by matching numbers.
 *
 * A rock is one to three STONES: an icosphere pushed in and out by two octaves
 * of a coherent noise (a blocky one for shoulders and slabs, a finer one for
 * crag), squashed per axis, turned, cut flat underneath, and the whole bedded
 * so its lowest point is the entity's origin. Twelve archetypes per tint band
 * and detail — the view caches geometry by the same key.
 */

/** Distinct shapes per (tint band, detail); `archetypeOf` folds a seed to one. */
export const ROCK_ARCHETYPES = 12
export const archetypeOf = (seed: number): number => ((seed % ROCK_ARCHETYPES) + ROCK_ARCHETYPES) % ROCK_ARCHETYPES
/** Tint quantised to four bands — four palettes in `view.ts`. */
export const tintBandOf = (tint: number): number => Math.max(0, Math.min(3, Math.floor(tint * 4)))
/** Icosphere subdivision by size — `detail` splits each of the twenty faces
 *  into detail² triangles: a boulder over `DETAIL_FROM` metres takes 180 faces
 *  a stone, anything smaller 80. */
export const DETAIL_FROM = 1.2
/** …and a boulder over `DETAIL_BIG` takes 320: at five metres across a
 *  180-face stone is papercraft, each facet the size of a door. */
export const DETAIL_BIG = 2.2
export type RockDetail = 2 | 3 | 4
export const rockDetail = (size: number): RockDetail => (size >= DETAIL_BIG ? 4 : size >= DETAIL_FROM ? 3 : 2)

/** Crag: the blocky octave's reach (fraction of radius) and frequency, the
 *  fine octave's share of it and frequency; how low the base is cut. */
const CRAG = 0.38
const CRAG_FREQ = 1.4
const FINE_SHARE = 0.55
const FINE_FREQ = 2.9
const BASE = 0.58

export interface Stone {
  /** Centre of the stone's points, in the entity frame (unit size). */
  centre: [number, number, number]
  /** The stone's vertices, flat xyz, RELATIVE to `centre` — the hull's input. */
  points: Float32Array
  /** Non-indexed triangles, flat xyz in the ENTITY frame — what is drawn. */
  tris: Float32Array
  /** Per triangle vertex: the crag factor the noise applied (1 = untouched). */
  crag: Float32Array
  /** The crag amplitude this stone was grown with. */
  cragAmp: number
  /** The stone's own light lot — a stone in a family is not lit like its neighbour. */
  light: number
}

export interface RockShape {
  stones: Stone[]
  /** The first stone's centre — the ROOT part, where a skin binds. */
  root: [number, number, number]
}

const T = (1 + Math.sqrt(5)) / 2
// prettier-ignore
const ICO_V: number[][] = [
  [-1, T, 0], [1, T, 0], [-1, -T, 0], [1, -T, 0],
  [0, -1, T], [0, 1, T], [0, -1, -T], [0, 1, -T],
  [T, 0, -1], [T, 0, 1], [-T, 0, -1], [-T, 0, 1],
]
// prettier-ignore
const ICO_F: number[][] = [
  [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
  [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
  [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
  [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
]

/** The unit icosphere at `detail`, as non-indexed triangles (flat xyz).
 *  Shared edges carry duplicate vertices, which is harmless: the displacement
 *  is a function of position, so the copies move together and no seam opens. */
const icosphere = (detail: number): number[] => {
  const out: number[] = []
  const at = (a: number[], b: number[], c: number[], i: number, j: number): number[] => {
    const u = i / detail
    const v = j / detail
    const x = a[0]! + (b[0]! - a[0]!) * u + (c[0]! - a[0]!) * v
    const y = a[1]! + (b[1]! - a[1]!) * u + (c[1]! - a[1]!) * v
    const z = a[2]! + (b[2]! - a[2]!) * u + (c[2]! - a[2]!) * v
    const l = Math.sqrt(x * x + y * y + z * z)
    return [x / l, y / l, z / l]
  }
  for (const f of ICO_F) {
    const a = ICO_V[f[0]!]!
    const b = ICO_V[f[1]!]!
    const c = ICO_V[f[2]!]!
    for (let i = 0; i < detail; i++) {
      for (let j = 0; i + j < detail; j++) {
        out.push(...at(a, b, c, i, j), ...at(a, b, c, i + 1, j), ...at(a, b, c, i, j + 1))
        if (i + j < detail - 1) out.push(...at(a, b, c, i + 1, j), ...at(a, b, c, i + 1, j + 1), ...at(a, b, c, i, j + 1))
      }
    }
  }
  return out
}
const SPHERES: Record<number, number[]> = {}
const sphereOf = (detail: number): number[] => (SPHERES[detail] ??= icosphere(detail))

/** One stone into `tris`/`crag`, at (cx, 0, cz) before bedding. */
const stone = (rng: () => number, cx: number, cz: number, r: number, detail: number, tris: number[], crag: number[]): { cragAmp: number; light: number } => {
  const src = sphereOf(detail)
  const sx = r * (0.85 + rng() * 0.4)
  const sy = r * (0.5 + rng() * 0.4)
  const sz = r * (0.85 + rng() * 0.4)
  const yaw = rng() * 6.283185307179586
  const cosY = dCos(yaw)
  const sinY = dSin(yaw)
  const ox = rng() * 64
  const oy = rng() * 64
  const oz = rng() * 64
  const cragAmp = CRAG * (0.6 + rng() * 0.8)
  const light = 0.9 + rng() * 0.32
  for (let v = 0; v < src.length; v += 3) {
    let x = src[v]!
    let y = src[v + 1]!
    let z = src[v + 2]!
    const blocky = (noise3(x * CRAG_FREQ + ox, y * CRAG_FREQ + oy, z * CRAG_FREQ + oz) - 0.5) * 2
    const fine = (noise3(x * FINE_FREQ + oz, y * FINE_FREQ + ox, z * FINE_FREQ + oy) - 0.5) * 2
    const c = 1 + (blocky + fine * FINE_SHARE) * cragAmp
    x *= c
    y *= c
    z *= c
    if (y < -BASE) y = -BASE
    x *= sx
    y *= sy
    z *= sz
    tris.push(cx + x * cosY - z * sinY, y, cz + x * sinY + z * cosY)
    crag.push(c)
  }
  return { cragAmp, light }
}

const cache = new Map<string, RockShape>()

/**
 * The shape for a seed, tint and detail, at UNIT size — both halves scale it
 * by the rock's `size`. Memoised: the same archetype is asked for by every
 * placement that shares it, on spawn and on bind.
 */
export function rockShape(seed: number, tint: number, detail: RockDetail): RockShape {
  const arch = archetypeOf(seed)
  const band = tintBandOf(tint)
  const key = `${arch}:${band}:${detail}`
  const hit = cache.get(key)
  if (hit) return hit
  const rng = prng(arch * 7919 + band * 131 + detail * 17 + 13)
  const stones: Stone[] = []
  const grow = (cx: number, cz: number, r: number): void => {
    const tris: number[] = []
    const crag: number[] = []
    const { cragAmp, light } = stone(rng, cx, cz, r, detail, tris, crag)
    stones.push({ centre: [0, 0, 0], points: new Float32Array(0), tris: new Float32Array(tris), crag: new Float32Array(crag), cragAmp, light })
  }
  grow(0, 0, 1)
  const extra = rng() < 0.65 ? 1 + (rng() < 0.4 ? 1 : 0) : 0
  for (let k = 0; k < extra; k++) {
    const a = rng() * 6.283185307179586
    const d = 0.8 + rng() * 0.4
    grow(dCos(a) * d, dSin(a) * d, 0.35 + rng() * 0.3)
  }
  // Bed the whole rock: the crag decides where each stone's underside ended
  // up, so the lowest vertex of all of them becomes the origin's height.
  let minY = Infinity
  for (const s of stones) for (let i = 1; i < s.tris.length; i += 3) if (s.tris[i]! < minY) minY = s.tris[i]!
  for (const s of stones) {
    const t = s.tris
    let sx = 0
    let sy = 0
    let sz = 0
    const n = t.length / 3
    for (let i = 0; i < t.length; i += 3) {
      t[i + 1] = t[i + 1]! - minY
      sx += t[i]!
      sy += t[i + 1]!
      sz += t[i + 2]!
    }
    s.centre = [sx / n, sy / n, sz / n]
    const pts = new Float32Array(t.length)
    for (let i = 0; i < t.length; i += 3) {
      pts[i] = t[i]! - s.centre[0]
      pts[i + 1] = t[i + 1]! - s.centre[1]
      pts[i + 2] = t[i + 2]! - s.centre[2]
    }
    s.points = pts
  }
  const shape: RockShape = { stones, root: stones[0]!.centre }
  cache.set(key, shape)
  return shape
}
