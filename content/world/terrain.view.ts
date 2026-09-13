import * as THREE from 'three'
import { color, float, int, ivec2, mix, mx_fractal_noise_float, mx_noise_float, normalWorld, positionWorld, smoothstep, texture, uniform, uniformArray, vec2, vec3 } from 'three/tsl'
import type { Node, UniformNode } from 'three/webgpu'
import { asFloat, asVec3, asVec4 } from './tsl.view'
import { REFLECT_LAYER } from '../scenery/kit.view'
import type { View } from '@schizo/client'
import { makeCelMaterial } from '@schizo/client/materials'
import { heightfieldMesh, type BodyRec, type PrimGeom, type SimWorld } from '@schizo/engine'
import { landMap, poolsOf, recipeOf, type TerrainRecipe, type TerrainStamp } from '../terrain/kit'
import { PALETTE } from './palette.view'
import type { Quality } from './quality.view'

/**
 * THE GROUND, DRAWN (ADR 0094) — one mesh over the sim's own heightfield, in
 * the stock cel material.
 *
 * ── It draws the collider, not a picture of it ──
 *
 * The vertices and the triangles are `heightfieldMesh`'s — the same arrays
 * the trimesh collider was built from — so a foot planted by the sim's ray
 * sits on the drawn surface to the float. There is no second tessellation to
 * disagree, and no LOD yet: 132k triangles is one draw and a fraction of a
 * millisecond, and the mist ends the far field long before a coarser ring
 * would pay for itself. `docs/landscape.md` names the ring scheme for when a
 * world outgrows one draw.
 *
 * ── The colour is a function, not a texture ──
 *
 * Breath of the Wild's ground is low-frequency: big soft colour fields, a
 * slope-driven rock break, a value shift with altitude, and the cel bands
 * doing the rest. So the albedo here is a few noises, a slope, a height and
 * a drifting cloud mask, evaluated per fragment, and the plaza is the one
 * flatten stamp painted as tarmac —
 * the colour the old slab was, so the shipped plaza reads as it did. The
 * grass field in `grass.view.ts` reads THIS function for its root colour,
 * which is what makes blades thinning out with distance land on the same
 * green rather than on a different one.
 *
 * ── Bound lazily, from the world ──
 *
 * The environment is built before the world has bodies, so the mesh is built
 * on the first frame a heightfield body exists and rebuilt if that body is
 * replaced (a studio commit is a despawn and a respawn). One Map lookup per
 * frame once bound.
 */

/** THE BIOME'S COLOURS are `content/world/palette.view.ts` — see its header for
 *  what belongs there and what stays here (colours and the numbers that ARE
 *  the surface; not the scales, widths and thresholds below). */
const G = PALETTE.ground
/** Sun-bleached straw for the dry swathes: sparse patches on a 55 m field,
 *  thresholded so most of the meadow stays green. `DRY_EDGE` is the width of
 *  the fade at a swathe's rim. */
const DRY_M = 55
const DRY_COVER = 0.64
const DRY_EDGE = 0.24
/** How far the ground bleaches inside a swathe; the blades go further. */
const DRY_GROUND = 0.45
/** Cloud shadows over the land: dapples of this scale sliding on the wind,
 *  darkening this much under cover. The cheapest cue that the land is big.
 *  The threshold slides with the mood's cover so a clear day shows a few
 *  drifting shadows and an overcast one keeps half the land in them. */
const CLOUD_M = 140
const CLOUD_DRIFT = 0.35
const CLOUD_SHADE = 0.26
/** The high rim: bleached toward `G.alpine` above `ALT_LO`, fully by `ALT_HI`. */
const ALT_LO = 34
const ALT_HI = 90
/** Slope (as normal.y = cos θ) where rock starts and where it is total:
 *  0.84 ≈ 33°, 0.66 ≈ 49°. Grass holds on any slope a body can walk. */
const ROCK_FROM = 0.84
const ROCK_FULL = 0.66
/** Macro noise: ~70 m colour fields. Fine noise: ~18 m dry patches. */
const MACRO_M = 70
const FINE_M = 18
/** Metres over which tarmac fades into grass at the plaza's edge. A crisp
 *  kerb rather than the stamp's 26 m skirt: the lot ends where it ends. */
const PAVED_FADE = 3
/**
 * THE TARMAC IS LOSING (ADR 0099).
 *
 * The lot ended at a crisp three-metre kerb and meadow began, as though
 * somebody had mowed it last week — on a plaza the whole game is premised on
 * people having abandoned. So the tarmac gets cracks: `1 − |noise|` peaks
 * along the noise's own zero crossings, which is the standard way to draw a
 * WINDING LINE rather than a blob, and the threshold picks the thin band
 * round it. The grass reads the same mask (`grass.view.ts`, `CRACK_GRASS`)
 * so a blade comes up exactly where the ground has split, and moss follows
 * the joints because that is where the water sits.
 *
 * ONE fractal noise, and that is deliberate: this is evaluated per fragment
 * across the whole screen, and most of those fragments are nowhere near the
 * lot. A second octave would double the cost of a term that is multiplied by
 * zero over four fifths of the map.
 */
const CRACK_M = 5
const CRACK_FROM = 0.8
/** Moss in the joints, and the broad damp bloom on worn tarmac. */
const MOSS_JOINT = 0.8
const MOSS_WEAR = 0.24
const MOSS_MIX = 0.72
/**
 * THE WATERLINE (ADR 0105). Ground under a pool's surface is its BED — a
 * dark silt, cooler than the mud the land map already paints, and it darkens
 * with depth (`G.bedDeepM`) so the shallows read pale through the water and
 * the middle falls away. Above the line a wet band: darker, more saturated, a
 * hair glossier than dry ground, fading out over `WET_BAND` metres. The same
 * pools drive the sim's volumes, the surface and the grass; this is the one
 * texel of it the ground itself paints.
 */
const WET_BAND = 0.9
/** THE LINE ITSELF is soft and wobbled: bed to wet over ±`SHORE_SOFT` metres of
 *  height, the crossing pushed about by `SHORE_WOBBLE` of a noise at
 *  `SHORE_NOISE_M`, and a pale silt mottle over `SILT_BAND` either side. The
 *  first cut stepped in 13 cm, which on a 2 m grid drew the terrain's
 *  triangles round every pool as a hard line (docs/water.md §6). */
const SHORE_SOFT = 0.2
const SHORE_WOBBLE = 0.1
const SHORE_NOISE_M = 0.7
const SILT_BAND = 0.5
/**
 * WEED BEDS (ADR 0127) — ragged dark patches on a pool's shelf, drawn as the
 * BED going dark rather than as geometry: at half a metre under a eutrophic
 * surface that is all a weed bed is, and a species on the grass pipeline
 * would be a thousand instances nobody can resolve.
 *
 * ONE octave at `WEED_M`, gated to the band a plant can root in and reach the
 * light through — the same window the lily pads use and for the same reason,
 * so a pool's pads sit over its weed instead of beside it.
 *
 * One and not two for the reason `crackAt`'s note above gives: this is
 * evaluated per fragment across the whole screen and is multiplied by zero
 * over all of it but the pools. A second octave would double a term nobody
 * can resolve anyway — it is seen through half a metre of murky water and
 * through the surface's refraction offset.
 */
const WEED_M = 3.4
const WEED_FROM = 0.2
const WEED_TO = 1.9
/** The most pools a world may carry into the shader — a uniform array's
 *  length is compile-time. The recipe may hold more; the ground paints the
 *  first eight. */
export const MAX_POOLS = 8

/** How cracked the tarmac is at a world (x, z), 0 sound … 1 split open. The
 *  grass reads it too, so a blade comes up where the ground has parted. */
export const crackAt = (xz: Node<'vec2'>) =>
  smoothstep(CRACK_FROM, 1, float(1).sub(mx_fractal_noise_float(xz.mul(1 / CRACK_M), 2, 2, 0.5).abs()))

/** How paved a world (x, z) is: 1 on the lot, 0 past `PAVED_FADE` beyond its
 *  edge — a rounded-box SDF against the stamp. The grass reads it too, so no
 *  blade grows through tarmac. */
export const pavedWeight = (paved: PavedUniforms, xz: Node<'vec2'>) => {
  const q = vec2(xz.x.sub(paved.centre.x).abs().sub(paved.half.x), xz.y.sub(paved.centre.y).abs().sub(paved.half.y))
  const outside = float(q.max(0).length())
  const inside = float(q.x.max(q.y).min(0))
  const d = outside.add(inside)
  return float(1).sub(smoothstep(float(0), float(PAVED_FADE), d)).mul(paved.on)
}

/**
 * THE LOOK'S HANDLES the ground and the grass share, driven per frame by
 * the environment: the sun (for the grass's back-scatter), how much of the
 * sky is cloud, how high the sun is, and the one wind phase everything in
 * the air drifts on.
 */
export interface LookUniforms {
  sunDir: UniformNode<'vec3', THREE.Vector3>
  cloudCover: UniformNode<'float', number>
  /** 1 by day, 0 by night — gates what only sunlight does. */
  day: UniformNode<'float', number>
  windPhase: UniformNode<'float', number>
  /**
   * THE KEY'S OWN COLOUR (ADR 0098) — whatever is in the sky tonight.
   *
   * The grass needs it for the two terms that are the LIGHT rather than the
   * surface: a specular sheen is the light's colour by definition, and
   * back-scatter is that light transmitted through a leaf. Both used to be
   * hard-coded (a cream glint, a fixed green glow), which meant `bloodmoon`
   * put summer highlights on the meadow under a red moon and `neon` fought a
   * magenta key. A mood owns the light; nothing downstream should be
   * asserting what colour it is.
   */
  keyColor: UniformNode<'color', THREE.Color>
  /**
   * THE SHADE'S HUE, at unit value — the hemisphere fill normalised.
   *
   * What occlusion should drift TOWARD. The cel material's header makes the
   * point that BotW shadows read as colour rather than as darkness, and the
   * hemisphere fill IS the shade side in this world (the ramp bands only the
   * key's term). Normalised because the darkening is the occlusion term's job
   * and the brightness is the light's; multiplying albedo by a dim fill would
   * make the same clump twice as dark at night as at noon, which is the sun
   * being applied twice.
   */
  shadeTint: UniformNode<'color', THREE.Color>
  /**
   * 0 broad daylight … 1 full dark — the mood's own starfield weight.
   *
   * The only signal in the table that actually tracks the HOUR. `day`
   * saturates by mid-morning and stays there (it is `sunPos.y × 4` clamped),
   * so it cannot tell noon from dusk, and the insects need to: midges and
   * mayflies are a crossover phenomenon, and `4n(1−n)` peaks exactly where
   * this is half up.
   */
  night: UniformNode<'float', number>
}

/**
 * The land map as a texture (RGBA8, linear-filtered — bytes filter freely
 * where a 32-bit float would not): forest, moist, bare, bloom, over the
 * height grid's frame. `sample` reads it at a world xz.
 */
export interface LandTexture {
  node: ReturnType<typeof texture>
  origin: UniformNode<'vec2', THREE.Vector2>
  size: UniformNode<'vec2', THREE.Vector2>
}

export const landSample = (land: LandTexture, xz: Node<'vec2'>) =>
  // The grid is column-major like the heights — texel x runs along world z
  // and texel y along world x — so the sample's uv is (z, x). Read as (x, z)
  // the whole map came back transposed and the flowers grew where the sim
  // had put a stand.
  land.node.sample(vec2(xz.y.sub(land.origin.y).div(land.size.y), xz.x.sub(land.origin.x).div(land.size.x)))

const makeLookUniforms = (): LookUniforms => ({
  sunDir: uniform(new THREE.Vector3(0, 1, 0)),
  cloudCover: uniform(0.3),
  day: uniform(0),
  windPhase: uniform(0),
  keyColor: uniform(new THREE.Color(1, 1, 1)),
  shadeTint: uniform(new THREE.Color(1, 1, 1)),
  night: uniform(1),
})

/** How much of a spot is under cloud right now, as a multiplier on albedo
 *  (1 clear … 1 − CLOUD_SHADE under cover), shared by the ground and every
 *  blade root so a cloud crosses a meadow and its grass together. Night-gated:
 *  no sun, no shadow. */
export const cloudShade = (look: LookUniforms, xz: Node<'vec2'>) => {
  const drift = look.windPhase.mul(CLOUD_DRIFT)
  const n = mx_fractal_noise_float(xz.mul(1 / CLOUD_M).add(vec2(drift, drift.mul(0.4))), 2, 2, 0.5)
  const lo = float(0.36).sub(look.cloudCover.mul(0.5))
  const cover = asFloat(smoothstep(lo, lo.add(0.2), n))
  return float(1).sub(cover.mul(CLOUD_SHADE).mul(look.day))
}

/** The dry-straw field, 0 green … 1 straw — sparse swathes the ground and
 *  the blades bleach together. */
export const dryField = (xz: Node<'vec2'>) => {
  const n = mx_fractal_noise_float(xz.mul(1 / DRY_M).add(vec2(31.7, 7.3)), 2, 2, 0.5).mul(0.5).add(0.5)
  return smoothstep(DRY_COVER, DRY_COVER + DRY_EDGE, n)
}

/** Slope-only grass mask: 1 on ground that grows, 0 on rock — the same
 *  break the albedo uses, so blades stop exactly where the colour does. */
export const grassOnSlope = (normalY: Node<'float'>) => float(1).sub(smoothstep(ROCK_FROM, ROCK_FULL, normalY))

/**
 * Ground albedo at a world position and normal — the terrain's per-fragment
 * colour, and what the grass reads for its roots (with the blade's ROOT
 * position and the terrain normal under it, so a blade and the ground it
 * stands on are one green). `paved` is the plaza box, driven from the recipe.
 */
export const groundAlbedo = (
  paved: PavedUniforms,
  look: LookUniforms,
  land: LandTexture,
  pos: Node<'vec3'> = positionWorld,
  normal: Node<'vec3'> = normalWorld,
  water: WaterUniforms | null = null,
) => {
  const p = pos
  const l = landSample(land, p.xz)
  const macro = mx_fractal_noise_float(p.xz.mul(1 / MACRO_M), 2, 2, 0.5).mul(0.5).add(0.5)
  const fine = mx_fractal_noise_float(p.xz.mul(1 / FINE_M).add(vec2(31.7, 11.3)), 2, 2, 0.5)
  const grass = mix(color(G.grassWarm), color(G.grassCool), macro)
  const mottle = smoothstep(0.12, 0.45, fine).mul(0.25)
  const field = mix(mix(grass, color(G.grassPale), mottle), color(G.grassWet), l.g.mul(0.6))
  const straw = mix(field, color(G.straw), dryField(p.xz).mul(DRY_GROUND))
  // The forest floor: litter under a stand, darkening with its density.
  const floor = mix(straw, color(G.litter), smoothstep(0.35, 0.8, l.r).mul(0.75))
  // Bare earth, mud where it is wet, a crumbly mottle so a patch is not one flat brown.
  const earth = mix(mix(color(G.dirt), color(G.dirtPale), smoothstep(-0.2, 0.4, fine)), color(G.mud), l.g)
  const dirt = mix(floor, earth, smoothstep(0.25, 0.7, l.b))
  const rock = mix(color(G.rockDark), color(G.rockLight), macro)
  const rockMix = smoothstep(ROCK_FROM, ROCK_FULL, normal.y)
  const alt = smoothstep(ALT_LO, ALT_HI, p.y)
  const ground = mix(mix(dirt, rock, rockMix), color(G.alpine), alt.mul(0.5))
  // The lot, losing: moss along the cracks and a broad damp bloom on the
  // worn parts, on the `fine` noise the mottle already pays for.
  //
  // `crackAt` is the fifth fractal noise here and `pavedWeight` is zero over
  // four fifths of the map, so an `If` round it would be exact and cheaper —
  // but `groundAlbedo` is built outside any `Fn`, where TSL has no stack for
  // a branch (`If` throws). Wrapping it changes how every caller emits,
  // including the grass rings; make that change with a frame in front of you.
  const moss = asFloat(
    crackAt(p.xz).mul(MOSS_JOINT).add(smoothstep(-0.1, 0.5, fine).mul(MOSS_WEAR)).clamp(0, 1),
  )
  const tarmac = mix(color(G.paved), color(G.moss), moss.mul(MOSS_MIX))
  const dry = asVec3(mix(ground, tarmac, pavedWeight(paved, p.xz)))
  if (water === null) return dry.mul(cloudShade(look, p.xz))
  // The waterline: the bed under the surface, darkening with depth, weed on
  // the shelf, and the wet strip above it.
  const level = waterLevel(water, p.xz)
  const under = p.y.sub(level)
  const depth = asFloat(under.negate())
  const silted = asVec3(mix(color(G.bed), color(G.bedDeep), smoothstep(float(0), float(G.bedDeepM), depth)))
  const weedN = asFloat(mx_noise_float(p.xz.mul(1 / WEED_M).add(vec2(17.9, 4.3)))).mul(0.5).add(0.5)
  const weedWhere = asFloat(smoothstep(float(0), float(WEED_FROM), depth).mul(float(1).sub(smoothstep(float(WEED_TO * 0.6), float(WEED_TO), depth))))
  const weed = asFloat(smoothstep(float(1 - G.weedCover), float(1 - G.weedCover + 0.22), weedN).mul(weedWhere))
  const bed = asVec3(mix(silted, color(G.weed), weed))
  const wetBand = asFloat(float(1).sub(smoothstep(float(0), float(WET_BAND), under)))
  const shoreN = asFloat(mx_fractal_noise_float(p.xz.mul(1 / SHORE_NOISE_M), 2, 2, 0.5))
  const silt = asFloat(smoothstep(0.15, 0.6, shoreN).mul(float(1).sub(smoothstep(float(0.05), float(SILT_BAND), under.abs()))))
  const wet = asVec3(mix(mix(dry, dry.mul(G.wetDarken), wetBand), color(G.silt), silt.mul(0.55)))
  const line = asFloat(smoothstep(float(-SHORE_SOFT), float(SHORE_SOFT), under.add(shoreN.mul(SHORE_WOBBLE))))
  return asVec3(mix(bed, wet, line)).mul(cloudShade(look, p.xz))
}

export interface PavedUniforms {
  centre: UniformNode<'vec2', THREE.Vector2>
  half: UniformNode<'vec2', THREE.Vector2>
  on: UniformNode<'float', number>
}

/**
 * THE POOLS AS UNIFORMS (ADR 0105): per pool `(x, z, rx, rz)` — a disc's
 * radius twice, a box's half-extents — its surface height, and whether it is
 * round. Driven from the recipe on every bind, read by the ground (the wet
 * band), the grass (nothing under water, reeds on the shore) and the
 * surface itself.
 */
export interface WaterUniforms {
  pools: ReturnType<typeof uniformArray>
  levels: ReturnType<typeof uniformArray>
  round: ReturnType<typeof uniformArray>
  /** How thickly each pool grows lily pads (`TerrainStamp.lilies`, ADR 0121). */
  lilies: ReturnType<typeof uniformArray>
  count: UniformNode<'int', number>
}

const makeWaterUniforms = (): WaterUniforms => ({
  pools: uniformArray(Array.from({ length: MAX_POOLS }, () => new THREE.Vector4())),
  levels: uniformArray(Array.from({ length: MAX_POOLS }, () => 0), 'float'),
  round: uniformArray(Array.from({ length: MAX_POOLS }, () => 0), 'float'),
  lilies: uniformArray(Array.from({ length: MAX_POOLS }, () => 0), 'float'),
  count: uniform(0, 'int'),
})

/** The recipe's pools onto the uniforms — the first `MAX_POOLS` of them. */
const driveWater = (u: WaterUniforms, recipe: TerrainRecipe): void => {
  const pools = poolsOf(recipe)
  const n = Math.min(MAX_POOLS, pools.length)
  for (let i = 0; i < n; i++) {
    const s = pools[i]!
    ;(u.pools.array as THREE.Vector4[])[i]!.set(s.x, s.z, s.shape === 'disc' ? (s.r ?? 0) : (s.hx ?? 0), s.shape === 'disc' ? (s.r ?? 0) : (s.hz ?? 0))
    ;(u.levels.array as number[])[i] = s.h
    ;(u.round.array as number[])[i] = s.shape === 'disc' ? 1 : 0
    ;(u.lilies.array as number[])[i] = s.lilies ?? 0
  }
  u.count.value = n
}

/**
 * The water's surface height over a world (x, z) in a shader, or a value far
 * below any ground where there is none — the same rule `waterLevelAt` keeps
 * on the CPU, over the uniforms. `NONE` is a finite stand-in for −∞: a
 * shader comparing against it gets "dry" everywhere without an infinity
 * reaching a `mix`.
 */
export const WATER_NONE = -1e6
/**
 * UNROLLED over `MAX_POOLS`, not a dynamic `Loop`, and that is a bug fix rather
 * than a micro-optimisation: a `Loop` whose count is a uniform, with an `If`
 * inside it, evaluated fine in a COMPUTE and in a FRAGMENT shader but came back
 * as "no water" in a VERTEX one — which is where the lily pads ask how deep the
 * water is (ADR 0121). Every pad sat 5 cm off the BED, under a surface the same
 * function placed correctly for the ground beside it, and the placement gate —
 * computed in the compute stage — agreed there was water there. Eight
 * iterations with a mask is a handful of ALU either way; one that means the
 * same thing in every stage is worth more.
 */
export const waterLevel = (water: WaterUniforms, xz: Node<'vec2'>): Node<'float'> => {
  let level: Node<'float'> = float(WATER_NONE)
  for (let k = 0; k < MAX_POOLS; k++) {
    const p = asVec4(water.pools.element(k))
    const d = xz.sub(p.xy)
    const isRound = asFloat(water.round.element(k))
    const inDisc = d.length().lessThanEqual(p.z)
    const inBox = d.x.abs().lessThanEqual(p.z).and(d.y.abs().lessThanEqual(p.w))
    const inside = isRound.greaterThan(0.5).select(inDisc, inBox).and(int(k).lessThan(water.count))
    // Keep the accumulated expression in ONE branch of the graph. Selecting
    // between max(level, h) and level expands its entire history twice in WGSL
    // (256 first-pool checks at eight pools). Mask this pool, then reduce.
    level = asFloat(level.max(inside.select(asFloat(water.levels.element(k)), float(WATER_NONE))))
  }
  return level
}

/** 1 under a pool's surface, fading to 0 `WET_BAND` metres above it — the
 *  ground's wet strip, shared with the grass so blades stop where the mud
 *  starts. `y` is the ground's own height at `xz`. */
export const wetAt = (water: WaterUniforms, xz: Node<'vec2'>, y: Node<'float'>) =>
  asFloat(float(1).sub(smoothstep(float(0), float(WET_BAND), y.sub(waterLevel(water, xz)))))

/** 1 where the ground is under the water, else 0 (a soft step over a few cm,
 *  so a blade at the waterline dies gently rather than popping). */
export const underwaterAt = (water: WaterUniforms, xz: Node<'vec2'>, y: Node<'float'>) =>
  asFloat(float(1).sub(smoothstep(float(-0.05), float(0.05), y.sub(waterLevel(water, xz)))))

/** How thickly the pool holding `xz` grows lily pads, 0 where none does — the
 *  same footprint walk `waterLevel` makes (ADR 0121). */
export const liliesAt = (water: WaterUniforms, xz: Node<'vec2'>): Node<'float'> => {
  let out: Node<'float'> = float(0)
  for (let k = 0; k < MAX_POOLS; k++) {
    const p = asVec4(water.pools.element(k))
    const d = xz.sub(p.xy)
    const round = asFloat(water.round.element(k))
    const inDisc = d.length().lessThanEqual(p.z)
    const inBox = d.x.abs().lessThanEqual(p.z).and(d.y.abs().lessThanEqual(p.w))
    const inside = round.greaterThan(0.5).select(inDisc, inBox).and(int(k).lessThan(water.count))
    out = asFloat(out.max(inside.select(asFloat(water.lilies.element(k)), float(0))))
  }
  return out
}

const makePavedUniforms = (): PavedUniforms => ({
  centre: uniform(new THREE.Vector2()),
  half: uniform(new THREE.Vector2()),
  on: uniform(0),
})

/** The first paved flatten in a recipe's stamps, if any, onto the uniforms. */
const drivePaved = (u: PavedUniforms, stamps: readonly TerrainStamp[]): void => {
  const s = stamps.find((st) => st.kind === 'flatten' && st.paved)
  if (!s) {
    u.on.value = 0
    return
  }
  u.on.value = 1
  u.centre.value.set(s.x, s.z)
  if (s.shape === 'box') u.half.value.set(s.hx ?? 0, s.hz ?? 0)
  else u.half.value.set(s.r ?? 0, s.r ?? 0)
}

type Heightfield = Extract<PrimGeom, { kind: 'heightfield' }>

/** Per-vertex normals from the height grid by central differences — the
 *  smooth normal the cel ramp bands over, where face normals would facet
 *  every 2 m cell into its own light band. */
function gridNormals(g: Heightfield): Float32Array {
  const { nx, nz, heights, sx, sz } = g
  const dx = sx / (nx - 1)
  const dz = sz / (nz - 1)
  const out = new Float32Array(nx * nz * 3)
  const at = (j: number, i: number): number =>
    heights[Math.min(nx - 1, Math.max(0, j)) * nz + Math.min(nz - 1, Math.max(0, i))]!
  for (let j = 0; j < nx; j++) {
    for (let i = 0; i < nz; i++) {
      const hx = (at(j + 1, i) - at(j - 1, i)) / (2 * dx)
      const hz = (at(j, i + 1) - at(j, i - 1)) / (2 * dz)
      const len = Math.sqrt(hx * hx + 1 + hz * hz)
      const k = (j * nz + i) * 3
      out[k] = -hx / len
      out[k + 1] = 1 / len
      out[k + 2] = -hz / len
    }
  }
  return out
}

/**
 * The heights as a texture the grass plants itself on: one R32F texel per
 * sample, in the grid's own column-major order (width = nz, height = nx, so
 * texel (i, j) is `heights[j * nz + i]`). NEAREST-filtered and read with
 * `textureLoad` — a filterable 32-bit float is an optional WebGPU feature,
 * and the grass does its own bilinear from four exact texels.
 */
export interface HeightMap {
  texture: THREE.DataTexture
  /** World x/z of the grid's minimum corner, and its extent. */
  origin: UniformNode<'vec2', THREE.Vector2>
  size: UniformNode<'vec2', THREE.Vector2>
  /** nx, nz as floats for the shader's index arithmetic. */
  samples: UniformNode<'vec2', THREE.Vector2>
  /** The terrain's own y offset (the part's world y). */
  baseY: UniformNode<'float', number>
}

/**
 * The shadow map at or below which the ground stops casting. The terrain is
 * 131,072 triangles in one mesh, so `castShadow` is a second full submission
 * every frame; what it buys is a hill's long soft shadow, which a 1024 map at
 * ~8.8 cm per texel cannot describe the edge of. The ground still RECEIVES,
 * which is nearly all of the read. A threshold, because `Quality.shadowMap`
 * already says how finely a tier draws a shadow — one owner.
 */
export const TERRAIN_SHADOW_MAP_MIN = 1024

export interface TerrainView {
  /** Once per frame, before the draw: bind or rebind to the world's ground. */
  update(world: SimWorld): void
  /** Whether the ground casts, from the tier's shadow map. Tier-time only —
   *  flipping `castShadow` recompiles every pipeline (ADR 0011). Safe to
   *  never call: the ground casts until told otherwise. */
  setTier(q: Quality): void
  readonly paved: PavedUniforms
  readonly look: LookUniforms
  readonly land: LandTexture
  /** The pools (ADR 0105), for every field that plants on the ground. */
  readonly water: WaterUniforms
  /** The recipe the ground is bound to, or null before the first bind — the
   *  water view builds its surfaces from it and the environment asks it
   *  whether the camera is under one. */
  readonly recipe: TerrainRecipe | null
  /** The height texture and its frame; the TEXTURE object is replaced on a
   *  rebind (dimensions are fixed at upload), and `onRebind` says so. */
  readonly heightMap: HeightMap
  /** Called when the height texture object is replaced. A LIST, not a slot:
   *  two fields sample the ground now (the plants and the insects) and a
   *  single setter meant the second one to register silently unhooked the
   *  first, which shows up as one of them floating a storey in the air. */
  onRebind(fn: () => void): void
}

/** An R32F height texture, nearest-filtered (see `HeightMap`). A 1×1 one
 *  stands in before any ground exists so the grass material compiles. */
const heightTexture = (data: Float32Array, w: number, h: number): THREE.DataTexture => {
  const t = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.FloatType)
  t.minFilter = THREE.NearestFilter
  t.magFilter = THREE.NearestFilter
  t.needsUpdate = true
  return t
}

/** The land map's texture: bytes, so the sampler may filter. */
const landTexture = (data: Uint8Array, n: number): THREE.DataTexture => {
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.minFilter = THREE.LinearFilter
  t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/**
 * THE GROUND, SAMPLED IN A SHADER — four exact texels, bilinear, returning the
 * height and the normal together because the slopes come out of the same
 * reads.
 *
 * Shared, because two fields plant things on it: the plants and the insects.
 * It also has to be shared — the height texture OBJECT is replaced on a
 * rebind (a studio commit is a despawn and a respawn), and every sampler has
 * to be told. `terrain.onRebind` is a list for exactly this reason.
 *
 * Reads go through the node (`.load`), never `textureLoad(node.value, …)`:
 * that bakes the texture it is handed — the 1×1 placeholder — into the shader,
 * and a rebind's `.value` swap never reaches it. Every blade read height 0 and
 * the whole field hung a storey over the low ground.
 */
export function makeHeightSampler(terrain: TerrainView) {
  const hm = terrain.heightMap
  const tex = texture(hm.texture)
  terrain.onRebind(() => {
    tex.value = terrain.heightMap.texture
  })
  return (xz: Node<'vec2'>) => {
    // The grid is column-major: width nz (along z) by height nx (along x).
    const fx = xz.x.sub(hm.origin.x).div(hm.size.x).mul(hm.samples.x.sub(1))
    const fz = xz.y.sub(hm.origin.y).div(hm.size.y).mul(hm.samples.y.sub(1))
    const jx = fx.floor().clamp(0, hm.samples.x.sub(2))
    const iz = fz.floor().clamp(0, hm.samples.y.sub(2))
    const tx = fx.sub(jx).clamp(0, 1)
    const tz = fz.sub(iz).clamp(0, 1)
    const j0 = int(jx)
    const i0 = int(iz)
    const h00 = tex.load(ivec2(i0, j0)).r
    const h01 = tex.load(ivec2(i0.add(1), j0)).r
    const h10 = tex.load(ivec2(i0, j0.add(1))).r
    const h11 = tex.load(ivec2(i0.add(1), j0.add(1))).r
    const hx0 = asFloat(mix(h00, h10, tx))
    const hx1 = asFloat(mix(h01, h11, tx))
    const h = asFloat(mix(hx0, hx1, tz))
    const cellX = hm.size.x.div(hm.samples.x.sub(1))
    const cellZ = hm.size.y.div(hm.samples.y.sub(1))
    const dhdx = asFloat(mix(h10.sub(h00), h11.sub(h01), tz)).div(cellX)
    const dhdz = hx1.sub(hx0).div(cellZ)
    return { h: asFloat(h.add(hm.baseY)), normal: asVec3(vec3(dhdx.negate(), 1, dhdz.negate()).normalize()) }
  }
}

export function makeTerrainView(view: View): TerrainView {
  const rebinds: Array<() => void> = []
  const paved = makePavedUniforms()
  const look = makeLookUniforms()
  const land: LandTexture = {
    node: texture(landTexture(new Uint8Array(4), 1)),
    origin: uniform(new THREE.Vector2()),
    size: uniform(new THREE.Vector2(1, 1)),
  }
  const water = makeWaterUniforms()
  const material = makeCelMaterial({ colorNode: groundAlbedo(paved, look, land, positionWorld, normalWorld, water), rimStrength: 0.04 })
  let mesh: THREE.Mesh | null = null
  /** Until a tier says otherwise — see `TERRAIN_SHADOW_MAP_MIN`. */
  let casts = true
  let bound: { rec: BodyRec; geom: Heightfield } | null = null
  let recipe: TerrainRecipe | null = null
  const heightMap: HeightMap = {
    texture: heightTexture(new Float32Array(1), 1, 1),
    origin: uniform(new THREE.Vector2()),
    size: uniform(new THREE.Vector2(1, 1)),
    samples: uniform(new THREE.Vector2(1, 1)),
    baseY: uniform(0),
  }

  const unbind = (): void => {
    if (mesh) {
      view.scene.remove(mesh)
      mesh.geometry.dispose()
      mesh = null
    }
    bound = null
  }

  const bind = (world: SimWorld, rec: BodyRec, geom: Heightfield): void => {
    const { vertices, indices } = heightfieldMesh(geom)
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(gridNormals(geom), 3))
    // The cel material dissolves through a per-instance `aFade` (cel.ts) and
    // reads it unconditionally; a geometry without the attribute feeds the
    // alpha test zeros and every fragment is discarded — a terrain that is
    // drawn, counted, and invisible. One float per vertex, all solid.
    geometry.setAttribute('aFade', new THREE.BufferAttribute(new Float32Array(vertices.length / 3).fill(1), 1))
    geometry.setIndex(new THREE.BufferAttribute(indices, 1))
    geometry.computeBoundingSphere()
    mesh = new THREE.Mesh(geometry, material)
    mesh.position.set(rec.currPos[0], rec.currPos[1], rec.currPos[2])
    // The tier's answer, carried across a rebind — a studio commit is a
    // despawn and a respawn, and the ground must not quietly start casting
    // again on a tier that said not to.
    mesh.castShadow = casts
    mesh.receiveShadow = true
    // In the water's planar reflection (`water.view.ts`).
    mesh.layers.enable(REFLECT_LAYER)
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    view.scene.add(mesh)
    bound = { rec, geom }
    const ent = world.entities.get(rec.entityId)
    recipe = recipeOf(ent?.params ?? {})
    drivePaved(paved, recipe.stamps)
    driveWater(water, recipe)
    const lm = landMap(recipe)
    land.node.value.dispose()
    land.node.value = landTexture(lm.data, lm.n)
    land.origin.value.set(rec.currPos[0] - geom.sx / 2, rec.currPos[2] - geom.sz / 2)
    land.size.value.set(geom.sx, geom.sz)
    // The height texture: a fresh DataTexture rather than a resize — a
    // texture's dimensions are fixed at upload, and the grass reads the
    // texture through a node that follows `.value` swaps.
    heightMap.texture.dispose()
    heightMap.texture = heightTexture(geom.heights, geom.nz, geom.nx)
    heightMap.origin.value.set(rec.currPos[0] - geom.sx / 2, rec.currPos[2] - geom.sz / 2)
    heightMap.size.value.set(geom.sx, geom.sz)
    heightMap.samples.value.set(geom.nx, geom.nz)
    heightMap.baseY.value = rec.currPos[1]
    for (const f of rebinds) f()
  }

  return {
    get paved() {
      return paved
    },
    get look() {
      return look
    },
    get land() {
      return land
    },
    get water() {
      return water
    },
    get recipe() {
      return recipe
    },
    get heightMap() {
      return heightMap
    },
    onRebind(f: () => void): void {
      rebinds.push(f)
    },
    setTier(q: Quality): void {
      casts = q.shadowMap > TERRAIN_SHADOW_MAP_MIN
      if (mesh) mesh.castShadow = casts
    },
    update(world: SimWorld): void {
      if (bound && world.bodies.get(bound.rec.id) === bound.rec) return
      unbind()
      for (const rec of world.bodies.values()) {
        if (rec.geom.kind === 'heightfield' && rec.fixed) {
          bind(world, rec, rec.geom)
          return
        }
      }
    },
  }
}
