import * as THREE from 'three'
import type { Node, UniformNode } from 'three/webgpu'
import {
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  normalWorldGeometry,
  time,
  uniform,
  vec2,
  vec3,
} from 'three/tsl'

/**
 * The procedural sky, built as PARTS a world can recompose (the environment
 * counterpart of schizo ADR 0016's material seam — see schizo ADR 0017). Three tiers:
 *
 *  - Tier 1 (data): pass a `SkyPalette` to `defaultEnvironment` — colors,
 *    sun, cloud cover. No TSL knowledge needed.
 *  - Tier 2 (parts): build `makeSkyUniforms(resolveSky(palette))` and
 *    compose `skyGradientNode` / `sunNode` / `cloudsNode` yourself — keep
 *    our clouds over your own gradient, or vice versa.
 *  - Tier 3 (replace): the `environment` hook ignores all of this.
 *
 * Everything animatable is a UNIFORM, not a baked constant, so a world can
 * drive time-of-day later by mutating `Sky.uniforms` per frame (derived
 * from replicated sim state — nothing new streamed). The look: pastel
 * gradient, atmosphere over darkness, painterly cumulus, bloom only on HDR
 * emitters — which the sun disc deliberately is.
 */

/** Tier-1 sky tuning. Every field optional; omitted fields take the stock
 *  BotW-flavored look. COUPLINGS (enforced by `resolveSky`, override by
 *  setting the fields explicitly): fog color = `horizon` (the aerial-haze
 *  trick needs them identical), hemisphere fill derives from
 *  `horizon`/`zenith`/`ground`, and `sunDir` is the ONE sun direction —
 *  dome disc, halo, and shadow light all read it. */
export interface SkyPalette {
  /** Dome top. */
  zenith?: THREE.ColorRepresentation
  /** Mid-dome, between horizon band and zenith. */
  sky?: THREE.ColorRepresentation
  /** Horizon band — also the fog + aerial haze color. */
  horizon?: THREE.ColorRepresentation
  /** Below the horizon line, and the hemisphere light's bounce color. */
  ground?: THREE.ColorRepresentation
  /** Direction TOWARD the sun (any length; resolved to a unit vector). */
  sunDir?: THREE.Vector3
  /** Disc + halo + directional-light color. */
  sunColor?: THREE.ColorRepresentation
  /** Disc angular radius in DEGREES. The real sun is 0.27° — stylized
   *  bigger reads better under a soft bloom. Build-time (not a uniform). */
  sunSize?: number
  /** 0 = clear sky … 1 = overcast. */
  cloudCover?: number
  /** Lit cloud color; shaded undersides derive from it (cooled + dimmed). */
  cloudTint?: THREE.ColorRepresentation
  /** Cloud drift speed multiplier (1 = a lazy summer day). */
  windSpeed?: number
  /** Aerial-perspective fog band, meters. Build-time. */
  fogNear?: number
  fogFar?: number
}

/** `SkyPalette` with defaults filled and the derived couplings computed.
 *  Pure data — testable without a GPU. */
export interface ResolvedSky {
  zenith: THREE.Color
  sky: THREE.Color
  horizon: THREE.Color
  ground: THREE.Color
  sunDir: THREE.Vector3
  sunColor: THREE.Color
  sunSize: number
  cloudCover: number
  cloudTint: THREE.Color
  windSpeed: number
  /** = horizon unless the palette set it apart deliberately (it can't —
   *  the coupling IS the API; Tier 2+ builds its own Fog for that). */
  fogColor: THREE.Color
  fogNear: number
  fogFar: number
  /** Cool sky fill — the cel material only bands the sun's term, so this
   * hemisphere color IS the shade side. Derived: horizon pulled
   *  a quarter toward zenith. */
  hemiSky: THREE.Color
  hemiGround: THREE.Color
}

export function resolveSky(palette: SkyPalette = {}): ResolvedSky {
  const zenith = new THREE.Color(palette.zenith ?? 0x4a86d8)
  const sky = new THREE.Color(palette.sky ?? 0x7fb2e8)
  const horizon = new THREE.Color(palette.horizon ?? 0xcfe8f5)
  const ground = new THREE.Color(palette.ground ?? 0x8a9a7a)
  return {
    zenith,
    sky,
    horizon,
    ground,
    sunDir: (palette.sunDir ?? new THREE.Vector3(60, 90, 30)).clone().normalize(),
    sunColor: new THREE.Color(palette.sunColor ?? 0xffe8c8),
    sunSize: palette.sunSize ?? 2,
    cloudCover: palette.cloudCover ?? 0.42,
    cloudTint: new THREE.Color(palette.cloudTint ?? 0xfff9f2),
    windSpeed: palette.windSpeed ?? 1,
    fogColor: horizon.clone(),
    fogNear: palette.fogNear ?? 110,
    fogFar: palette.fogFar ?? 460,
    hemiSky: horizon.clone().lerp(zenith, 0.25),
    hemiGround: ground.clone(),
  }
}

type Vec3Tsl = Node<'vec3'>
type ColorU = UniformNode<'color', THREE.Color>

/** @types/three models 'color' nodes as float-only in arithmetic; at
 *  runtime a color IS a vec3 (same typings-gap seam cel.ts documents). */
const asVec3 = (n: unknown): Vec3Tsl => n as Vec3Tsl

/** The live-mutable knobs of a built sky — the time-of-day surface.
 *  (`sunSize`/fog band are build-time; fog color lives on `scene.fog`.) */
export interface SkyUniforms {
  zenith: ColorU
  sky: ColorU
  horizon: ColorU
  ground: ColorU
  /** Keep unit-length when mutating (the shader assumes it). */
  sunDir: UniformNode<'vec3', THREE.Vector3>
  sunColor: ColorU
  cloudCover: UniformNode<'float', number>
  cloudTint: ColorU
  windSpeed: UniformNode<'float', number>
}

export function makeSkyUniforms(r: ResolvedSky): SkyUniforms {
  return {
    zenith: uniform(r.zenith.clone()),
    sky: uniform(r.sky.clone()),
    horizon: uniform(r.horizon.clone()),
    ground: uniform(r.ground.clone()),
    sunDir: uniform(r.sunDir.clone()),
    sunColor: uniform(r.sunColor.clone()),
    cloudCover: uniform(r.cloudCover),
    cloudTint: uniform(r.cloudTint.clone()),
    windSpeed: uniform(r.windSpeed),
  }
}

// The background renders on a sphere whose world normal is the view
// direction — every factory below shades one dome direction.

/**
 * Zenith→horizon→ground gradient. The horizon band is WIDE and pale
 * (atmosphere over darkness), the blue saturates toward the zenith, and
 * below the horizon the haze sinks into the ground tone instead of
 * mirroring the sky. Both halves equal `horizon` at y=0, so the seam is
 * invisible and distant geometry fades into it via the matched fog.
 */
export function skyGradientNode(u: SkyUniforms): Vec3Tsl {
  const d = normalWorldGeometry
  const up = d.y.max(0)
  const down = d.y.negate().max(0)
  const above = mix(
    mix(u.horizon, u.sky, up.smoothstep(0.02, 0.24)),
    u.zenith,
    up.smoothstep(0.22, 0.72),
  )
  const below = mix(u.horizon, u.ground, down.smoothstep(0.02, 0.38))
  return mix(below, above, d.y.smoothstep(-0.02, 0.02))
}

/**
 * Sun disc + halo, ADDED over the gradient. The disc sits at 3× linear —
 * deliberately past the bloom threshold (1.15), so the framework bloom
 * gives it the look bible's mist-glow without a dedicated pass. Two halo
 * terms: a tight glow hugging the disc (~10°) and a broad low warm wash
 * that tints the whole sun-side sky — that wash is what reads as "late
 * afternoon" instead of "lamp on a blue wall".
 */
export function sunNode(u: SkyUniforms, sunSizeDeg = 2): Vec3Tsl {
  const d = normalWorldGeometry
  const cosToSun = d.dot(u.sunDir)
  const inner = Math.cos((sunSizeDeg * Math.PI) / 180)
  const outer = Math.cos(((sunSizeDeg + 0.35) * Math.PI) / 180) // soft limb
  const disc = cosToSun.smoothstep(outer, inner).mul(3)
  const glow = cosToSun.max(0).pow(350).mul(0.55)
  const wash = cosToSun.max(0).pow(6).mul(0.1)
  return asVec3(u.sunColor).mul(disc.add(glow).add(wash))
}

/**
 * Painterly cumulus: dome directions project onto a flat cloud layer,
 * a low-frequency noise WARPS that plane (chunky cauliflower silhouettes
 * — unwarped fractal noise reads as smoke), then 4 octaves of fractal
 * noise are thresholded by `cloudCover` with a wide soft edge. Shading is
 * stylized, not lit: dense cores cool + dim toward a flat underside,
 * edges stay bright, and clouds near the sun pick up its warmth. Drift is
 * `time`-driven (render domain — determinism stops at this boundary);
 * a slow third noise axis churns the shapes so wind never reads as a
 * sliding photograph. Alpha fades out approaching the horizon so clouds
 * dissolve into the aerial haze instead of pinching at the dome seam.
 * Returns color + alpha separately so composition can occlude the sun.
 */
export function cloudsNode(u: SkyUniforms): { col: Vec3Tsl; alpha: Node<'float'> } {
  const d = normalWorldGeometry
  // max() guards the divide: below the horizon the projection would blow
  // through 0 → NaN, and NaN survives a mix-by-zero on the GPU.
  const planar = d.xz.div(d.y.max(0.06).add(0.08))
  const drift = time.mul(u.windSpeed).mul(0.006)
  const p = planar.mul(0.3).add(vec2(drift, drift.mul(0.35)))
  const warp = mx_noise_float(vec3(p.mul(0.5), 7.7)).mul(0.55)
  const n = mx_fractal_noise_float(vec3(p.add(warp), time.mul(0.005)), 4, 2, 0.55)
  // cover 0 → threshold above the noise ceiling (empty sky); cover 1 →
  // most of the field over the line (overcast).
  const thresh = u.cloudCover.mul(-0.55).add(0.62)
  const shape = n.smoothstep(thresh, thresh.add(0.38))
  const core = n.smoothstep(thresh.add(0.25), thresh.add(0.75))
  const shaded = asVec3(u.cloudTint).mul(vec3(0.83, 0.87, 0.94)) // cool flat underside
  const sunward = d.dot(u.sunDir).max(0).pow(3).mul(0.25)
  const col = mix(u.cloudTint, shaded, core.mul(0.75)).add(asVec3(u.sunColor).mul(sunward))
  const alpha = shape.mul(d.y.smoothstep(0.02, 0.16)).mul(0.92)
  return { col, alpha }
}

/** A built sky: assign `node` to `scene.backgroundNode`, keep `uniforms`
 *  to animate it later. */
export interface Sky {
  node: Vec3Tsl
  uniforms: SkyUniforms
  resolved: ResolvedSky
}

/** The stock composition: gradient + sun, clouds mixed over both (a dense
 *  cloud dims the disc to an 8% glow-through — sun behind cloud for free),
 *  plus a whisper of directional grain to break gradient banding. */
export function makeSky(palette?: SkyPalette): Sky {
  const resolved = resolveSky(palette)
  const uniforms = makeSkyUniforms(resolved)
  const clouds = cloudsNode(uniforms)
  const base = skyGradientNode(uniforms).add(sunNode(uniforms, resolved.sunSize))
  const grain = mx_noise_float(normalWorldGeometry.mul(340)).mul(0.0035)
  const node = mix(base, clouds.col, clouds.alpha).add(grain)
  return { node, uniforms, resolved }
}
