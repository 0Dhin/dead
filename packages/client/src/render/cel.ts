import * as THREE from 'three'
import {
  LightingModel,
  MeshToonNodeMaterial,
  type LightingModelDirectInput,
  type NodeBuilder,
} from 'three/webgpu'
import {
  attribute,
  diffuseColor,
  float,
  materialReference,
  normalView,
  positionViewDirection,
  screenCoordinate,
  uniform,
  vec2,
  vec3,
} from 'three/tsl'

/**
 * The BotW-style cel material every prim pool shares. Three soft-edged
 * light bands via a LinearFilter ramp texture — the toon UV is
 * dotNL*0.5+0.5, so 0.5 is the terminator and the texture's own filtering
 * IS the band softness (a few %
 * of dotNL per texel: painterly, not posterized). The cool shade side is
 * NOT in this material: banding only quantizes the SUN's contribution, so
 * whatever the hemisphere light adds fills the shade bands — the
 * warm-sun/cool-shade split is the environment's job.
 * Per-instance colors ride the node system's instancing path untouched.
 */

// Band shape, bottom→top: [dotNL span in ramp x, brightness]. Shade is
// LIFTED (0.45, not black) — BotW shadows read as color, not darkness;
// single-texel ramps between plateaus give the soft painterly edge.
const RAMP_TEXELS = [
  0.45, 0.45, 0.45, 0.45, 0.45, 0.45, 0.45, 0.45, // back hemisphere: flat shade
  0.45, 0.62, // shade → mid
  0.78, 0.78, // mid band
  0.9, // mid → lit
  1.0, 1.0, 1.0, // full sun
]

// Rim: a faint warm fresnel lift on silhouettes (emissive: reads even in
// shade, which is where BotW rims live). Kept subtle — the rim SELLS
// roundness, it must never read as an outline glow.
const RIM_COLOR = 0xfff1d8
const RIM_STRENGTH = 0.14
const RIM_POWER = 2.5

export function makeCelRamp(): THREE.DataTexture {
  const data = new Uint8Array(RAMP_TEXELS.map((v) => Math.round(v * 255)))
  const ramp = new THREE.DataTexture(data, RAMP_TEXELS.length, 1, THREE.RedFormat)
  ramp.minFilter = THREE.LinearFilter
  ramp.magFilter = THREE.LinearFilter
  ramp.needsUpdate = true
  return ramp
}

/**
 * r185's stock ToonLightingModel dots the RAW object-space normal attribute
 * (`normalGeometry`) against the VIEW-space light direction — mixed spaces,
 * so banding swims with camera rotation and misbands rotated instances
 * (verified in the compiled WGSL: `nodeVarying8 = normal` vs a
 * cameraViewMatrix-transformed light). This model is the upstream one with
 * the one fix the classic WebGL toon shader always had: `normalView` on both
 * sides of the dot. Drop it when upstream fixes ToonLightingModel.
 */
/** The lighting-model plumbing (@types/three) hands over plain `Node`s while
 *  the fluent TSL surface lives on ShaderNodeObject — same runtime objects,
 *  one cast seam. */
type Tsl = ReturnType<typeof vec3>
const tsl = (n: unknown): Tsl => n as Tsl

class CelLightingModel extends LightingModel {
  direct({ lightDirection, lightColor, reflectedLight }: LightingModelDirectInput): void {
    const dotNL = normalView.dot(tsl(lightDirection))
    const coord = vec2(dotNL.mul(0.5).add(0.5), 0)
    const ramp = tsl(materialReference('gradientMap', 'texture')).context({ getUV: () => coord })
    const irradiance = vec3(ramp.r).mul(tsl(lightColor))
    tsl(reflectedLight.directDiffuse).addAssign(irradiance.mul(tsl(diffuseColor.rgb).mul(1 / Math.PI)))
  }

  indirect(builder: NodeBuilder): void {
    const { ambientOcclusion, irradiance, reflectedLight } = builder.context as {
      ambientOcclusion: Tsl
      irradiance: Tsl
      reflectedLight: { indirectDiffuse: Tsl }
    }
    tsl(reflectedLight.indirectDiffuse).addAssign(
      tsl(irradiance).mul(tsl(diffuseColor.rgb).mul(1 / Math.PI)),
    )
    tsl(reflectedLight.indirectDiffuse).mulAssign(tsl(ambientOcclusion))
  }
}

class CelMaterial extends MeshToonNodeMaterial {
  override setupLightingModel(): LightingModel {
    return new CelLightingModel()
  }
}

/**
 * THE DISSOLVE — a body fading out, without making the world transparent.
 *
 * Every prim instance carries an `aFade` in 0..1 (pools.ts writes it; 1 is
 * the default and means "solid"). The obvious way to spend it is
 * `transparent: true` and blend, and that is the wrong trade here by some
 * margin: it takes every body in the world off depth-write, puts them all in
 * the sorted pass, and buys overdraw at horde counts — a permanent cost on
 * every frame, for an effect that runs for a second and a half on a corpse.
 *
 * So the material stays OPAQUE and the fade is a DITHER: `alphaTestNode`
 * discards a growing share of the fragments as `aFade` falls. Depth is still
 * written, nothing is sorted, and at `aFade` 1 no fragment is ever discarded
 * — the threshold is strictly below 1 — so a world with nothing fading in it
 * draws exactly what it drew before.
 *
 * **Why not three's own `alphaHash`.** It is right there and it is better
 * looking: `getAlphaHashThreshold` is the Wyman & McGuire object-space hash,
 * so the pattern STICKS to the surface instead of crawling across it as the
 * body moves. It is also two 3D hashes, a log2/exp2 pair and a piecewise CDF
 * on every fragment of every body, always — the branch is taken whenever the
 * feature exists at all, not only while something is fading. That is a real
 * per-frame tax on the whole horde for one brief effect.
 *
 * Interleaved gradient noise is four ALU and is what the LOD-fade in most
 * shipping engines uses. It is screen-space, so the pattern does not follow
 * the surface — visible if you stare at a slowly-moving fading body, and not
 * visible at all in the case this exists for. If that ever matters more than
 * the fill rate, `mat.alphaHash = true` with `opacityNode` alone is the
 * swap, and this comment is the argument to re-read first.
 */
/**
 * The SKINNED-MESH half of the dissolve, for a VRM.
 *
 * The prim path drives `aFade`, a per-INSTANCE geometry attribute, because one
 * instanced pool draws solid and fading bodies in the same call. An avatar is
 * a plain SkinnedMesh — there is no instance to attach a value to — so the fade
 * arrives as a uniform instead, and the caller owns one per body.
 *
 * The noise is deliberately identical to the prim version. A corpse whose skin
 * dissolved on a different pattern from its own severed arm would read as two
 * effects, and the arm is drawn by the other path.
 *
 * Returns the uniform to write. Give each avatar its OWN cloned material before
 * calling this: `SkeletonUtils.clone` shares materials by design (it is what
 * makes the pipelines compile once), so applying it to a template fades every
 * zombie wearing that file at the same time.
 */
export function applyAvatarDissolve(mat: THREE.Material): { value: number } {
  const fade = uniform(1)
  const m = mat as unknown as { opacityNode: unknown; alphaTestNode: unknown; transparent: boolean }
  m.opacityNode = fade
  const ign = screenCoordinate
    .x.mul(0.06711056)
    .add(screenCoordinate.y.mul(0.00583715))
    .fract()
    .mul(52.9829189)
    .fract()
  m.alphaTestNode = ign.clamp(0.002, 0.998)
  return fade as unknown as { value: number }
}

function applyDissolve(mat: MeshToonNodeMaterial): void {
  const m = mat as unknown as { opacityNode: unknown; alphaTestNode: unknown }
  // Per-INSTANCE, so one pool draws solid and fading bodies in the same call.
  // pools.ts guarantees the attribute exists on every pool geometry it makes;
  // a geometry without it would not compile, which is why that is not
  // conditional over there.
  m.opacityNode = attribute('aFade', 'float')
  // Interleaved gradient noise (Jimenez, "Next Generation Post Processing in
  // Call of Duty: Advanced Warfare"). Strictly inside (0,1), which is what
  // makes `aFade` 1 a guaranteed no-op: the discard is `a <= threshold`.
  const ign = screenCoordinate.x
    .mul(0.06711056)
    .add(screenCoordinate.y.mul(0.00583715))
    .fract()
    .mul(52.9829189)
    .fract()
  m.alphaTestNode = ign.clamp(0.002, 0.998)
}

/**
 * The stock cel material, optionally with a procedural base colour and a dialed
 * rim strength — the seam a custom prim material (tires, rims) uses to stay in
 * the same toon art style instead of reinventing the fixed lighting model.
 * `colorNode` (a TSL node) REPLACES the per-instance colour (the exit sign's
 * plate is the shipped example — schizo ADR 0016's world-material seam); omit
 * it and instance colours drive as usual. `rimStrength` tunes
 * the fresnel lift — drop it low for matte rubber, keep it up for metal.
 */
export function makeCelMaterial(opts?: { colorNode?: unknown; rimStrength?: number }): MeshToonNodeMaterial {
  const mat = new CelMaterial({ gradientMap: makeCelRamp() })
  if (opts?.colorNode !== undefined) (mat as unknown as { colorNode: unknown }).colorNode = opts.colorNode
  applyDissolve(mat)
  const rim = new THREE.Color(RIM_COLOR)
  const fresnel = normalView.dot(positionViewDirection).saturate().oneMinus().pow(RIM_POWER)
  // emissiveNode lives on every lit NodeMaterial at runtime
  // (NodeMaterial.setupLighting) but @types/three 0.185 only declares it on
  // MeshStandardNodeMaterial — typings gap, not an API misuse.
  ;(mat as unknown as { emissiveNode: unknown }).emissiveNode = vec3(rim.r, rim.g, rim.b).mul(
    fresnel.mul(float(opts?.rimStrength ?? RIM_STRENGTH)),
  )
  return mat
}
