import * as THREE from 'three'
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
  mx_fractal_noise_float,
  interleavedGradientNoise,
  screenCoordinate,
  screenUV,
  storageTexture3D,
  texture,
  texture3D,
  uniform,
  uniformArray,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import type { View } from '@schizo/client'

/**
 * FROXEL VOLUMETRIC FOG — one volume for the air (docs/froxel-fog.md).
 *
 * The camera frustum is divided into a 3D grid of froxels; compute fills it
 * with participating media and light every frame, and everything that wants
 * to know what the air is doing samples the result. Phase 1 (this file)
 * replaces the SCATTERING half — the box raymarch (`volumetric.view.ts`) and
 * the key-light screen march (`godrays.view.ts`) — on tiers whose preset
 * carries `froxel > 0`. Absorption stays analytic (`post.view.ts` mist) until
 * phase 2's integrator pin licenses unifying them.
 *
 * Three passes, all compute, dispatched from `update()` each frame — the
 * GRAPH never changes shape (ADR 0016); only uniforms and texel contents do:
 *
 *   inject    per froxel: density (height falloff × wind-blown banks × near
 *             clearance) and in-scattered light (shadowed key with a real
 *             Henyey-Greenstein phase, a small spot registry, ambient) →
 *             rgb = radiance/m, a = extinction/m
 *   integrate per screen column: front-to-back march over the slices →
 *             rgb = accumulated in-scatter reaching the eye, a = transmittance
 *   apply     (fragment, in the post chain's add slot) one trilinear tap at
 *             the fragment's own depth — which is the structural fix for the
 *             old quarter-res gaussian bleeding shafts across silhouettes
 *
 * Why the moon finally scatters: `VolumeNodeMaterial` skips lights with no
 * `distance` (directionals), and `GodraysNode` is colourless accumulation
 * rescued by a power curve. Here the key samples its own shadow map per
 * froxel — shafts are cast by real geometry, in the light's real colour,
 * weighted by a real phase function.
 *
 * PHASE 2 — ONE FOG (docs/froxel-fog.md §5) — also lives here: the volume's
 * EXTINCTION is derived from the mist's own constants (`froxelSigma`), so the
 * integrated transmittance matches the analytic curve exactly on level rays —
 * `froxel.test.ts` pins that match, which is the licence for `post.view.ts`'s
 * mist to attenuate in-range surfaces by the froxel's `T` instead of its own
 * fragment-sampled approximation. Scattering keeps its OWN taller field
 * (`FROX_TOP`, the density dial): air that lights up more than it absorbs is
 * an art-direction statement the old two-module split made implicitly, kept
 * deliberate here. The ambient term is injected against the EXTINCTION at
 * albedo 1, which reproduces `mix(scene, fogColor, factor)` exactly — the
 * maths in the doc — so unifying did not move the shipped look's foundation.
 */

// ---------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------

/** The grid at `froxel: 1`. X/Y follow screen aspect loosely (16:9); depth
 *  slices are where quality lives — banding shows up in z first. ~920k cells,
 *  the arithmetic footprint of a ~960×960 image with cheap per-texel work. */
const GRID_W = 160
const GRID_H = 90
const GRID_D = 64

/**
 * The volume's depth range, metres. Short ON PURPOSE, and the fog pays for it
 * exactly as it paid for the 70 m box: ground visibility is ~40 m and the
 * horde ring (92 m) is design-invisible, so every slice is spent on air
 * someone can see. Slices are distributed exponentially (`froxelDist`) — fine
 * near the camera where a texel of banding would sit still and be seen.
 */
const FROX_NEAR = 0.5
const FROX_FAR = 64
const LOG2_RANGE = Math.log2(FROX_FAR / FROX_NEAR)

/** Height falloff — thickest at the ground, gone by here. The same claim the
 *  box made (`VOL_TOP`), kept so the two systems agree at the MEDIUM↔HIGH
 *  border about where the air is. */
const FROX_TOP = 24

/** Near-field clearance, carried over verbatim from `volumetric.view.ts`: a
 *  beam must not hang a veil between you and the thing it is lighting. A
 *  readability rule, not a preference. */
const NEAR_CLEAR = 1.5
const NEAR_FULL = 9

/** Banks — the same weather the box marched, but sampled per froxel in true
 *  3D, so sheets hang IN space rather than being painted across surfaces. */
const NOISE_SCALE = 0.035
const NOISE_Y_SCALE = 0.5 // vertical features stretched — fog lies in layers
const DRIFT = 0.35
const CHURN = 0.05
const BANK_FLOOR = 0.12 // a trough may thin the air, never open a corridor

/** Extinction per metre at density dial 1, before height/banks/near shaping.
 *  Sets how fast a shaft dims behind fog and how bright the in-scatter
 *  integral runs. Tuned live against the shipped night. */
const BASE_SIGMA = 0.07

/**
 * Henyey-Greenstein anisotropy is the mood's (`Look.fogAnisotropy`); this is
 * the resting value, and the one `mood.test.ts` pins `BASE` against. 0.45:
 * a clear forward lobe — the glow tightens toward the luminary, which is the
 * physical version of the `MIST_SUN_POWER` dot-product this retires at
 * froxel tiers — without the near-delta spike past ~0.8 that strobes when
 * the camera swings across the sun.
 */
const REST_ANISOTROPY = 0.45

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
 * sheet with the buildings dissolved inside it (seen live, 2026-09-01 —
 * the exact washouts the mood file's own comments record fixing once
 * already, resurrected by the machinery changing under the numbers).
 *
 * So the dial is mapped, not obeyed: identity up to the shipped night's
 * product (`keyI 0.5 · godRays 0.5` — the value KEY_GAIN was tuned against,
 * which is why the anchor is these numbers and not taste), square-root
 * above it. Dusk's 2.0 lands at ~0.7: still four notches over night, no
 * longer eight. The MEDIUM tier's screen march keeps its shape curve and
 * reads the dial raw — one authored number, each machine mapping it into
 * the response it actually has.
 */
const KEY_DIAL_ANCHOR = 0.25
const KEY_DIAL_GAMMA = 0.5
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
 *  integrates to `fogColor·(1−T)` EXACTLY — the same light the analytic mix
 *  used to paint — so phase 2's unification is a restructuring, not a
 *  retune. The mood does not drive this; it drives the colour. */
const REST_AMBIENT = 1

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
 * The extinction at view distance `t`, metres⁻¹ — the derivative of the
 * mist's own transmittance, so the froxel integral and `mistFactor` are one
 * curve. `T(d) = exp(−(ρ·b·d)² − (a·d)²)` gives `σ(t) = 2t(ρ²b² + a²)`:
 * extinction that GROWS with distance travelled is unusual, and is exactly
 * what the mist's squared-exponent look demands. `b` is `max(height − y, 0)`.
 */
export function froxelSigma(t: number, y: number, density: number, height: number, aerial: number): number {
  const below = Math.max(height - y, 0)
  return 2 * t * (density * density * below * below + aerial * aerial)
}

/** The reference integrator the pin runs — the compute pass's slice walk in
 *  plain JS: transmittance to depth `d` along a level ray. One honest step
 *  removed from the shader (arithmetic vs exponential slice midpoints,
 *  ~0.08%/slice), which the pin's tolerance covers with room. */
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
 * seven of these are the shipped night's own numbers, so a literal here is a
 * SECOND definition of a value that already has a home, and the two would
 * drift the first time either was retuned. The pin makes that a failing test
 * instead of a fog that boots as a different night.
 */
export const FROX_REST = {
  anisotropy: REST_ANISOTROPY,
  ambient: REST_AMBIENT,
  density: 0.9,
  intensity: 1,
  banks: 0.55,
  mistDensity: 0.011,
  mistHeight: 3.5,
  mistAerial: 0.0075,
  horizon: 0x28456e,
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
  /** The MIST's own three numbers, driven by the mood exactly as the post
   *  uniforms are — extinction is derived from them (`froxelSigma`), which is
   *  what keeps the froxel `T` and the analytic curve one fog. */
  mistDensity: FloatU
  mistHeight: FloatU
  mistAerial: FloatU
  windPhase: FloatU
  /** The key light's colour × intensity × the mood's `godRays` dial — the
   *  same premultiply-and-hold shape as `GodRays.setLook`, for the same
   *  reason: the value must survive a tier rebuild. */
  setKey(lightHex: number, amount: number): void
  /** Unit direction TOWARD the luminary, per frame — a fact about this
   *  frame's sky, written after `applyLook` resolves it. */
  setSun(dir: THREE.Vector3): void
  /** The colour the fog's own body scatters (the phase-2 ambient) — written
   *  per frame with the sky's horizon, so a dawn's fog glows dawn. */
  setHorizon(hex: number): void
  /**
   * (Re)build the volumes and compute passes for a tier scale and return the
   * post-chain add node — or null at scale 0, which is the tier saying no.
   * Menu-click path only, never gameplay (ADR 0016): this allocates textures
   * and compiles compute pipelines.
   */
  buildNode(view: View, viewZ: Node<'float'>, scale: number, shadowed: boolean): Vec4Tsl | null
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

export function makeFroxels(view: View, sun: THREE.DirectionalLight): Froxels {
  // --- dials (once, forever)
  const density = uniform(FROX_REST.density)
  const intensity = uniform(FROX_REST.intensity)
  const banks = uniform(FROX_REST.banks)
  const anisotropy = uniform(FROX_REST.anisotropy)
  const ambient = uniform(FROX_REST.ambient)
  const mistDensity = uniform(FROX_REST.mistDensity)
  const mistHeight = uniform(FROX_REST.mistHeight)
  const mistAerial = uniform(FROX_REST.mistAerial)
  const windPhase = uniform(0)

  // --- per-frame facts (once, forever)
  const camPos = uniform(new THREE.Vector3())
  const sunDir = uniform(new THREE.Vector3(0, 1, 0))
  const keyColor = uniform(new THREE.Color(0, 0, 0))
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

        // --- density: height falloff × banks × near clearance × the dial
        const height = asFloat(wp.y.smoothstep(FROX_TOP, 0))
        const drift = asFloat(windPhase.mul(DRIFT * NOISE_SCALE))
        const n = asFloat(
          mx_fractal_noise_float(
            vec3(
              wp.x.mul(NOISE_SCALE).add(drift).add(churn.mul(CHURN)),
              wp.y.mul(NOISE_SCALE * NOISE_Y_SCALE),
              wp.z.mul(NOISE_SCALE).add(drift.mul(0.6)),
            ),
            2,
            2,
            0.5,
          ),
        )
        const bank = asFloat(n.mul(banks).add(1).max(BANK_FLOOR))
        const near = asFloat(dist.smoothstep(NEAR_CLEAR, NEAR_FULL))
        // TWO densities, one air (the module docblock's phase-2 note):
        // σt is the MIST's — `froxelSigma` in TSL, banks inside the squared
        // term — and is what the guarantee pin holds to the analytic curve.
        // σs is the BEAM field: taller air, the mood's density dial, and the
        // near clearance (which must NOT touch σt, or absorption would stop
        // matching the curve exactly where the player is standing).
        const below = asFloat(mistHeight.sub(wp.y).max(0))
        const rhoB = asFloat(mistDensity.mul(bank).mul(below))
        const sigmaT = asFloat(dist.mul(2).mul(rhoB.mul(rhoB).add(mistAerial.mul(mistAerial))))
        const sigmaS = asFloat(density.mul(height).mul(bank).mul(near).mul(BASE_SIGMA))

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
            // Manual depth compare (`level(0)` — compute has no derivatives;
            // a comparison sampler is fragment furniture). Stored < ref means
            // something nearer the light owns this air. Outside the ±45 m
            // box the air counts as lit, same edge the shadows stop at.
            const stored = asFloat(shadowTex.sample(vec2(sc.x, sc.y.oneMinus())).level(float(0)).r)
            // TSL's `a.step(b)` puts the CALLEE in the x slot (step(edge=b,
            // x=a)) — the reverse of GLSL's argument order, and exactly the
            // kind of inversion that ships shafts carved backwards. Lit means
            // stored ≥ ref: nothing nearer the light owns this air.
            keyLit.assign(stored.step(sc.z.sub(SHADOW_BIAS)))
          })
        })
        const keyPhase = hg(asFloat(viewDir.dot(sunDir)), anisotropy)
        light.addAssign(asVec3(keyColor).mul(asFloat(keyLit.mul(keyPhase)).mul(KEY_GAIN)))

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

        // rgb = radiance per metre, a = extinction per metre. The beams ride
        // σs; the ambient rides σt at albedo `ambient` (1), which is the
        // identity that makes the integral land on fogColor·(1−T) exactly.
        const radiance = asVec3(light)
          .mul(sigmaS)
          .mul(intensity)
          .add(asVec3(horizonColor).mul(ambient).mul(sigmaT))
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
    windPhase,
    setKey(lightHex: number, amount: number): void {
      const a = Math.max(0, amount)
      const eff = a <= KEY_DIAL_ANCHOR ? a : KEY_DIAL_ANCHOR * Math.pow(a / KEY_DIAL_ANCHOR, KEY_DIAL_GAMMA)
      keyColor.value.setHex(lightHex).multiplyScalar(eff)
    },
    setSun(dir: THREE.Vector3): void {
      sunDir.value.copy(dir)
    },
    setHorizon(hex: number): void {
      horizonColor.value.setHex(hex)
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
      // the fog's own fogColor·(1−T) — and scaling that would break the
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
      const haveMap = sun.castShadow && map?.depthTexture != null
      if (haveMap && map?.depthTexture != null) {
        shadowTex.value = map.depthTexture
        shadowMat.value.copy(sun.shadow.matrix)
      }
      shadowOn.value = tierShadowed && haveMap ? 1 : 0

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

      v.renderer.compute(injectCompute)
      v.renderer.compute(integCompute)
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
