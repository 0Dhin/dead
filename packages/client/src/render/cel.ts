import * as THREE from 'three'
import {
  LightingModel,
  MeshToonNodeMaterial,
  type LightingModelDirectInput,
  type NodeBuilder,
} from 'three/webgpu'
import {
  diffuseColor,
  float,
  materialReference,
  normalView,
  positionViewDirection,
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
 * The stock cel material, optionally with a procedural base colour and a dialed
 * rim strength — the seam a custom prim material (tires, rims) uses to stay in
 * the same toon art style instead of reinventing the fixed lighting model.
 * `colorNode` (a TSL node) REPLACES the per-instance colour (like the wisp's
 * material); omit it and instance colours drive as usual. `rimStrength` tunes
 * the fresnel lift — drop it low for matte rubber, keep it up for metal.
 */
export function makeCelMaterial(opts?: { colorNode?: unknown; rimStrength?: number }): MeshToonNodeMaterial {
  const mat = new CelMaterial({ gradientMap: makeCelRamp() })
  if (opts?.colorNode !== undefined) (mat as unknown as { colorNode: unknown }).colorNode = opts.colorNode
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
