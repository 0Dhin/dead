import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import type { Node, UniformNode } from 'three/webgpu'
import {
  cameraPosition,
  color,
  exp,
  float,
  hash,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  positionWorld,
  reflect,
  screenUV,
  smoothstep,
  uniform,
  vec2,
  vec3,
  viewportSafeUV,
  viewportTexture,
} from 'three/tsl'
import type { SkyUniforms, View } from '@schizo/client'
import { bodyIdOf, geomHalfExtents, type SimWorld } from '@schizo/engine'
import { poolsOf, waterLevelAt, type TerrainStamp } from '../terrain/kit'
import { cloudShade, makeHeightSampler, type TerrainView } from './terrain.view'
import { pressAt, type PressField } from './press.view'
import { rippleAt, type RippleField } from './ripple.view'
import type { Quality } from './quality.view'
import { asFloat, asVec3 } from './tsl.view'

/**
 * THE WATER, DRAWN (ADR 0105) — one flat sheet per pool at the recipe's own
 * level, shaded the way Breath of the Wild shades a lake.
 *
 * ── What the look is made of ──
 *
 * BotW's water is not a simulation; it is a handful of painterly claims that
 * happen to be physically shaped, and each of them is one term here:
 *
 *   · DEPTH IS COLOUR. A shallow shelf is nearly clear and teal, the middle
 *     is a saturated blue you cannot see into. The depth is VERTICAL and
 *     comes from the ground's own height texture (`makeHeightSampler`, the
 *     grass's four texels), not from the depth buffer — which cannot be
 *     read under MSAA mid-pass and would make the shoreline crawl with the
 *     camera anyway. `absorb = 1 − e^(−depth·k)` drives colour and alpha.
 *   · THE SKY IS IN IT. A fresnel-weighted reflection of the dome — the
 *     mood's zenith/sky/horizon at the reflected direction, leaning into the
 *     fog's own colour near the horizon because the far shore is in the mist
 *     — plus the luminary's GLINT along the reflection lobe and SPARKLES: a
 *     thresholded fine noise that only lives inside that lobe and twinkles.
 *     No planar render of the scene: the mist ends the world at 40 m, and
 *     the cost would buy fog reflected in fog.
 *   · THE SURFACE MOVES A LITTLE. Two 3D noises (time is the third axis, so
 *     they churn rather than slide) differentiated into a normal; a fine
 *     jitter joins them when it rains. Flat mesh — a lake has no swell.
 *   · FOAM SAYS WHERE THE EDGE IS. A band where the water is shallower than
 *     `FOAM_DEPTH`, broken by noise and crossed by slow inward lines; a RING
 *     hugging any body in the water, read off the press field's own gradient
 *     (its stamp falls off at the body's edge, which is where the churn is);
 *     and a streaky trail behind it from the press the body left, decaying
 *     with it. The rings that run out from a body are not painted at all —
 *     they are WAVES, from `ripple.view.ts`, read as a normal.
 *   · THE BED IS SEEN THROUGH IT. The scene is copied once when the first
 *     sheet draws (`viewportTexture` — the pass is resolved and restarted
 *     round the copy, which is why MSAA is no obstacle here where it is for
 *     depth) and sampled through the rippled normal, so legs and stones bend
 *     under the surface and the deep absorbs them. On the tier that skips it
 *     the sheet blends by alpha instead.
 *   · LIGHT ON THE BED. Caustics in the shallows: two ridged noises multiplied,
 *     fading with depth, in the key's colour, only by day.
 *   · RAIN. Rings from hashed cells, expanding and fading, when the mood
 *     falls.
 *
 * Alpha-blended over the opaque scene with depth WRITTEN, so the mist and
 * the depth of field read the surface's own distance and a wader's legs show
 * through the shallows. Double-sided: from underneath the same graph runs
 * with the view inverted, which lands on total reflection — Snell's window
 * for free.
 *
 * ── What moves in it ──
 *
 * Spray and sound are WORLD-owned, like the press field: every frame the
 * root bodies near the camera are tested against the water level, a body
 * moving at the surface throws spray at a rate set by its speed, a body
 * arriving from above at speed throws a burst and a plop. No per-def
 * wiring: the pawn, a walker, a truck and a tumbling doll all splash by the
 * same rule.
 */

// ---------------------------------------------------------------------------
// Tunables — the look
// ---------------------------------------------------------------------------

/** The two colours depth mixes between: a warm teal seen over the shelf, a
 *  saturated cerulean over the middle. Both lean toward the sky's own colour
 *  in the graph, so a red moon reddens the lake. */
const SHALLOW = 0x5fb8b0
const DEEP = 0x1f5d9c
/** Absorption per metre of depth: 0.35 m of shelf keeps 70% of what is
 *  under it, 2.5 m keeps a tenth. */
const ABSORB = 0.95
/** Alpha at the waterline and in the deep. The shelf never goes fully clear
 *  — glass-clear water reads as no water. */
const ALPHA_SHALLOW = 0.3
const ALPHA_DEEP = 0.94
/** How much of the reflected sky the surface takes at grazing angles, and
 *  the base reflectance head-on. 0.04 is water; the cap keeps a lake from
 *  becoming a mirror the moment you look across it. */
const F0 = 0.04
const REFLECT_MAX = 0.62
/** The far reflection leans into the fog's colour below this reflected
 *  elevation — the far bank is in the mist. */
const REFLECT_MIST_Y = 0.32
/** How far the reflected sky is TINTED by the water's own body colour. A
 *  pale noon sky mirrored straight reads as milk at a grazing angle; BotW's
 *  lakes stay blue from every angle because the mirror is coloured glass. */
const REFLECT_TINT = 0.45
/** The luminary's glint: a tight lobe, and how bright — past the bloom
 *  threshold on purpose, the one thing on the surface meant to bloom. */
const GLINT_POW = 260
const GLINT_AMP = 2.4
/** Sparkles: the noise's scale in 1/m, its threshold, how bright, and how
 *  wide a lobe about the glint they live in. */
const SPARKLE_M = 0.06
const SPARKLE_FROM = 0.64
const SPARKLE_AMP = 2.6
const SPARKLE_LOBE = 6
const SPARKLE_RATE = 0.9
/** Ripples: two layers, metres per feature and how fast they churn, and the
 *  slope they put on the normal. Small: BotW's lakes barely move. */
const RIPPLE_M = 2.6
const RIPPLE_RATE = 0.16
const RIPPLE_FINE_M = 0.75
const RIPPLE_FINE_RATE = 0.4
const RIPPLE_SLOPE = 0.075
/** The gradient step (m) the normal is differenced over. */
const RIPPLE_EPS = 0.12
/** Foam: the depth the shore band reaches to, the noise that breaks it, and
 *  the inward lines crossing it. */
const FOAM_DEPTH = 0.16
const FOAM_M = 1.1
const FOAM_FROM = 0.42
const FOAM_LINES = 3
const FOAM_LINE_RATE = 0.35
const FOAM = 0xf2f8fa
/**
 * The wake. The press field's stamp is a plateau that falls to nothing at
 * the body's edge plus a stride (`press.view.ts`, `PLATEAU`), so its
 * GRADIENT peaks in a ring round the body — `RING_GRAD` is the 1/m it takes
 * to count, and the inner half of that falloff (press above `RING_PRESS`)
 * is the ring that hugs the body. The trail is the press it left behind,
 * streaked by a noise so it reads as churn rather than a painted disc.
 * The ripple field's steepness adds a whitening on the crests near a body.
 */
const RING_GRAD = 1.3
const RING_PRESS = 0.4
const RING_AMP = 0.85
const TRAIL_FROM = 0.12
const TRAIL_FULL = 0.6
const TRAIL_AMP = 0.55
const TRAIL_M = 0.9
const CREST_FROM = 0.012
const CREST_FULL = 0.035
const CREST_AMP = 0.35
/** How hard the ripple field's gradient bends the surface normal — the
 *  sim's heights are small on purpose. */
const RIPPLE_GAIN = 2.2
/** Refraction: screen-space offset per unit of normal tilt at one metre,
 *  fading in over the first hand of depth so the shore is never pulled. */
const REFRACT_K = 0.22
const REFRACT_DEPTH_IN = 0.35
/** What the bed loses on the way up through the shelf — a warm teal cast. */
const SEEN_TINT = 0x8fd6cc
/** Caustics: the cells' scale, their rate, how bright on the bed. */
const CAUSTIC_M = 1.7
const CAUSTIC_RATE = 0.45
const CAUSTIC_AMP = 0.28
/** Rain rings: cells per metre, how fast a ring runs out, how bright. */
const RAIN_CELLS = 1.6
const RAIN_RATE = 1.8
const RAIN_AMP = 0.9
/** m the surface sheet reaches past a pool's stamp — the basin is dug a
 *  bank higher than the water at the edge, so nothing past it shows. */
const SHEET_MARGIN = 2

// ---------------------------------------------------------------------------
// Tunables — what moves
// ---------------------------------------------------------------------------

/** Spray: the pool, the rate per m/s of a body moving at the surface, the
 *  burst on entry, and the sprite's life and size. */
const SPRAY_POOL = 96
const SPRAY_PER_MS = 9
const SPRAY_MAX_RATE = 40
const SPRAY_BURST = 26
const SPRAY_LIFE = 0.55
const SPRAY_SIZE = 0.16
const SPRAY_GRAVITY = 9
const SPRAY_TINT = 0xe6f4fb
/** m/s DOWN a body must arrive at to be a plunge rather than a wade-in. */
const PLUNGE_VY = 2.2
/** Bodies further than this from the camera never splash (m). */
const SPRAY_RANGE = 45
/** m over the surface a body's bottom may sit and still count as in it. */
const SURFACE_SLACK = 0.12
/** The swish: a wading body's periodic wet noise, seconds apart at pace. */
const SWISH_PERIOD = 0.42
const SWISH_MIN_SPEED = 1.3

// ---------------------------------------------------------------------------
// The surface's graph
// ---------------------------------------------------------------------------

export interface Water {
  /** Once per frame, after the press field: bind, drive time, spray, sound. */
  update(view: View, world: SimWorld, dt: number): void
  setTier(q: Quality): void
  setWind(speed: number): void
  /** The mood's precipitation, 0…1 — rain rings and a rougher surface. */
  readonly fall: UniformNode<'float', number>
  /** 0 above every surface … 1 with the camera under one. The environment
   *  reads it to drown the air. */
  readonly submerged: number
}

/** A 64² radial alpha for the spray sprites — soft, no mipmaps (a distant
 *  sprite averaged to a block is `puff.ts`'s lesson), and sample math rather
 *  than a canvas so the graph builds with no document in sight. */
function sprayTexture(): THREE.DataTexture {
  const N = 64
  const data = new Uint8Array(N * N * 4)
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (x + 0.5) / N - 0.5
      const dy = (y + 0.5) / N - 0.5
      const r = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 2)
      const a = r < 0.45 ? 1 - (r / 0.45) * 0.3 : 0.7 * (1 - (r - 0.45) / 0.55)
      const k = (y * N + x) * 4
      data[k] = data[k + 1] = data[k + 2] = 255
      data[k + 3] = Math.round(Math.max(0, a) * 255)
    }
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType)
  t.generateMipmaps = false
  t.minFilter = THREE.LinearFilter
  t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** The dome at a direction — `skyGradientNode`'s shape, on a direction of
 *  our choosing rather than the fragment's own. */
const skyAt = (u: SkyUniforms, d: Node<'vec3'>) => {
  const up = d.y.max(0)
  const down = d.y.negate().max(0)
  const above = mix(mix(asVec3(u.horizon), asVec3(u.sky), smoothstep(0.02, 0.24, up)), asVec3(u.zenith), smoothstep(0.22, 0.72, up))
  const below = mix(asVec3(u.horizon), asVec3(u.ground), smoothstep(0.02, 0.38, down))
  return asVec3(mix(below, above, smoothstep(-0.02, 0.02, d.y)))
}

export function makeWater(
  view: View,
  terrain: TerrainView,
  press: PressField,
  ripple: RippleField,
  sky: SkyUniforms,
  fogColor: UniformNode<'color', THREE.Color>,
): Water {
  const look = terrain.look
  const heightAt = makeHeightSampler(terrain)
  const uTier = uniform(1)
  const uRefract = uniform(1)
  const uTime = uniform(0)
  const uWind = uniform(1)
  const fall = uniform(0)
  // The scene, copied for the refraction: the pass's own type, or the copy
  // is refused for a format mismatch (the WebGPU backend copies texel for
  // texel and says so on the console).
  const seenTex = new THREE.FramebufferTexture(1, 1)
  seenTex.type = THREE.HalfFloatType
  seenTex.format = THREE.RGBAFormat
  seenTex.minFilter = THREE.LinearFilter
  seenTex.magFilter = THREE.LinearFilter
  seenTex.generateMipmaps = false

  // --- the ripple height and its normal
  const rippleH = (xz: Node<'vec2'>) => {
    const broad = mx_noise_float(vec3(xz.mul(1 / RIPPLE_M), uTime.mul(RIPPLE_RATE).mul(uWind.mul(0.5).add(0.5))))
    const fine = mx_noise_float(vec3(xz.mul(1 / RIPPLE_FINE_M).add(vec2(7.3, 2.1)), uTime.mul(RIPPLE_FINE_RATE)))
    const rain = mx_noise_float(vec3(xz.mul(1 / 0.3), uTime.mul(3.5))).mul(fall).mul(0.5)
    return asFloat(broad.add(fine.mul(0.45).mul(uTier)).add(rain))
  }
  const rippleNormal = (xz: Node<'vec2'>) => {
    const e = RIPPLE_EPS
    const dx = rippleH(xz.add(vec2(e, 0))).sub(rippleH(xz.sub(vec2(e, 0))))
    const dz = rippleH(xz.add(vec2(0, e))).sub(rippleH(xz.sub(vec2(0, e))))
    const k = RIPPLE_SLOPE / (2 * e)
    return asVec3(vec3(dx.mul(-k), 1, dz.mul(-k)).normalize())
  }

  // --- foam at the shore: a band by depth, broken by noise, crossed by lines
  //     that run inward slower than the eye expects
  const shoreFoam = (xz: Node<'vec2'>, depth: Node<'float'>) => {
    const band = asFloat(float(1).sub(smoothstep(float(0), float(FOAM_DEPTH), depth)))
    const n = asFloat(mx_fractal_noise_float(vec3(xz.mul(1 / FOAM_M), uTime.mul(0.25)), 2, 2, 0.5)).mul(0.5).add(0.5)
    const lines = asFloat(depth.mul(1 / FOAM_DEPTH).mul(FOAM_LINES).sub(uTime.mul(FOAM_LINE_RATE)).fract())
    const line = smoothstep(0.55, 0.75, lines).mul(float(1).sub(smoothstep(0.75, 0.95, lines)))
    const broken = smoothstep(float(FOAM_FROM), float(FOAM_FROM + 0.28), n.mul(band))
    return asFloat(broken.max(line.mul(band).mul(smoothstep(0.35, 0.6, n))))
  }

  // --- the wake: a ring at the body, a streaked trail behind it, and a
  //     whitening on the ripple field's steepest crests
  const wakeFoam = (xz: Node<'vec2'>, ripH: Node<'float'>) => {
    const pr = pressAt(press, xz)
    const grad = asFloat(pr.gb.length())
    const ring = smoothstep(float(RING_GRAD * 0.6), float(RING_GRAD), grad).mul(smoothstep(float(RING_PRESS), float(RING_PRESS + 0.3), asFloat(pr.r)))
    const streak = asFloat(mx_fractal_noise_float(vec3(xz.mul(1 / TRAIL_M), uTime.mul(0.8)), 2, 2, 0.5)).mul(0.5).add(0.5)
    // The trail is the press a body LEFT — its plateau, where it still
    // stands, is the body's own and stays clear. Under a resting swimmer
    // nothing foams but the ring.
    const left = float(1).sub(smoothstep(float(RING_PRESS), float(RING_PRESS + 0.3), asFloat(pr.r)))
    const trail = smoothstep(float(TRAIL_FROM), float(TRAIL_FULL), asFloat(pr.r)).mul(left).mul(smoothstep(0.42, 0.7, streak))
    const crest = smoothstep(float(CREST_FROM), float(CREST_FULL), ripH.abs())
    return asFloat(ring.mul(RING_AMP).max(trail.mul(TRAIL_AMP)).max(crest.mul(CREST_AMP)))
  }

  // --- caustics: two ridged noises, the bed lit through the shallows
  const caustics = (xz: Node<'vec2'>) => {
    const a = float(1).sub(mx_noise_float(vec3(xz.mul(1 / CAUSTIC_M), uTime.mul(CAUSTIC_RATE))).abs())
    const b = float(1).sub(mx_noise_float(vec3(xz.mul(1 / CAUSTIC_M).add(vec2(3.7, 8.1)), uTime.mul(CAUSTIC_RATE).add(5))).abs())
    return asFloat(a.mul(b).pow(3))
  }

  // --- rain rings: one per cell, expanding and dying, on a hashed clock
  const rainRings = (xz: Node<'vec2'>) => {
    const cell = xz.mul(RAIN_CELLS)
    const id = cell.floor()
    const seed = asFloat(hash(id.x.add(id.y.mul(311)).add(17)))
    const seed2 = asFloat(hash(id.x.mul(7).add(id.y.mul(131)).add(3)))
    const centre = vec2(seed, seed2).mul(0.5).add(0.25)
    const d = cell.fract().sub(centre).length()
    const age = asFloat(uTime.mul(RAIN_RATE).add(seed.mul(9)).fract())
    const r = age.mul(0.45)
    const ring = smoothstep(0.045, 0, d.sub(r).abs()).mul(float(1).sub(age))
    return asFloat(ring.mul(fall).mul(RAIN_AMP))
  }

  // ── the material ──
  const material = new MeshBasicNodeMaterial()
  material.transparent = true
  material.depthWrite = true
  material.side = THREE.DoubleSide
  {
    const p = positionWorld
    const xz = p.xz
    const g = heightAt(xz)
    const depth = asFloat(p.y.sub(g.h).max(0))
    // The surface normal: the painterly ripple layers, bent by the wave
    // field's gradient where something has moved the water.
    const rip = rippleAt(ripple, xz)
    const N0 = rippleNormal(xz)
    // Clamped: a wave the sim has let run away must not fold the normal over.
    const N = asVec3(N0.add(vec3(asFloat(rip.b).mul(-RIPPLE_GAIN).clamp(-0.35, 0.35), 0, asFloat(rip.a).mul(-RIPPLE_GAIN).clamp(-0.35, 0.35))).normalize())
    const toCam = cameraPosition.sub(p)
    const dist = asFloat(toCam.length())
    const V = asVec3(toCam.div(dist.max(1e-3)))
    const NdotV = asFloat(N.dot(V).max(0))
    const fresnel = asFloat(float(F0).add(float(1 - F0).mul(float(1).sub(NdotV).pow(5))))
    const R = asVec3(reflect(V.negate(), N))
    const sun = look.sunDir
    // The sky in the water, leaning into the mist near the horizon.
    const dome = skyAt(sky, R)
    const misty = asFloat(float(1).sub(smoothstep(float(0), float(REFLECT_MIST_Y), R.y.abs())))
    const mirror = asVec3(mix(dome, asVec3(fogColor), misty))
    // The luminary's glint and the sparkles inside its lobe.
    const lobe = asFloat(R.dot(sun).max(0))
    const glint = asVec3(sky.sunColor).mul(lobe.pow(GLINT_POW).mul(GLINT_AMP))
    const sparkleN = asFloat(mx_noise_float(vec3(xz.mul(1 / SPARKLE_M), uTime.mul(SPARKLE_RATE))))
    const sparkle = asVec3(sky.sunColor).mul(
      smoothstep(float(SPARKLE_FROM), float(SPARKLE_FROM + 0.14), sparkleN)
        .mul(lobe.pow(SPARKLE_LOBE))
        .mul(SPARKLE_AMP)
        .mul(uTier),
    )
    // The body: depth to colour, both ends leaning into the sky's own hue.
    const absorb = asFloat(float(1).sub(exp(depth.mul(-ABSORB))))
    const shallow = asVec3(mix(color(SHALLOW), asVec3(sky.horizon), 0.22))
    const deep = asVec3(mix(color(DEEP), asVec3(sky.sky), 0.3))
    const bodyBlend = asVec3(mix(shallow, deep, absorb))
    // …or the SCENE seen through the surface, bent by the normal and absorbed
    // toward the deep — the refraction path. The offset fades in over the
    // first hand of depth so a shoreline never drags the bank with it.
    const bend = asFloat(smoothstep(float(0), float(REFRACT_DEPTH_IN), depth)).mul(REFRACT_K).div(dist.max(1))
    const seenUV = viewportSafeUV(screenUV.add(N.xz.mul(bend)))
    const scene = asVec3(viewportTexture(seenUV, null, seenTex).rgb)
    const through = asVec3(mix(scene.mul(color(SEEN_TINT)), deep, absorb))
    const body = asVec3(mix(bodyBlend, through, uRefract))
    // The mirror, through the body's colour: the deep's hue at unit value.
    const glass = asVec3(deep.div(deep.r.max(deep.g).max(deep.b).max(1e-3)))
    const reflection = asVec3(mix(mirror, mirror.mul(glass), REFLECT_TINT))
    // Light on the bed, through the shelf, by day.
    const seen = asFloat(float(1).sub(absorb))
    const caustic = asVec3(look.keyColor).mul(caustics(xz).mul(seen.mul(seen)).mul(look.day).mul(CAUSTIC_AMP).mul(uTier))
    // Foam: the shore, the wakes, the rain.
    const foam = asFloat(shoreFoam(xz, depth).max(wakeFoam(xz, asFloat(rip.r)).mul(uTier)).max(rainRings(xz)).clamp(0, 1))
    const foamCol = asVec3(mix(color(FOAM), asVec3(look.keyColor), 0.25))
    // Compose: body under a fresnel-weighted sky, the glint over it, foam
    // over everything, the clouds' shade over all of it.
    const lit = asVec3(mix(body.add(caustic), reflection, fresnel.mul(REFLECT_MAX)))
    const surface = asVec3(mix(lit.add(glint).add(sparkle), foamCol, foam))
    ;(material as unknown as { colorNode: unknown }).colorNode = surface.mul(cloudShade(look, xz))
    // Opaque when the scene is composited through the surface; a blend when
    // it is not.
    const alphaBlend = asFloat(mix(float(ALPHA_SHALLOW), float(ALPHA_DEEP), absorb).max(foam.mul(0.95)))
    ;(material as unknown as { opacityNode: unknown }).opacityNode = mix(alphaBlend, float(1), uRefract)
  }

  // ── the sheets ──
  const sheets = new Map<string, THREE.Mesh>()
  let boundRecipe: unknown = null
  const rebuild = (): void => {
    for (const m of sheets.values()) {
      view.scene.remove(m)
      m.geometry.dispose()
    }
    sheets.clear()
    const recipe = terrain.recipe
    if (!recipe) return
    for (const s of poolsOf(recipe)) {
      const rx = (s.shape === 'disc' ? (s.r ?? 0) : (s.hx ?? 0)) + SHEET_MARGIN
      const rz = (s.shape === 'disc' ? (s.r ?? 0) : (s.hz ?? 0)) + SHEET_MARGIN
      const geometry = new THREE.PlaneGeometry(rx * 2, rz * 2, 4, 4)
      geometry.rotateX(-Math.PI / 2)
      const mesh = new THREE.Mesh(geometry, material)
      mesh.position.set(s.x, s.h, s.z)
      mesh.matrixAutoUpdate = false
      mesh.updateMatrix()
      // A far sheet's bounding sphere is the disc's, which is what the frustum
      // wants; shadows: a sheet casts none and would take the shadow pass's
      // fill for nothing.
      mesh.castShadow = false
      mesh.receiveShadow = false
      view.scene.add(mesh)
      sheets.set(`${s.x},${s.z},${s.h}`, mesh)
    }
  }

  // ── spray ──
  const sprayTex = sprayTexture()
  const sprayMat = new THREE.SpriteMaterial({ map: sprayTex, color: SPRAY_TINT, transparent: true, opacity: 0.85, depthWrite: false })
  const spray: Array<{ s: THREE.Sprite; vel: THREE.Vector3; t: number }> = []
  for (let i = 0; i < SPRAY_POOL; i++) {
    const s = new THREE.Sprite(sprayMat)
    s.visible = false
    view.scene.add(s)
    spray.push({ s, vel: new THREE.Vector3(), t: SPRAY_LIFE })
  }
  let sprayNext = 0
  const emit = (x: number, y: number, z: number, vx: number, vz: number, up: number, spread: number): void => {
    const p = spray[sprayNext]!
    sprayNext = (sprayNext + 1) % SPRAY_POOL
    p.s.position.set(x + (Math.random() - 0.5) * spread, y, z + (Math.random() - 0.5) * spread)
    p.s.scale.setScalar(SPRAY_SIZE * (0.7 + Math.random() * 0.6))
    p.s.visible = true
    p.vel.set(vx * 0.4 + (Math.random() - 0.5) * 1.6, up * (0.6 + Math.random() * 0.8), vz * 0.4 + (Math.random() - 0.5) * 1.6)
    p.t = 0
  }

  // ── sound ──
  let listener: THREE.AudioListener | null = null
  const voices: Array<{ holder: THREE.Group; sound: THREE.PositionalAudio }> = []
  let plop: AudioBuffer | null = null
  let swish: AudioBuffer | null = null
  const findListener = (): THREE.AudioListener | null => {
    if (listener) return listener
    for (const child of view.camera.children) if (child instanceof THREE.AudioListener) listener = child
    return listener
  }
  /** A plop: a partial falling in pitch under a wet hiss; a swish: the hiss alone, longer. */
  const synth = (l: THREE.AudioListener, kind: 'plop' | 'swish'): AudioBuffer => {
    const ctx = l.context
    const dur = kind === 'plop' ? 0.26 : 0.32
    const n = Math.floor(ctx.sampleRate * dur)
    const buf = ctx.createBuffer(1, n, ctx.sampleRate)
    const d = buf.getChannelData(0)
    let lp = 0
    for (let i = 0; i < n; i++) {
      const t = i / ctx.sampleRate
      const w = Math.random() * 2 - 1
      lp += (w - lp) * (kind === 'plop' ? 0.16 : 0.24)
      d[i] = kind === 'plop'
        ? Math.sin(2 * Math.PI * (300 - 800 * t) * t) * 0.5 * Math.exp(-t * 30) + lp * 1.3 * Math.exp(-t * 12)
        : lp * 1.1 * Math.sin(Math.PI * Math.min(1, t / dur)) * Math.exp(-t * 5)
    }
    return buf
  }
  const play = (kind: 'plop' | 'swish', x: number, y: number, z: number, volume: number): void => {
    const l = findListener()
    if (!l) return
    if (!plop) plop = synth(l, 'plop')
    if (!swish) swish = synth(l, 'swish')
    let v = voices.find((s) => !s.sound.isPlaying)
    if (!v && voices.length >= 6) return
    if (!v) {
      const holder = new THREE.Group()
      view.scene.add(holder)
      const sound = new THREE.PositionalAudio(l)
      sound.setRefDistance(4)
      holder.add(sound)
      v = { holder, sound }
      voices.push(v)
    }
    v.holder.position.set(x, y, z)
    v.sound.setBuffer(kind === 'plop' ? plop : swish)
    v.sound.setVolume(volume)
    v.sound.play()
  }

  /** Per-body memory: was it in the water last frame, and the swish clock. */
  const wet = new Map<number, { in: boolean; swish: number }>()
  let submerged = 0

  const api: Water = {
    fall,
    get submerged() {
      return submerged
    },
    setTier(q) {
      uTier.value = q.water
      // The copy is the one cost that is not per water pixel; the cheap tier
      // blends instead.
      uRefract.value = q.water > 0 ? 1 : 0
    },
    setWind(speed) {
      uWind.value = speed
    },
    update(v, world, dt) {
      if (terrain.recipe !== boundRecipe) {
        boundRecipe = terrain.recipe
        rebuild()
      }
      uTime.value += dt
      const recipe = terrain.recipe
      const cam = v.camera.position
      // The camera under a surface: a soft edge over a hand's width, so the
      // air changes over a few frames rather than flicking at the waterline.
      const camLevel = recipe ? waterLevelAt(recipe, cam.x, cam.z) : -Infinity
      submerged = camLevel === -Infinity ? 0 : Math.min(1, Math.max(0, (camLevel - cam.y) / 0.15 + 0.5))

      // Spray and sound off the bodies at the surface.
      if (recipe && sheets.size > 0) {
        for (const ent of world.entities.values()) {
          const rec = world.bodies.get(bodyIdOf(ent.id, 0))
          if (!rec || rec.fixed || rec.sensor || rec.ghosted) continue
          const dx = rec.currPos[0] - cam.x
          const dz = rec.currPos[2] - cam.z
          if (dx * dx + dz * dz > SPRAY_RANGE * SPRAY_RANGE) continue
          const top = waterLevelAt(recipe, rec.currPos[0], rec.currPos[2])
          let mem = wet.get(rec.id)
          if (!mem) {
            mem = { in: false, swish: 0 }
            wet.set(rec.id, mem)
          }
          if (top === -Infinity) {
            mem.in = false
            continue
          }
          const he = geomHalfExtents(rec.geom)
          const bottom = rec.currPos[1] - he[1]
          const inWater = bottom < top + SURFACE_SLACK && rec.currPos[1] + he[1] > top - 0.5
          const vx = (rec.currPos[0] - rec.prevPos[0]) * 60
          const vy = (rec.currPos[1] - rec.prevPos[1]) * 60
          const vz = (rec.currPos[2] - rec.prevPos[2]) * 60
          const speed = Math.sqrt(vx * vx + vz * vz)
          const r = Math.max(he[0], he[2])
          if (inWater && !mem.in) {
            // Arrived. A plunge throws a burst and plops; a wade-in whispers.
            const plunge = vy < -PLUNGE_VY
            const n = plunge ? SPRAY_BURST : 6
            for (let k = 0; k < n; k++) emit(rec.currPos[0], top + 0.05, rec.currPos[2], vx, vz, plunge ? 3.5 : 1.4, r * 2)
            play(plunge ? 'plop' : 'swish', rec.currPos[0], top, rec.currPos[2], plunge ? 0.8 : 0.35)
            mem.swish = 0
          } else if (inWater && speed > 0.6 && rec.currPos[1] + he[1] > top) {
            // Moving at the surface: spray by speed, a swish now and then.
            const rate = Math.min(SPRAY_MAX_RATE, speed * SPRAY_PER_MS)
            let count = rate * dt
            while (count > 0) {
              if (Math.random() < count) emit(rec.currPos[0] - vx * 0.05, top + 0.03, rec.currPos[2] - vz * 0.05, vx, vz, 1.2 + speed * 0.25, r * 1.6)
              count -= 1
            }
            mem.swish += dt
            if (speed > SWISH_MIN_SPEED && mem.swish > SWISH_PERIOD) {
              mem.swish = 0
              play('swish', rec.currPos[0], top, rec.currPos[2], Math.min(0.5, 0.15 + speed * 0.06))
            }
          }
          mem.in = inWater
        }
      }
      // The spray itself.
      for (const p of spray) {
        if (p.t >= SPRAY_LIFE) continue
        p.t += dt
        if (p.t >= SPRAY_LIFE) {
          p.s.visible = false
          continue
        }
        p.vel.y -= SPRAY_GRAVITY * dt
        p.s.position.addScaledVector(p.vel, dt)
        const life = p.t / SPRAY_LIFE
        p.s.scale.setScalar(SPRAY_SIZE * (0.7 + life * 1.1))
        p.s.material.opacity = 0.85 * (1 - life)
      }
    },
  }
  return api
}

/** Exported for the test that pins the recipe's pools against the sheets. */
export const sheetKeyOf = (s: TerrainStamp): string => `${s.x},${s.z},${s.h}`
