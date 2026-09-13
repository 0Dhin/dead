import * as THREE from 'three'
import type { EffectState } from './effect-state.view'
import { Storage3DTexture, TimestampQuery } from 'three/webgpu'
import type { ComputeNode, Node, UniformNode } from 'three/webgpu'
import {
  Fn,
  If,
  Loop,
  exp,
  exp2,
  float,
  instanceIndex,
  int,
  ivec3,
  mix,
  mx_fractal_noise_float,
  interleavedGradientNoise,
  screenCoordinate,
  screenUV,
  smoothstep,
  storageTexture3D,
  texture,
  texture3D,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { computeView, type View } from '@schizo/client'
import { cloudShade, MAX_POOLS, type LookUniforms, type WaterUniforms } from './terrain.view'
import {
  MIST_AERIAL,
  MIST_ANISOTROPY,
  MIST_BANKS,
  MIST_DENSITY,
  MIST_FLOOR,
  MIST_HEIGHT,
  mistBankNode,
  mistDeepNode,
  mistSigma,
  mistSigmaNode,
  mistTauNode,
} from './mist.view'

/**
 * FROXEL VOLUMETRIC FOG — one volume for the air (docs/froxel-fog.md).
 *
 * The camera frustum is divided into a 3D grid of froxels; compute fills it
 * with participating media and light every frame, and everything that wants
 * to know what the air is doing samples the result. On tiers whose preset
 * carries `froxel > 0` it replaces the box raymarch (`volumetric.view.ts`)
 * and the key-light screen march (`godrays.view.ts`), and owns in-range
 * absorption for the mist (`post.view.ts`).
 *
 * Three passes, all compute, dispatched from `update()` each frame — the
 * GRAPH never changes shape (ADR 0016); only uniforms and texel contents do:
 *
 *   inject    per froxel: extinction (the mist's own curve, `mist.view.ts`,
 *             plus the pools' wisps), the beam field, and in-scattered light
 *             (shadowed key under the same cloud shade the ground wears, a
 *             real Henyey-Greenstein phase, a small spot registry, and the
 *             mist's own colour as ambient) → rgb = radiance/m, a = σt/m
 *   integrate per screen column: front-to-back march over the slices →
 *             rgb = accumulated in-scatter reaching the eye, a = transmittance
 *   apply     (fragment, in the post chain's add slot) one trilinear tap at
 *             the fragment's own depth — which is the structural fix for the
 *             old quarter-res gaussian bleeding shafts across silhouettes
 *
 * Why the moon scatters here and not in the box: `VolumeNodeMaterial` skips
 * lights with no `distance` (directionals), and `GodraysNode` is colourless
 * accumulation rescued by a power curve. Here the key samples its own shadow
 * map per froxel — shafts are cast by real geometry, in the light's real
 * colour, weighted by a real phase function.
 *
 * ONE FOG (ADR 0084 phase 2, ADR 0123): the volume's EXTINCTION is the
 * derivative of the mist's transmittance along the ray — `froxelSigma` —
 * so the integrated `T` lands on `mistFactor` exactly on level rays, which
 * `froxel.test.ts` pins and which is the licence for the post's mist to
 * attenuate in-range surfaces by this volume's `T`. The ambient term is
 * injected at albedo 1 against that extinction, coloured per cell the way
 * the mist colours a fragment (ground mist shaded by height, haze the
 * horizon), so the integral is exactly the light the analytic mix would
 * have painted. Scattering keeps its OWN taller field (`FROX_TOP`, the
 * density dial): air that lights up more than it absorbs is an
 * art-direction statement, made explicit.
 */

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

/** The grid at `froxel: 1`. X/Y follow screen aspect loosely (16:9); depth
 *  slices are where quality lives — banding shows up in z first. ~1.15 M
 *  cells, the arithmetic footprint of a ~1070×1070 image with cheap
 *  per-texel work. */
const GRID_W = 160
const GRID_H = 90
const GRID_D = 80

/**
 * The volume's depth range, metres. 64 m covered ground visibility and no
 * more, and every vista — the rim from the plaza, the bowl from the rim —
 * fell to the fragment-sampled analytic tail. 160 m puts the field's whole
 * relief and the pools inside the volume, so banks hang IN the valley when
 * it is looked down into (ADR 0123). Slices are distributed exponentially
 * (`froxelDist`); with 80 of them the per-slice ratio is finer than the old
 * 64 over 64 m, so the near air lost nothing.
 */
const FROX_NEAR = 0.5
const FROX_FAR = 160
const LOG2_RANGE = Math.log2(FROX_FAR / FROX_NEAR)

/** Height falloff of the BEAM field — thickest at the ground, gone by here.
 *  The same claim the box made (`VOL_TOP`), kept so the two systems agree
 *  at the MEDIUM↔HIGH border about where lit air is. */
const FROX_TOP = 24

/** Near-field clearance, carried over verbatim from `volumetric.view.ts`: a
 *  beam must not hang a veil between you and the thing it is lighting. A
 *  readability rule, not a preference. */
const NEAR_CLEAR = 1.5
const NEAR_FULL = 9

/** Extinction per metre at density dial 1, before height/banks/near shaping.
 *  Sets how fast a shaft dims behind fog and how bright the in-scatter
 *  integral runs. Tuned live against the shipped night. */
const BASE_SIGMA = 0.07

/** Light gains, folding 1/(4π) and "authored 0…2ish intensities into linear
 *  light" into one number each — same job as `GODRAY_GAIN`. Tuned live —
 *  and RE-tuned when the shadow compare was fixed: 3.0 was dialled against
 *  the inverted gate (key scatter lighting only shadowed air, mostly out of
 *  sight); with lit air actually lit, 3.0 washed dusk to a capped sheet. */
const KEY_GAIN = 0.35
const SPOT_GAIN = 1.4
/**
 * The key dial (`keyI · godRays`), COMPRESSED into this volume's own response.
 *
 * The moods' `godRays` numbers were raised for `GODRAY_SHAPE`'s power curve
 * (mood.view.ts: "THE NUMBERS WENT UP when GODRAY_SHAPE arrived") — a curve
 * that throws away the ambient middle, so a big dial bought back the peaks.
 * This volume answers LINEARLY, over the whole sunward frame; fed the same
 * numbers it painted dusk, golden hour and the blood moon into one capped
 * sheet with the buildings dissolved inside it (seen live, 2026-09-01).
 *
 * So the dial is mapped, not obeyed: identity up to the shipped night's
 * product (`keyI 0.5 · godRays 0.5` — the volume's reference look, which
 * must not move), square-root above it. Dusk's 2.0 lands at ~0.7 — still
 * ~3× the night, no longer 8×. The screen march keeps its shape curve and
 * reads the dial raw — one authored number, each machine mapping it into
 * the response it actually has.
 */
const KEY_DIAL_ANCHOR = 0.25
const KEY_DIAL_GAMMA = 0.5
/**
 * How much harder a cloud cuts a SHAFT than it cuts the ground's albedo.
 * `cloudShade` dips the meadow by a quarter under cover, which is a shadow
 * on a surface that is still sky-lit; a beam through the same air is the
 * direct light alone, so the same cloud takes twice as much of it. Shafts
 * break as clouds cross, on the same wind the meadow's shade rides.
 */
const CLOUD_SHAFT = 2
/**
 * The ceiling on what the whole volume may ADD to a pixel, in linear light —
 * `GODRAY_MAX`'s job carried forward (docs/froxel-fog.md §4): dusk drives the
 * key hard through thick air, and without a cap the sunward half of the frame
 * washes to a sheet. Applied as one luminance-preserving scale on the
 * integrated tap, so a capped shaft keeps its colour instead of clipping
 * toward white. Above the brightest horizon's luminance ON PURPOSE —
 * phase 2 routes the fog's own fogColor·(1−T) glow through this tap, and
 * a cap that bit into THAT would darken legitimate noon fog, not tame a
 * shaft.
 */
const FROX_MAX = 1.2
/** Ambient scattering albedo. 1, and it must be: at 1 the ambient term
 *  integrates to `colour·(1−T)` EXACTLY — the light the analytic mix paints
 *  beyond the volume — so the two halves of the fog meet at the far wall
 *  with no step. The mood does not drive this; it drives the colour. */
const REST_AMBIENT = 1

/**
 * THE POOLS' MIST (ADR 0123): cold air over water, wisps in a band above
 * each pool's surface, ragged by their own finer noise. Extinction per
 * metre at the band's heart, at `poolMist` 1 — ~half the light gone across
 * a wisp four metres thick. Absorbs AND scatters: the far bank is veiled
 * and the moon lights the wisps. In-range only; a pool past the volume's
 * far wall is already inside the mist.
 */
const POOL_MIST_SIGMA = 0.16
/** The band: full from just under the surface, gone this far above it. */
const POOL_MIST_TOP = 1.8
/** Wisp features, metres. */
const POOL_WISP_M = 6
/** The soft edge of a pool's footprint, as fractions of its radius. */
const POOL_EDGE_IN = 0.7
const POOL_EDGE_OUT = 1.15

/** Shadow compare bias, in depth units — one map texel of slack against acne
 *  in the air, which reads as striped shafts. */
const SHADOW_BIAS = 0.0025

/** The spot registry's capacity. A uniform-array loop, so light population
 *  changes never recompile anything (ADR 0011) — the sweep just rewrites
 *  entries and the count. Headlights + torches + a lamp or two fit in 8;
 *  beyond that the dimmest are dropped, which in this fog nobody can see. */
const MAX_SPOTS = 8

/** Seconds between registry membership sweeps. Transforms are copied every
 *  frame (headlights MOVE); only membership is on this timer — same
 *  reasoning as the volumetric layer sweep it replaces. */
const SPOT_SWEEP_SEC = 0.5

// ---------------------------------------------------------------------------
// The slice mapping — pure, exported, pinned by froxel.test.ts
// ---------------------------------------------------------------------------

/** Slice coordinate (0…1 through the volume) → view distance in metres.
 *  Exponential: each slice is a constant RATIO deeper, so near air gets fine
 *  slices and the far wall coarse ones, matching how fog detail is seen. */
export function froxelDist(s: number): number {
  return FROX_NEAR * Math.pow(2, s * LOG2_RANGE)
}

/** The inverse — metres → slice coordinate, clamped to the volume. */
export function froxelSlice(d: number): number {
  const s = Math.log2(Math.max(d, 1e-6) / FROX_NEAR) / LOG2_RANGE
  return s < 0 ? 0 : s > 1 ? 1 : s
}

/**
 * The extinction at view distance `t` on a LEVEL ray at height `y`, metres⁻¹
 * — the derivative of the mist's own transmittance, so the froxel integral
 * and `mistFactor` are one curve. `T(d) = exp(−(σ(y)·d)² − (a·d)²)` gives
 * `σt(t) = 2t(σ(y)² + a²)`: extinction that GROWS with distance travelled is
 * unusual, and is exactly what the mist's squared-exponent look demands.
 * The shader's general form replaces `σ(y)·t` with the ray's integral
 * (`mistTauNode`), which is this on a level ray.
 */
export function froxelSigma(t: number, y: number, density: number, height: number, aerial: number, floor = MIST_FLOOR): number {
  const s = mistSigma(y, density, height, floor)
  return 2 * t * (s * s + aerial * aerial)
}

/** The reference integrator the pin runs — the compute pass's slice walk in
 *  plain JS: transmittance to depth `d` along a level ray. One honest step
 *  removed from the shader (arithmetic vs exponential slice midpoints,
 *  ~0.07%/slice), which the pin's tolerance covers with room. */
export function froxelTransmittance(d: number, y: number, density: number, height: number, aerial: number): number {
  let T = 1
  for (let k = 0; k < GRID_D; k++) {
    const d0 = froxelDist(k / GRID_D)
    const d1 = froxelDist((k + 1) / GRID_D)
    if (d0 >= d) break
    const dz = Math.min(d1, d) - d0
    T *= Math.exp(-froxelSigma((d0 + d1) / 2, y, density, height, aerial) * dz)
  }
  return T
}

export const FROXEL_GRID = {
  w: GRID_W,
  h: GRID_H,
  d: GRID_D,
  near: FROX_NEAR,
  far: FROX_FAR,
} as const

/**
 * THE RESTING AIR — every dial's boot value, and the numbers the mood writes
 * over them on frame one.
 *
 * They are stated here and cross-pinned against `mood.view.ts`'s `BASE` by
 * `mood.test.ts`, which is the same contract `VOL_REST` and `POST_REST` sign:
 * all but `ambient` are the shipped night's own numbers, so a literal here is
 * a SECOND definition of a value that already has a home, and the two would
 * drift the first time either was retuned. The pin makes that a failing test
 * instead of a fog that boots as a different night.
 */
export const FROX_REST = {
  anisotropy: MIST_ANISOTROPY,
  ambient: REST_AMBIENT,
  density: 0.9,
  intensity: 1,
  banks: MIST_BANKS,
  mistDensity: MIST_DENSITY,
  mistHeight: MIST_HEIGHT,
  mistAerial: MIST_AERIAL,
  horizon: 0x28456e,
  /** Pool wisps at rest — the shipped night, a cold one. `environment`
   *  drives it from the hour: the mist rises off water at night and burns
   *  off by day. */
  poolMist: 1,
} as const

// ---------------------------------------------------------------------------

type FloatU = UniformNode<'float', number>
type Vec3Tsl = Node<'vec3'>
type Vec4Tsl = Node<'vec4'>
type FloatTsl = ReturnType<typeof float>
/** The same `@types/three` arithmetic gaps every TSL file here papers over. */
const asFloat = (n: unknown): FloatTsl => n as FloatTsl
const asVec3 = (n: unknown): Vec3Tsl => n as Vec3Tsl
const asVec4 = (n: unknown): Vec4Tsl => n as Vec4Tsl

export interface Froxels {
  /** Live dials — built once, outliving every tier rebuild (ADR 0016). The
   *  mood drives them through `applyLook` exactly as it drove the box:
   *  `density` ← `shaftDensity`, `intensity` ← `shafts`, `banks` ←
   *  `mistBanks`, `anisotropy` ← `fogAnisotropy`. */
  density: FloatU
  intensity: FloatU
  banks: FloatU
  anisotropy: FloatU
  /** The ambient albedo — see `REST_AMBIENT`. Rests at 1 and stays there. */
  ambient: FloatU
  /** The MIST's own numbers, driven by the mood exactly as the post
   *  uniforms are — extinction is derived from them (`froxelSigma`), which is
   *  what keeps the froxel `T` and the analytic curve one fog. */
  mistDensity: FloatU
  mistHeight: FloatU
  mistAerial: FloatU
  mistFloor: FloatU
  /** The pools' wisps, 0 none … 1 the shipped night's. */
  poolMist: FloatU
  windPhase: FloatU
  /** The key light's colour × intensity × the mood's `godRays` dial — the
   *  same premultiply-and-hold shape as `GodRays.setLook`, for the same
   *  reason: the value must survive a tier rebuild. */
  setKey(lightHex: number, amount: number): void
  /** Unit direction TOWARD the luminary, per frame — a fact about this
   *  frame's sky, written after `applyLook` resolves it. */
  setSun(dir: THREE.Vector3): void
  /** The three colours the mist fogs toward (`mist.view.ts`): the air, the
   *  air in a hollow, and the sky's horizon for the haze — written per frame
   *  from the same values the post's mist reads, so the two halves of one
   *  fog agree about what colour it is. */
  setColors(fog: THREE.Color, deep: THREE.Color, horizon: THREE.Color): void
  /**
   * (Re)build the volumes and compute passes for a tier scale and return the
   * post-chain add node — or null at scale 0, which is the tier saying no.
   * Menu-click path only, never gameplay (ADR 0016): this allocates textures
   * and compiles compute pipelines.
   */
  buildNode(view: View, viewZ: Node<'float'>, scale: number, shadowed: boolean): Vec4Tsl | null
  stash(): EffectState
  /**
   * One trilinear read of the integrated volume — rgb = in-scatter reaching
   * the eye by `distAxial`, a = transmittance to it. Built for the SCENE
   * pass's fog node (phase 2): valid only after `buildNode` returned non-null
   * this tier, which `applyPost`'s ordering guarantees.
   */
  tap(uv: Node<'vec2'>, distAxial: Node<'float'>): Vec4Tsl | null
  /** Per frame: transforms, the spot registry, the shadow map handle — then
   *  the two compute dispatches. No-op until `buildNode` has built. */
  update(view: View, dt: number): void
  dispose(): void
}

/**
 * `look` and `water` are the ground's own handles (`terrain.view.ts`): the
 * cloud shade the key scatters under, and the pools the wisps rise off.
 * Optional so a headless rig builds the volume with no ground at all.
 */
export function makeFroxels(
  view: View,
  sun: THREE.DirectionalLight,
  look: LookUniforms | null = null,
  water: WaterUniforms | null = null,
): Froxels {
  // --- dials (once, forever)
  const density = uniform(FROX_REST.density)
  const intensity = uniform(FROX_REST.intensity)
  const banks = uniform(FROX_REST.banks)
  const anisotropy = uniform(FROX_REST.anisotropy)
  const ambient = uniform(FROX_REST.ambient)
  const mistDensity = uniform(FROX_REST.mistDensity)
  const mistHeight = uniform(FROX_REST.mistHeight)
  const mistAerial = uniform(FROX_REST.mistAerial)
  const mistFloor = uniform(MIST_FLOOR)
  const poolMist = uniform(FROX_REST.poolMist)
  const windPhase = uniform(0)

  // --- per-frame facts (once, forever)
  const camPos = uniform(new THREE.Vector3())
  const sunDir = uniform(new THREE.Vector3(0, 1, 0))
  const keyColor = uniform(new THREE.Color(0, 0, 0))
  const fogColor = uniform(new THREE.Color(FROX_REST.horizon))
  const deepColor = uniform(new THREE.Color(FROX_REST.horizon))
  const horizonColor = uniform(new THREE.Color(FROX_REST.horizon))
  const churn = uniform(0)
  const shadowMat = uniform(new THREE.Matrix4())
  const shadowOn = uniform(0)
  /** The camera's matrices as LIVE references — the camera object mutates
   *  these Matrix4s in place, so the uniforms follow with no per-frame copy
   *  (the `GodraysNode` pattern). */
  const camWorld = uniform(view.camera.matrixWorld)
  const projInv = uniform(view.camera.projectionMatrixInverse)

  /** A 1×1 stand-in so the shadow texture NODE can exist before the first
   *  shadow pass has created the real map — `sun.shadow.map` is null until
   *  then, and a texture node cannot hold null. Value-swapped in `update`. */
  const shadowStandIn = new THREE.DepthTexture(1, 1)
  const shadowTex = texture(shadowStandIn)

  // --- the spot registry (once, forever — ADR 0011: capacity is fixed, the
  //     COUNT is a uniform, so lights arriving never recompile anything)
  const spotPos = uniformArray(Array.from({ length: MAX_SPOTS }, () => new THREE.Vector3()))
  const spotDir = uniformArray(Array.from({ length: MAX_SPOTS }, () => new THREE.Vector3(0, -1, 0)))
  const spotColor = uniformArray(Array.from({ length: MAX_SPOTS }, () => new THREE.Color(0, 0, 0)))
  /** x: cos(outer), y: 1/(cos(inner)−cos(outer)) for the cone ramp, z: range. */
  const spotCone = uniformArray(Array.from({ length: MAX_SPOTS }, () => new THREE.Vector3(0, 1, 1)))
  const spotCount = uniform(0, 'int')

  // --- tier-built state
  let injectTex: Storage3DTexture | null = null
  let integTex: Storage3DTexture | null = null
  let injectCompute: ComputeNode | null = null
  let integCompute: ComputeNode | null = null
  /** What the TIER asked for. `shadowOn` is that AND a map actually existing,
   *  resolved per frame — see `update`. */
  let tierShadowed = false
  let dims = { w: 0, h: 0, d: 0 }

  const spots: THREE.SpotLight[] = []
  let sweepTimer = 0
  const scratchDir = new THREE.Vector3()
  const scratchPos = new THREE.Vector3()

  const disposeVolumes = (): void => {
    injectTex?.dispose()
    integTex?.dispose()
    injectTex = null
    integTex = null
    injectCompute = null
    integCompute = null
  }

  /** Henyey-Greenstein, 1/(4π) folded into the gains. `g` clamped a hair
   *  under 1 upstream (the mood lerp cannot exceed authored values). */
  const hg = (cosT: FloatTsl, g: FloatU): FloatTsl => {
    const g2 = asFloat(float(g).mul(g))
    const denom = asFloat(g2.add(1).sub(float(g).mul(2).mul(cosT)).max(1e-3))
    return asFloat(float(1).sub(g2).div(denom.mul(denom.sqrt())))
  }

  /**
   * Depth in metres (along the view axis) → the volume's W coordinate.
   *
   * ONE definition, because BOTH readers have to land on the same texel or
   * the in-scatter and the transmittance would describe different air: the
   * post chain's add slot and the mist's phase-2 `tap`. The −½ texel is the
   * alignment — the integrate pass stores, at texel i, the integral to slice
   * i's FAR edge, so the aligned read for depth d sits half a texel shy of
   * d's raw slice coordinate. Derived from the LIVE grid depth rather than
   * the nominal `GRID_D`: a preset at half scale has half the slices, and a
   * baked constant there is the same class of bug as a baked texel size.
   */
  const sliceCoord = (distance: Node<'float'>): FloatTsl =>
    asFloat(
      asFloat(distance)
        .max(FROX_NEAR)
        .div(FROX_NEAR)
        .log2()
        .div(LOG2_RANGE)
        .sub(0.5 / dims.d)
        .clamp(0, 1),
    )

  /**
   * The pools' wisps at a world position: extinction per metre, summed over
   * the registry. UNROLLED over `MAX_POOLS` with a per-slot gate rather than
   * a uniform-count `Loop` — the ground's `waterLevel` found that shape
   * answering "no water" in a vertex shader and unrolled for the same reason.
   */
  const poolWisps = (wp: Vec3Tsl, drift: FloatTsl): FloatTsl => {
    if (water === null) return asFloat(float(0))
    const wisp = asFloat(
      mx_fractal_noise_float(
        vec3(
          wp.x.mul(1 / POOL_WISP_M).add(drift.mul(3)),
          wp.y.mul(1.6 / POOL_WISP_M).sub(churn.mul(0.08)),
          wp.z.mul(1 / POOL_WISP_M).add(drift.mul(1.8)),
        ),
        2,
        2,
        0.5,
      )
        .mul(0.5)
        .add(0.5),
    )
    let sum = asFloat(float(0))
    for (let k = 0; k < MAX_POOLS; k++) {
      const gate = asFloat(float(water.count.greaterThan(k)))
      const p = asVec4(water.pools.element(k))
      const level = asFloat(water.levels.element(k))
      const round = asFloat(water.round.element(k))
      const dx = asFloat(wp.x.sub(p.x))
      const dz = asFloat(wp.z.sub(p.y))
      // A disc's radial distance or a box's, in units of the footprint.
      const disc = asFloat(dx.mul(dx).add(dz.mul(dz)).sqrt().div(p.z.max(0.1)))
      const box = asFloat(dx.abs().div(p.z.max(0.1)).max(dz.abs().div(p.w.max(0.1))))
      const radial = asFloat(mix(box, disc, round))
      const inside = asFloat(smoothstep(POOL_EDGE_IN, POOL_EDGE_OUT, radial).oneMinus())
      const h = asFloat(wp.y.sub(level))
      const band = asFloat(smoothstep(-0.6, 0, h).mul(smoothstep(0.4, POOL_MIST_TOP, h).oneMinus()))
      sum = asFloat(sum.add(gate.mul(inside).mul(band)))
    }
    return asFloat(sum.min(1).mul(wisp).mul(poolMist).mul(POOL_MIST_SIGMA))
  }

  const buildComputes = (): void => {
    const { w, h, d } = dims
    const inj = injectTex as Storage3DTexture
    const itg = integTex as Storage3DTexture

    const injectFn = Fn(() => {
      const idx = int(instanceIndex)
      const x = idx.mod(w)
      const y = idx.div(w).mod(h)
      const z = idx.div(w * h)

      If(idx.lessThan(w * h * d), () => {
        // Froxel → world: the slice CENTRE, deliberately unjittered. A
        // white-noise offset was tried first and moved each cell's sample by
        // up to a full slice — metres, at the far end — so height, banks and
        // the shadow all decorrelated and the air came out BLOTCHED at froxel
        // size. Centres band instead, and banding is what the integrate
        // pass's cross-blur and the tap's trilinear filtering actually fix
        // (docs/froxel-fog.md §6 wanted jitter+blur as a pair; the blur is
        // the half that earns its place).
        const s = float(z).add(0.5).div(d)
        const dist = asFloat(exp2(s.mul(LOG2_RANGE)).mul(FROX_NEAR))
        const u = float(x).add(0.5).div(w)
        const v = float(y).add(0.5).div(h)
        const ndc = vec2(u, float(1).sub(v)).mul(2).sub(1)
        const pv = asVec4(projInv.mul(vec4(ndc.x, ndc.y, 0.5, 1)))
        const ray = asVec3(pv.xyz.div(pv.w))
        const viewPos = asVec3(ray.mul(dist.negate().div(ray.z)))
        const wp = asVec3(camWorld.mul(vec4(viewPos, 1)).xyz)

        // --- the mist's extinction at this cell: the derivative of the
        //     ray-integrated curve (`froxelSigma`, in its general form) —
        //     τ so far along THIS ray, times the local σ(y), banked; plus the
        //     haze; plus the pools' wisps. What the guarantee pin holds.
        const bank = mistBankNode(wp, windPhase, asFloat(churn), banks)
        const tauHere = mistTauNode(dist, asFloat(camPos.y), wp.y, mistDensity, mistHeight, mistFloor)
        const sigmaY = mistSigmaNode(wp.y, mistDensity, mistHeight, mistFloor)
        const sigmaGround = asFloat(bank.mul(bank).mul(tauHere).mul(sigmaY).mul(2))
        const sigmaHaze = asFloat(mistAerial.mul(mistAerial).mul(dist).mul(2))
        const drift = asFloat(windPhase.mul(0.01))
        const sigmaPool = poolWisps(wp, drift)
        const sigmaT = asFloat(sigmaGround.add(sigmaHaze).add(sigmaPool))

        // --- the BEAM field: taller air, the mood's density dial, and the
        //     near clearance (which must NOT touch σt, or absorption would
        //     stop matching the curve exactly where the player is standing).
        //     The wisps light up too — the moon on a pool's mist is the point.
        const height = asFloat(wp.y.smoothstep(FROX_TOP, 0))
        const near = asFloat(dist.smoothstep(NEAR_CLEAR, NEAR_FULL))
        const sigmaS = asFloat(density.mul(height).mul(bank).mul(near).mul(BASE_SIGMA).add(sigmaPool.mul(near)))

        const viewDir = asVec3(wp.sub(camPos).normalize())
        const light = vec3(0).toVar()

        // --- the KEY, shadow-marched: the moon/sun scattering the two old
        //     systems could not give it (docs/froxel-fog.md §1)
        const keyLit = float(1).toVar()
        If(shadowOn.greaterThan(0.5), () => {
          const sc4 = asVec4(shadowMat.mul(vec4(wp, 1)))
          const sc = asVec3(sc4.xyz.div(sc4.w))
          const inMap = sc.x
            .greaterThanEqual(0)
            .and(sc.x.lessThanEqual(1))
            .and(sc.y.greaterThanEqual(0))
            .and(sc.y.lessThanEqual(1))
            .and(sc.z.lessThanEqual(1))
          If(inMap, () => {
            // Manual depth compare via a texel load: Three's sampled-level
            // path emits a float LOD, invalid for WGSL depth textures. Stored < ref means
            // something nearer the light owns this air. Outside the ±45 m
            // box the air counts as lit, same edge the shadows stop at.
            const size = vec2(shadowTex.size(int(0)) as Node<'uvec2'>)
            const texel = vec2(sc.x, sc.y.oneMinus()).mul(size).floor().clamp(0, size.sub(1))
            const stored = asFloat(shadowTex.load(texel).r)
            // TSL's `a.step(b)` puts the CALLEE in the x slot (step(edge=b,
            // x=a)) — the reverse of GLSL's argument order, and exactly the
            // kind of inversion that ships shafts carved backwards. Lit means
            // stored ≥ ref: nothing nearer the light owns this air.
            keyLit.assign(stored.step(sc.z.sub(SHADOW_BIAS)))
          })
        })
        // …under the clouds the ground is under, cut harder (CLOUD_SHAFT).
        const cloud =
          look !== null ? asFloat(float(1).sub(float(1).sub(cloudShade(look, wp.xz)).mul(CLOUD_SHAFT)).max(0)) : asFloat(float(1))
        const keyPhase = hg(asFloat(viewDir.dot(sunDir)), anisotropy)
        light.addAssign(asVec3(keyColor).mul(asFloat(keyLit.mul(cloud).mul(keyPhase)).mul(KEY_GAIN)))

        // --- the spot registry: headlights, torches, lamps
        Loop(spotCount as unknown as number, ({ i }) => {
          const toL = asVec3(asVec3(spotPos.element(i)).sub(wp))
          const dl = asFloat(toL.length().max(0.25))
          const ldir = asVec3(toL.div(dl))
          const coneP = asVec3(spotCone.element(i))
          const cone = asFloat(
            asFloat(asVec3(spotDir.element(i)).dot(ldir.negate())).sub(coneP.x).mul(coneP.y).clamp(0, 1),
          )
          const range = asFloat(coneP.z)
          const fall = asFloat(float(1).sub(dl.div(range).pow2()).max(0).pow2().div(dl.mul(dl)))
          const phase = hg(asFloat(viewDir.dot(ldir)), anisotropy)
          light.addAssign(asVec3(spotColor.element(i)).mul(cone.mul(fall).mul(phase).mul(SPOT_GAIN)))
        })

        // --- the ambient: the mist's own colour, per medium, at albedo
        //     `ambient` (1) — ground mist and wisps in the air's colour
        //     shaded by the hollow, the haze in the horizon's — so the
        //     integral lands on exactly what `mistColorNode` paints beyond
        //     the far wall. The beams ride σs.
        const deep = mistDeepNode(wp.y, mistHeight, mistFloor)
        const mistCol = asVec3(mix(asVec3(fogColor), asVec3(deepColor), deep))
        const ambientRgb = asVec3(mistCol.mul(sigmaGround.add(sigmaPool)).add(asVec3(horizonColor).mul(sigmaHaze))).mul(ambient)
        const radiance = asVec3(light).mul(sigmaS).mul(intensity).add(ambientRgb)
        storageTexture3D(inj, ivec3(x, y, z) as unknown as Node<'vec3'>, vec4(radiance, sigmaT))
          .toWriteOnly()
          .toStack()
      })
    })

    const integrateFn = Fn(() => {
      const idx = int(instanceIndex)
      const x = idx.mod(w)
      const y = idx.div(w)

      If(idx.lessThan(w * h), () => {
        const accum = vec3(0).toVar()
        const trans = float(1).toVar()
        Loop(d, ({ i }) => {
          // A one-texel cross average in the slice plane — the denoise half
          // of the old quarter-res gaussian, done in VOLUME space where it
          // cannot bleed across a silhouette (the apply tap still reads the
          // fragment's own depth). Clamped at the walls.
          const load = (dx: number, dy: number): Vec4Tsl =>
            asVec4(
              texture3D(
                inj,
                ivec3(
                  int(asFloat(x.add(dx)).clamp(0, w - 1)),
                  int(asFloat(y.add(dy)).clamp(0, h - 1)),
                  i,
                ) as unknown as Node<'vec3'>,
              ).setSampler(false),
            )
          const texel = asVec4(
            load(0, 0)
              .mul(0.5)
              .add(load(1, 0).add(load(-1, 0)).add(load(0, 1)).add(load(0, -1)).mul(0.125)),
          )
          const sigma = asFloat(texel.a.max(1e-5))
          // This slice's thickness, from the same mapping the inject used.
          const d0 = asFloat(exp2(float(i).div(d).mul(LOG2_RANGE)).mul(FROX_NEAR))
          const d1 = asFloat(exp2(float(i).add(1).div(d).mul(LOG2_RANGE)).mul(FROX_NEAR))
          const dz = asFloat(d1.sub(d0))
          const t = asFloat(exp(sigma.negate().mul(dz)))
          // Energy-conserving segment integral (Frostbite): what this slice
          // scatters toward the eye, already self-attenuated within the slice.
          accum.addAssign(asVec3(texel.rgb).mul(float(1).sub(t)).div(sigma).mul(trans))
          trans.mulAssign(t)
          storageTexture3D(itg, ivec3(x, y, i) as unknown as Node<'vec3'>, vec4(accum, trans))
            .toWriteOnly()
            .toStack()
        })
      })
    })

    injectCompute = injectFn().compute(w * h * d) as unknown as ComputeNode
    integCompute = integrateFn().compute(w * h) as unknown as ComputeNode
  }

  const sweepScratch: THREE.SpotLight[] = []
  const sweepSpots = (v: View): void => {
    // BRIGHTEST first, not first-come: lamp beams are constructor-built and
    // DIMMED when off (ADR 0011), so parked dark beams are legitimate scene
    // children that must not squat the registry while a live headlight waits
    // outside it. A light that turns on mid-interval waits at most one sweep.
    sweepScratch.length = 0
    for (const child of v.scene.children) {
      const light = child as THREE.SpotLight
      if (light.isSpotLight === true) sweepScratch.push(light)
    }
    sweepScratch.sort((a, b) => b.intensity - a.intensity)
    spots.length = 0
    for (let i = 0; i < sweepScratch.length && spots.length < MAX_SPOTS; i++) {
      spots.push(sweepScratch[i] as THREE.SpotLight)
    }
  }

  return {
    density,
    intensity,
    banks,
    anisotropy,
    ambient,
    mistDensity,
    mistHeight,
    mistAerial,
    mistFloor,
    poolMist,
    windPhase,
    setKey(lightHex: number, amount: number): void {
      const a = Math.max(0, amount)
      const eff = a <= KEY_DIAL_ANCHOR ? a : KEY_DIAL_ANCHOR * Math.pow(a / KEY_DIAL_ANCHOR, KEY_DIAL_GAMMA)
      keyColor.value.setHex(lightHex).multiplyScalar(eff)
    },
    setSun(dir: THREE.Vector3): void {
      sunDir.value.copy(dir)
    },
    setColors(fog: THREE.Color, deep: THREE.Color, horizon: THREE.Color): void {
      fogColor.value.copy(fog)
      deepColor.value.copy(deep)
      horizonColor.value.copy(horizon)
    },
    stash(): EffectState {
      const saved = { injectTex, integTex, injectCompute, integCompute, dims, tierShadowed }
      injectTex = integTex = null
      injectCompute = integCompute = null
      return {
        restore(): void {
          ;({ injectTex, integTex, injectCompute, integCompute, dims, tierShadowed } = saved)
          shadowOn.value = 0
        },
        dispose(): void {
          saved.injectTex?.dispose()
          saved.integTex?.dispose()
        },
      }
    },
    buildNode(v: View, viewZ: Node<'float'>, scale: number, shadowed: boolean): Vec4Tsl | null {
      disposeVolumes()
      if (scale <= 0) return null
      dims = {
        w: Math.max(16, Math.round(GRID_W * scale)),
        h: Math.max(16, Math.round(GRID_H * scale)),
        d: Math.max(16, Math.round(GRID_D * scale)),
      }
      injectTex = new Storage3DTexture(dims.w, dims.h, dims.d)
      integTex = new Storage3DTexture(dims.w, dims.h, dims.d)
      for (const t of [injectTex, integTex]) {
        t.type = THREE.HalfFloatType
        t.format = THREE.RGBAFormat
        t.generateMipmaps = false
      }
      tierShadowed = shadowed
      // Not 1 yet: the first shadow pass has not run, so there is no map to
      // sample. `update` raises it the frame one exists.
      shadowOn.value = 0
      buildComputes()

      // The apply tap: the fragment's own depth picks the slice, so occlusion
      // is exact per pixel — no denoise blur, no bleed. Returned with a zero
      // alpha for the additive slot, like the god rays before it.
      const s = sliceCoord(asFloat(viewZ).negate())
      // Half-texel IGN jitter on the read: the far cells are metres across
      // (exponential slicing), and a strong glow gradient prints their edges
      // as rectangular steps against the sky. Jitter turns the steps into
      // noise at the same amplitude, trilinear filtering averages most of it,
      // and the film grain eats what is left.
      const jig = asFloat(interleavedGradientNoise(screenCoordinate.xy)).sub(0.5)
      const uvJ = vec3(
        asFloat(screenUV.x).add(jig.div(dims.w)),
        asFloat(screenUV.y).add(jig.div(dims.h)),
        s.add(jig.div(dims.d)).clamp(0, 1),
      )
      const tap = asVec4(texture3D(integTex, uvJ))
      // `intensity` (the mood's shafts dial) is applied to the BEAM term in
      // the inject, never here: this tap also carries the phase-2 ambient —
      // the fog's own colour·(1−T) — and scaling that would break the
      // exactness the mist's in-range handoff stands on.
      const lit = asVec3(tap.rgb)
      // The ceiling (FROX_MAX): scale, don't clip, so hue survives the cap.
      const peak = asFloat(lit.r.max(lit.g).max(lit.b).max(FROX_MAX))
      return asVec4(vec4(lit.mul(float(FROX_MAX).div(peak)), 0))
    },
    tap(uvNode: Node<'vec2'>, distAxial: Node<'float'>): Vec4Tsl | null {
      if (integTex === null) return null
      const w = sliceCoord(distAxial)
      const u2 = uvNode as unknown as { x: unknown; y: unknown }
      return asVec4(texture3D(integTex, vec3(asFloat(u2.x), asFloat(u2.y), w)))
    },
    update(v: View, dt: number): void {
      if (injectCompute === null || integCompute === null) return

      // The computes read the camera's matrices THIS dispatch, before the
      // renderer's own matrix pass — recompose explicitly rather than riding
      // on whichever earlier system happened to call getWorldPosition on a
      // camera child this frame.
      v.camera.updateWorldMatrix(true, false)
      camPos.value.copy(v.camera.position)
      churn.value += dt

      // The key's shadow map exists only after the first shadow pass; follow
      // it by value-swap, never rebuild (the map object is recreated when a
      // tier resizes it). Until one exists the gate is simply OFF — which is
      // honest, where the previous identity-matrix fallback only *happened*
      // to read as unshadowed because world coordinates fail the frustum test.
      const map = sun.shadow.map as { depthTexture?: THREE.DepthTexture } | null
      const depthTex = sun.castShadow ? (map?.depthTexture ?? null) : null
      if (depthTex !== null) {
        shadowTex.value = depthTex
        shadowMat.value.copy(sun.shadow.matrix)
      }
      shadowOn.value = tierShadowed && depthTex !== null ? 1 : 0

      sweepTimer -= dt
      if (sweepTimer <= 0) {
        sweepTimer = SPOT_SWEEP_SEC
        sweepSpots(v)
      }
      // Transforms every frame — headlights move; membership is on the timer.
      const posArr = spotPos.array as THREE.Vector3[]
      const dirArr = spotDir.array as THREE.Vector3[]
      const colArr = spotColor.array as THREE.Color[]
      const coneArr = spotCone.array as THREE.Vector3[]
      for (let i = 0; i < spots.length; i++) {
        const s = spots[i] as THREE.SpotLight
        // Despawned mid-interval (removed from the scene, disposed): stop
        // scattering NOW rather than haunting the fog until the next sweep.
        if (s.parent === null) {
          colArr[i]?.setRGB(0, 0, 0)
          continue
        }
        s.getWorldPosition(scratchPos)
        posArr[i]?.copy(scratchPos)
        s.target.getWorldPosition(scratchDir).sub(scratchPos)
        if (scratchDir.lengthSq() < 1e-6) scratchDir.set(0, -1, 0)
        dirArr[i]?.copy(scratchDir.normalize())
        colArr[i]?.copy(s.color).multiplyScalar(s.intensity)
        const cosOuter = Math.cos(s.angle)
        const cosInner = Math.cos(s.angle * (1 - s.penumbra))
        coneArr[i]?.set(cosOuter, 1 / Math.max(1e-4, cosInner - cosOuter), s.distance > 0 ? s.distance : 60)
      }
      spotCount.value = spots.length

      computeView(v, injectCompute)
      computeView(v, integCompute)
      // The app resolves RENDER timestamps on its own cadence; compute has
      // its own query pool, and nobody else knows this module spends any —
      // unresolved, the pool exhausts in seconds and three warns every frame.
      void v.renderer.resolveTimestampsAsync(TimestampQuery.COMPUTE)
    },
    dispose(): void {
      disposeVolumes()
      shadowStandIn.dispose()
    },
  }
}
