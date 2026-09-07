import { dCos, dFbm2, dRidged2, dSin, heightfield, heightfieldAt, smoothstep, type PrimGeom, type SpawnParams } from '@schizo/engine'

/**
 * TERRAIN — the ground as a RECIPE (ADR 0094), and the one generator that
 * turns it into heights.
 *
 * The recipe is a handful of numbers and a list of stamps. It is the whole
 * description: the hub and every client build the same grid from it, so the
 * ground never crosses the wire and never lives in a binary nobody can diff.
 * Sim domain throughout — every op here is IEEE-exact (D1), which is what
 * lets a spawn height computed on one machine rest on the collider built on
 * another.
 *
 * Three layers, summed in this order:
 *
 *  1. THE FIELD — rolling ground everywhere, fbm around `field.y`. This is
 *     the horde's approach band, so its amplitude is kept low enough that no
 *     slope in it approaches the flow field's grade gate; `terrain.test.ts`
 *     sweeps the band and says so.
 *  2. THE RIM — the land rising toward the edge of the world, ridged noise on
 *     a smooth ramp from `r0` to `r1`, then climbing to the edge. It starts
 *     beyond the horde's spawn band on purpose: it is vista and a wall, never
 *     a route (docs/landscape.md).
 *  3. THE STAMPS — the authored part. A `flatten` pulls the ground to a level
 *     inside its shape (the plaza is one, and everything built on it was
 *     written against y = 0); a `raise` lifts it; a `pool` DIGS a basin and
 *     fills it to a level (ADR 0105 — the water is a level, not a mesh).
 *     Each blends out over its `skirt`. The studio's world tool edits these
 *     lines (`content/world/terrain.ts`).
 */

export type StampShape = 'disc' | 'box'

export interface TerrainStamp {
  kind: 'flatten' | 'raise' | 'pool'
  shape: StampShape
  x: number
  z: number
  /** Disc radius (m). */
  r?: number
  /** Box half-extents (m). */
  hx?: number
  hz?: number
  /** The level a flatten pulls to, the lift at a raise's centre, or a pool's
   *  WATER SURFACE (m). */
  h: number
  /** A pool's depth below its surface at the centre (m). The basin is dug
   *  from a bank `POOL_BANK` above the water at the stamp's edge, down a
   *  `POOL_SHORE`-metre slope to the waterline, then a smooth bowl. */
  depth?: number
  /**
   * How far a pool's EDGE wanders from its shape, as a fraction of its
   * radius (0 = the exact disc). The stamp's distance field is warped by a
   * two-octave noise of the position, so the shoreline grows bays and
   * points and no two pools are the same circle; the bed takes a rougher
   * copy of the same noise (`POOL_ROUGH`). A pool's FOOTPRINT — its liquid
   * volume, its surface sheet, the level `waterLevelAt` reports — stays the
   * bounding disc (`r · (1 + wobble)`): water is where the ground is under
   * the level, and the bank the warp leaves above it is dry by construction.
   */
  wobble?: number
  /** Render-only (ADR 0121): how thickly a pool grows LILY PADS on its shelf,
   *  0…1. The sim never reads it — the still pond and the tarn grow them, the
   *  shallows are the horde's ford and stay clear. */
  lilies?: number
  /** Metres past the edge over which the stamp fades to nothing. */
  skirt: number
  /** Render-only: the flattened ground is PAVED (the plaza's tarmac) rather
   *  than grass. The sim never reads it — a colour is the view's business. */
  paved?: boolean
  /** Why, in the author's words. Round-tripped by the studio, never read. */
  note?: string
}

export interface TerrainRecipe {
  seed: number
  /** Side of the square the ground covers (m). Beyond it there is nothing. */
  size: number
  /** Metres per height sample. 2 is one triangle pair per 4 m²: coarse enough
   *  that a 512 m world is 66k samples, fine enough under grass. */
  cell: number
  /** `amp`/`scale`/`octaves` is the fine roll underfoot; `hills`/`hillScale`
   *  a second, broader swell — the shapes that stand out of the mist. */
  field: { y: number; amp: number; scale: number; octaves: number; hills: number; hillScale: number }
  rim: { r0: number; r1: number; height: number; amp: number; scale: number; climb: number }
  stamps: readonly TerrainStamp[]
}

/** A bare `spawn('terrain')` — no recipe — is the old slab: flat at 0 over
 *  512 m. Tests that stand a thing on "the ground" get exactly what they had. */
const FLAT_TERRAIN: TerrainRecipe = {
  seed: 0,
  size: 512,
  cell: 8,
  field: { y: 0, amp: 0, scale: 0.01, octaves: 1, hills: 0, hillScale: 0.005 },
  rim: { r0: 1e9, r1: 2e9, height: 0, amp: 0, scale: 0.01, climb: 0 },
  stamps: [],
}

/** The most samples a side may carry: 1025² floats is 4 MB and ~2 M
 *  triangles, past which a trimesh stops being the cheap collider it is at
 *  257². A recipe asking for more is clamped, not refused. */
const MAX_SAMPLES = 1025

const numOr = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/**
 * The recipe a spawn carries, read defensively: params are untyped JSON on
 * the wire, and a missing field means the flat default's value for it, so a
 * partial recipe is still a world rather than a crash.
 */
export const recipeOf = (params: SpawnParams): TerrainRecipe => {
  const p = params as Partial<TerrainRecipe>
  const F = FLAT_TERRAIN
  const field = (p.field ?? {}) as Partial<TerrainRecipe['field']>
  const rim = (p.rim ?? {}) as Partial<TerrainRecipe['rim']>
  const size = Math.max(4, numOr(p.size, F.size))
  const cell = Math.max(size / (MAX_SAMPLES - 1), numOr(p.cell, F.cell))
  return {
    seed: numOr(p.seed, F.seed) | 0,
    size,
    cell,
    field: {
      y: numOr(field.y, F.field.y),
      amp: numOr(field.amp, F.field.amp),
      scale: numOr(field.scale, F.field.scale),
      octaves: Math.max(1, Math.min(8, numOr(field.octaves, F.field.octaves) | 0)),
      hills: numOr(field.hills, F.field.hills),
      hillScale: numOr(field.hillScale, F.field.hillScale),
    },
    rim: {
      r0: numOr(rim.r0, F.rim.r0),
      r1: numOr(rim.r1, F.rim.r1),
      height: numOr(rim.height, F.rim.height),
      amp: numOr(rim.amp, F.rim.amp),
      scale: numOr(rim.scale, F.rim.scale),
      climb: numOr(rim.climb, F.rim.climb),
    },
    stamps: Array.isArray(p.stamps) ? p.stamps.filter(isStamp) : [],
  }
}

const isStamp = (s: unknown): s is TerrainStamp => {
  if (!s || typeof s !== 'object') return false
  const o = s as Record<string, unknown>
  return (
    (o.kind === 'flatten' || o.kind === 'raise' || o.kind === 'pool') &&
    (o.shape === 'disc' || o.shape === 'box') &&
    typeof o.x === 'number' &&
    typeof o.z === 'number' &&
    typeof o.h === 'number' &&
    typeof o.skirt === 'number'
  )
}

/** Samples per side for a recipe — the grid is `n × n`, and `n − 1` cells. */
export const terrainSamples = (r: TerrainRecipe): number => Math.round(r.size / r.cell) + 1

/**
 * Signed distance from a stamp's edge: negative inside. A disc is exact; a
 * box is the rounded-corner SDF, so its skirt is the same width at a corner
 * as along a side (a Chebyshev box would fade twice as far diagonally). A
 * pool with `wobble` warps the field by a noise of the position — the
 * standard way to make an organic outline out of a primitive — scaled by
 * the pool's reach so a big lake gets big bays. Exported for the studio's
 * outline, which traces the zero of this rather than drawing the circle.
 */
export const stampDistance = (s: TerrainStamp, x: number, z: number): number => {
  const dx = x - s.x
  const dz = z - s.z
  let d: number
  if (s.shape === 'disc') d = Math.sqrt(dx * dx + dz * dz) - (s.r ?? 0)
  else {
    const qx = Math.abs(dx) - (s.hx ?? 0)
    const qz = Math.abs(dz) - (s.hz ?? 0)
    const ox = qx > 0 ? qx : 0
    const oz = qz > 0 ? qz : 0
    const outside = Math.sqrt(ox * ox + oz * oz)
    const inside = Math.min(Math.max(qx, qz), 0)
    d = outside + inside
  }
  const wobble = s.kind === 'pool' ? (s.wobble ?? 0) : 0
  if (wobble === 0) return d
  const reach = stampReach(s)
  // Two octaves at ~1.4 features per radius: bays a third of the pool wide,
  // with a smaller scallop on them. Seeded off the stamp's own place so two
  // pools never share an outline and moving one changes its shape smoothly.
  return d + wobble * reach * dFbm2(x * (1.4 / reach), z * (1.4 / reach), stampSeed(s), 2)
}

/** The half-size a stamp's warp and bowl are measured against. */
const stampReach = (s: TerrainStamp): number =>
  s.shape === 'disc' ? (s.r ?? 0) : Math.min(s.hx ?? 0, s.hz ?? 0)

/** A per-stamp noise seed from its position — an integer, as `dFbm2` wants. */
const stampSeed = (s: TerrainStamp): number => ((s.x * 7 + s.z * 13 + 4040) | 0) & 0xffff

/** How far a pool's footprint reaches from its centre at most — the bounding
 *  disc of the warped edge, which is what the liquid volume, the surface
 *  sheet and `waterLevelAt` all use. */
export const poolBound = (s: TerrainStamp): number => stampReach(s) * (1 + (s.wobble ?? 0))

/** A stamp's weight at a point: 1 inside, 0 past the skirt, smooth between. */
export const stampWeight = (s: TerrainStamp, x: number, z: number): number => {
  const d = stampDistance(s, x, z)
  if (d <= 0) return 1
  if (d >= s.skirt) return 0
  return 1 - smoothstep(d / s.skirt)
}

/**
 * A POOL'S BASIN (ADR 0105). The dug ground at a point, in the stamp's own
 * terms: at the stamp's edge the rim stands `POOL_BANK` above the water;
 * from there the bank runs down to the waterline over `POOL_SHORE` metres,
 * and past it a smooth bowl falls to `h − depth` at the centre. Smoothstep
 * on purpose — its flat start is a broad shallow shelf, which is where a
 * body wades, the foam sits and the horde can still cross; a bowl that
 * dropped straight off the shore would be a wall with water in it.
 */
/** A low rim over a long shore: 0.3 m over 2 m was ONE cell of the 2 m grid,
 *  and came out as a jagged ring of triangles round every pool. */
export const POOL_BANK = 0.12
export const POOL_SHORE = 3
export const POOL_DEPTH_DEFAULT = 2.2
/** The bed's unevenness as a share of the depth — a sandbar, a deeper
 *  channel — from the same noise family as the edge, at a finer scale. */
export const POOL_ROUGH = 0.1

/** The basin's floor at a point INSIDE (or on the edge of) a pool stamp;
 *  outside it, the rim height, which is what the skirt blends from. */
export const poolFloorAt = (s: TerrainStamp, x: number, z: number): number => {
  const depth = s.depth ?? POOL_DEPTH_DEFAULT
  const inward = -stampDistance(s, x, z)
  if (inward <= 0) return s.h + POOL_BANK
  if (inward <= POOL_SHORE) return s.h + POOL_BANK * (1 - inward / POOL_SHORE)
  const reach = stampReach(s) - POOL_SHORE
  const p = reach <= 1 ? 1 : Math.min(1, (inward - POOL_SHORE) / reach)
  const bowl = smoothstep(p)
  // The bed: a rougher noise, weighted by the bowl so the waterline itself
  // stays where the warp put it and only the floor under the water varies.
  const rough = (s.wobble ?? 0) > 0 ? POOL_ROUGH * depth * bowl * dFbm2(x * 0.11, z * 0.11, stampSeed(s) + 77, 2) : 0
  return s.h - depth * bowl + rough
}

/**
 * THE WATER'S LEVEL over a world (x, z), from the recipe alone: the highest
 * pool surface whose stamp holds the point, or `-Infinity` on dry ground.
 * The same answer the engine's `ctx.waterAt` gives once the ground has
 * spawned (the heightfield def turns every pool into a liquid volume of the
 * same footprint) — `site/test/water.test.ts` pins the two together. For
 * the world, the modes and the scatter, which place things before or beside
 * the sim and may not go and look.
 */
export const waterLevelAt = (r: TerrainRecipe, x: number, z: number): number => {
  let top = -Infinity
  for (const s of r.stamps) {
    if (s.kind !== 'pool') continue
    // The BOUNDING footprint, not the warped edge — the same shape the
    // liquid volume has. Where the bank stands above the level inside it,
    // the depth is negative and every reader treats that as dry.
    if (!inPoolBound(s, x, z)) continue
    if (s.h > top) top = s.h
  }
  return top
}

/** Inside a pool's bounding footprint: the disc of `poolBound` or the
 *  wobble-grown box. */
export const inPoolBound = (s: TerrainStamp, x: number, z: number): boolean => {
  const dx = x - s.x
  const dz = z - s.z
  if (s.shape === 'disc') {
    const b = poolBound(s)
    return dx * dx + dz * dz <= b * b
  }
  const grow = 1 + (s.wobble ?? 0)
  return Math.abs(dx) <= (s.hx ?? 0) * grow && Math.abs(dz) <= (s.hz ?? 0) * grow
}

/** The recipe's pools, in order — the shape every consumer of the water
 *  shares (the def's volumes, the view's surfaces, the studio's outlines). */
export const poolsOf = (r: TerrainRecipe): TerrainStamp[] => r.stamps.filter((s) => s.kind === 'pool')

/**
 * How far a pool SPILLS, in metres: the most its surface stands above the
 * natural ground on the ring just past its skirt, where the basin's blend has
 * let go. Zero or less is a pool held by its banks; anything above is water
 * the sim believes in and the view does not draw — the studio warns on it
 * and the shipped recipe's test refuses it.
 */
export const poolSpill = (r: TerrainRecipe, s: TerrainStamp): number => {
  let worst = -Infinity
  const N = 48
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 6.283185307179586
    const c = dCos(a)
    const sn = dSin(a)
    let x: number
    let z: number
    const spread = 1 + (s.wobble ?? 0)
    if (s.shape === 'disc') {
      const rr = poolBound(s) + s.skirt + 1
      x = s.x + c * rr
      z = s.z + sn * rr
    } else {
      const hx = (s.hx ?? 0) * spread + s.skirt + 1
      const hz = (s.hz ?? 0) * spread + s.skirt + 1
      // The rounded box's outline, by the same corner rule the SDF uses.
      const px = c * hx
      const pz = sn * hz
      const qx = Math.min(Math.max(px, -(s.hx ?? 0)), s.hx ?? 0)
      const qz = Math.min(Math.max(pz, -(s.hz ?? 0)), s.hz ?? 0)
      let dx = px - qx
      let dz = pz - qz
      const len = Math.sqrt(dx * dx + dz * dz)
      const grow = s.skirt + 1
      if (len > 1e-6) {
        dx = (dx / len) * grow
        dz = (dz / len) * grow
      }
      x = s.x + qx + dx
      z = s.z + qz + dz
    }
    const over = s.h - terrainHeightAt(r, x, z)
    if (over > worst) worst = over
  }
  return worst
}

/**
 * The recipe's height at a world (x, z), from the LAYERS — the continuous
 * function the grid samples. `terrainHeightAt` is the one to place things
 * with: it walks the sampled triangles, which is what the collider is.
 */
const terrainProfile = (r: TerrainRecipe, x: number, z: number): number => {
  const dist = Math.sqrt(x * x + z * z)
  let h = r.field.y + r.field.amp * dFbm2(x * r.field.scale, z * r.field.scale, r.seed, r.field.octaves)
  if (r.field.hills !== 0) h += r.field.hills * dFbm2(x * r.field.hillScale, z * r.field.hillScale, r.seed + 31, 2)
  if (dist > r.rim.r0) {
    const t = smoothstep(Math.min(1, (dist - r.rim.r0) / Math.max(1e-6, r.rim.r1 - r.rim.r0)))
    const ridge = dRidged2(x * r.rim.scale, z * r.rim.scale, r.seed + 77, 4)
    h += t * (r.rim.height + r.rim.amp * (ridge * 2 - 1))
    if (dist > r.rim.r1) h += (dist - r.rim.r1) * r.rim.climb
  }
  for (const s of r.stamps) {
    const w = stampWeight(s, x, z)
    if (w === 0) continue
    if (s.kind === 'raise') h += s.h * w
    else if (s.kind === 'flatten') h += (s.h - h) * w
    else h += (poolFloorAt(s, x, z) - h) * w
  }
  return h
}

/** Every sample of a recipe, in the heightfield's column-major order. Pure
 *  and unmemoised — `terrainHeights` is the one to call. */
export const buildTerrain = (r: TerrainRecipe): Float32Array => {
  const n = terrainSamples(r)
  const out = new Float32Array(n * n)
  for (let j = 0; j < n; j++) {
    const x = (j / (n - 1) - 0.5) * r.size
    for (let i = 0; i < n; i++) {
      const z = (i / (n - 1) - 0.5) * r.size
      out[j * n + i] = terrainProfile(r, x, z)
    }
  }
  return out
}

/**
 * Memoised by the recipe's JSON — the def's `parts` factory runs on every
 * spawn, snapshot import and studio commit, and 66k samples of five-octave
 * noise is real work to repeat for the same answer. A handful of recipes is
 * kept so a studio session flipping between edits does not thrash.
 */
const geoms = new Map<string, Extract<PrimGeom, { kind: 'heightfield' }>>()
const KEEP = 8

export const terrainGeom = (r: TerrainRecipe): Extract<PrimGeom, { kind: 'heightfield' }> => {
  const key = JSON.stringify(r)
  const hit = geoms.get(key)
  if (hit) return hit
  const n = terrainSamples(r)
  const g = heightfield(n, n, buildTerrain(r), r.size, r.size) as Extract<PrimGeom, { kind: 'heightfield' }>
  if (geoms.size >= KEEP) geoms.delete(geoms.keys().next().value!)
  geoms.set(key, g)
  return g
}

export const terrainHeights = (r: TerrainRecipe): Float32Array => terrainGeom(r).heights

/**
 * THE LAND MAP — what grows where, as four fields over the same grid the
 * heights use, one byte each per sample: `forest` (stands of trees and the
 * litter under them), `moist` (the wet lowland), `bare` (dirt: worn ground
 * round the lot, patches, and the tracks a ridged noise draws), `bloom`
 * (where flowers come up). ONE definition, three consumers: the scatter
 * places by it in the sim, the ground colours by it and the grass grows by
 * it in the view — so a stand of trees, its darker floor and its thinner
 * grass are one fact rather than three noises that happen to agree.
 *
 * Sim domain (the scatter spawns bodies from it), so `dFbm2`/`dRidged2` and
 * arithmetic only. Memoised beside the geometry.
 */
export interface LandMap {
  /** Samples per side — the height grid's. */
  n: number
  /** RGBA8, `[(j * n + i) * 4]` for column j (x) and row i (z): forest, moist, bare, bloom. */
  data: Uint8Array
}

/** Scales (1/m) and thresholds of the four fields. */
const LAND = {
  forestScale: 0.011,
  /** Added to the forest noise before the ease: at 0.1 the field averaged
   *  0.14 and only a twelfth of the ground was a stand; 0.32 gives a wood. */
  forestLift: 0.32,
  moistScale: 0.02,
  patchScale: 0.02,
  patchFrom: 0.52,
  trackScale: 0.012,
  trackFrom: 0.88,
  bloomScale: 0.035,
  bloomFrom: 0.25,
  /** Moisture from height: full below `wetHi`, none above `wetLo`. */
  wetLo: -1.5,
  wetHi: -3.5,
  /** A pool's SHORE (ADR 0105): the band above its waterline that is wet
   *  ground (reeds, dark mud) and the narrower one that is bare mud. Under the
   *  water the bed is mud and nothing grows. */
  shoreWet: 1.6,
  shoreMud: 0.25,
}

const clamp01 = (t: number): number => (t < 0 ? 0 : t > 1 ? 1 : t)
const smooth01 = (t: number): number => {
  const c = clamp01(t)
  return c * c * (3 - 2 * c)
}

/** The forest field at a world (x, z), 0 open … 1 dense stand. */
export const forestAt = (r: TerrainRecipe, x: number, z: number): number =>
  smooth01(dFbm2(x * LAND.forestScale, z * LAND.forestScale, r.seed + 909, 2) * 1.2 + LAND.forestLift)

/** The four fields at a world (x, z), each 0…1. */
export const landAt = (r: TerrainRecipe, x: number, z: number): { forest: number; moist: number; bare: number; bloom: number } => {
  const y = terrainHeightAt(r, x, z)
  const forest = forestAt(r, x, z)
  const moistN = dFbm2(x * LAND.moistScale, z * LAND.moistScale, r.seed + 303, 2) * 0.5 + 0.5
  let moist = smooth01((LAND.wetLo - y) / (LAND.wetLo - LAND.wetHi)) * (0.55 + 0.45 * moistN)
  // The shore of a pool is wet whatever height the world is at: measured
  // from the pool's OWN level, out to its skirt, so a tarn on the high field
  // still has reeds. Under the water the bed is mud.
  let shore = 0
  for (const s of r.stamps) {
    if (s.kind !== 'pool') continue
    if (stampWeight(s, x, z) === 0) continue
    const above = y - s.h
    const wet = above <= 0 ? 1 : smooth01(1 - above / LAND.shoreWet)
    if (wet > shore) shore = wet
  }
  if (shore > moist) moist = shore
  // Dirt: the worn ground round each flatten stamp's skirt (inside the lot
  // is paved, not bare), patches where the meadow thins, and tracks.
  let worn = 0
  for (const s of r.stamps) {
    if (s.kind !== 'flatten') continue
    const w = stampWeight(s, x, z)
    const ring = 4 * w * (1 - w) // peaks half way down the skirt
    if (ring > worn) worn = ring
  }
  const patch = smooth01((dFbm2(x * LAND.patchScale, z * LAND.patchScale, r.seed + 707, 3) - LAND.patchFrom) * 3) * (1 - forest)
  const track = smooth01((dRidged2(x * LAND.trackScale, z * LAND.trackScale, r.seed + 808, 1) - LAND.trackFrom) * 10) * 0.8
  // Mud at the waterline: a pool's bed and the strip just above it.
  let mud = 0
  for (const s of r.stamps) {
    if (s.kind !== 'pool') continue
    if (stampWeight(s, x, z) === 0) continue
    const above = y - s.h
    const m = above <= 0 ? 0.6 : 0.6 * smooth01(1 - above / LAND.shoreMud)
    if (m > mud) mud = m
  }
  const bare = clamp01(Math.max(Math.max(patch, track, worn * 0.7) * (1 - 0.5 * moist), mud))
  const bloom = smooth01((dFbm2(x * LAND.bloomScale, z * LAND.bloomScale, r.seed + 505, 2) - LAND.bloomFrom) * 3) * (1 - forest) * (1 - bare)
  return { forest, moist, bare, bloom }
}

const landMaps = new Map<string, LandMap>()

export const landMap = (r: TerrainRecipe): LandMap => {
  const key = JSON.stringify(r)
  const hit = landMaps.get(key)
  if (hit) return hit
  const n = terrainSamples(r)
  const data = new Uint8Array(n * n * 4)
  for (let j = 0; j < n; j++) {
    const x = (j / (n - 1) - 0.5) * r.size
    for (let i = 0; i < n; i++) {
      const z = (i / (n - 1) - 0.5) * r.size
      const l = landAt(r, x, z)
      const k = (j * n + i) * 4
      data[k] = Math.round(l.forest * 255)
      data[k + 1] = Math.round(l.moist * 255)
      data[k + 2] = Math.round(l.bare * 255)
      data[k + 3] = Math.round(l.bloom * 255)
    }
  }
  const out = { n, data }
  if (landMaps.size >= KEEP) landMaps.delete(landMaps.keys().next().value!)
  landMaps.set(key, out)
  return out
}

/** The ground under a world (x, z) for a recipe spawned at the origin — the
 *  sampled triangle, exactly what the collider answers. */
export const terrainHeightAt = (r: TerrainRecipe, x: number, z: number): number =>
  heightfieldAt(terrainGeom(r), x, z)

/** m of water over the ground past which `worstGradeIn` stops caring about
 *  the slope — the flow raster's own wade gate, restated because the engine's
 *  index does not export it and this kit imports nothing but the index. */
const WADE_GRADE_SKIP = 1.2

/**
 * The steepest rise per metre inside `radius` of the origin, sampled every
 * `step` m — the number the horde's band is judged by, against the flow
 * raster's gate. One definition for the test that pins the shipped recipe
 * and the studio readout that warns while you edit one.
 */
export const worstGradeIn = (r: TerrainRecipe, radius: number, step = 1): number => {
  let worst = 0
  for (let x = -radius; x <= radius; x += step) {
    for (let z = -radius; z <= radius; z += step) {
      if (x * x + z * z > radius * radius) continue
      const h = terrainHeightAt(r, x, z)
      // A bed under more water than a walker wades is not ground the band
      // walks (ADR 0105): the raster blocks it whatever its slope, and a
      // steep channel in a lake's middle is a lake, not a wall.
      if (waterLevelAt(r, x, z) - h > WADE_GRADE_SKIP) continue
      const gx = Math.abs(terrainHeightAt(r, x + 1, z) - h)
      const gz = Math.abs(terrainHeightAt(r, x, z + 1) - h)
      if (gx > worst) worst = gx
      if (gz > worst) worst = gz
    }
  }
  return worst
}
