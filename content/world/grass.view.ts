import * as THREE from 'three'
import {
  attribute,
  cameraPosition,
  color,
  float,
  fract,
  instanceIndex,
  int,
  ivec2,
  mix,
  mx_fractal_noise_float,
  positionWorld,
  smoothstep,
  texture,
  transformNormalToView,
  uniform,
  varying,
  vec2,
  vec3,
} from 'three/tsl'
import type { Node } from 'three/webgpu'
import type { View } from '@schizo/client'
import { makeCelMaterial } from '@schizo/client/materials'
import { cloudShade, dryField, grassOnSlope, groundAlbedo, pavedWeight, type TerrainView } from './terrain.view'
import type { PressField } from './press.view'
import type { Quality } from './quality.view'
import { asFloat, asVec3 } from './tsl.view'

/**
 * THE GRASS (ADR 0094) — a field of blades that is nowhere in the sim and
 * costs the CPU three uniform writes a frame.
 *
 * ── The dust's trick, planted ──
 *
 * `dust.view.ts` draws motes as a lattice folded around the camera; a blade
 * is the same idea with the fold done in LATTICE INDICES. Instance `i` of a
 * tier owns cell `(i mod W, i div W)` of a W×W window whose corner is the
 * camera's own cell, and everything about the blade — its jitter, height,
 * lean, whether it exists — is a hash of the ABSOLUTE cell it stands in.
 * Walk one cell east and every instance takes over its eastern neighbour's
 * hash: the field does not move, the window over it does. No state, no
 * churn, a constant count whatever the world's size.
 *
 * A blade plants itself on the terrain's height texture (four exact texels,
 * bilinear in the shader) and takes the TERRAIN's normal as its own —
 * Breath of the Wild's grass and Ghost of Tsushima's both light blades with
 * the ground's normal, which is what makes a field read as one surface under
 * the cel bands rather than as ten thousand cards.
 *
 * ── What breaks the uniformity (ported from the snake's meadow) ──
 *
 * Tufts: a sum of three sine waves over the ground raises height and density
 * into clumps, and blades on a clump's flank splay outward down the field's
 * analytic gradient, so a tuft reads as a 3-D clump rather than a spike.
 * Height zones: a 120 m noise makes tall meadows and cropped ground. Straw:
 * the ground's own dry field bleaches whole swathes gold; a 6 m hue field
 * swings clumps warm and cool. Flowers: a third tier of short, wide blades
 * with a petal-coloured head, in patches.
 *
 * Wind is a slow fractal field on the world's `windPhase` plus a fast
 * flutter, swelled by a gust; a travelling one-way LEAN bows the field over
 * and lets it spring back. Bodies press it flat through the press field
 * (`press.view.ts`) — one tap — so a trail stays down behind a walker.
 *
 * Light: the blade glows a warm green where the eye looks toward the sun
 * THROUGH it (back-scatter, tip-weighted, day-gated), with a sun sheen on
 * the tips that brightens as a gust bows them into the light.
 */

interface Tier {
  /** Cells per side of the window, metres per cell. */
  w: number
  spacing: number
  segments: number
  /** Blade share at quality 1, before the ground's own mask. */
  density: number
  /** Alive between these radii (m), fading over `fade` at each end. */
  rIn: number
  rOut: number
  fade: number
  /** Flowers: short and wide, petal-headed, in patches. */
  flower?: boolean
}

/** Near: dense, many-segment blades. Mid: sparser, three-segment blades out
 *  to where the froxel air ends and the ground colour carries on alone.
 *  Flowers: near only. Fades overlap so no ring shows a seam. */
const TIERS: Tier[] = [
  { w: 120, spacing: 0.36, segments: 7, density: 1, rIn: 0, rOut: 20, fade: 4 },
  { w: 132, spacing: 0.86, segments: 3, density: 0.85, rIn: 16, rOut: 54, fade: 8 },
  { w: 88, spacing: 0.5, segments: 2, density: 0.16, rIn: 0, rOut: 21, fade: 5, flower: true },
]

/** Blade size (m): height range per blade, half-width at the root. */
const HEIGHT_MIN = 0.36
const HEIGHT_MAX = 0.8
const WIDTH = 0.05
/** Height zones: the 120 m field's tall meadows and cropped ground. */
const ZONE_M = 120
const ZONE_LO = 0.55
const ZONE_HI = 1.55
/** Tufts: T = Σ amp·sin(p·k), k in 1/m — wavelengths of ~12, 9 and 7 m.
 *  ONE definition, used for the height, the density and the splay. */
const TUFT_WAVES: Array<{ amp: number; kx: number; kz: number }> = [
  { amp: 0.5, kx: 0.5, kz: 0.37 },
  { amp: 0.3, kx: -0.43, kz: 0.61 },
  { amp: 0.2, kx: 0.58, kz: 0.34 },
]
/** + height at a clump's crown; density in the gaps; outward tip splay on a
 *  flank (m). */
const TUFT_HEIGHT = 0.45
const TUFT_GAP_DENSITY = 0.45
const TUFT_SPLAY = 0.16
/** A blade's own forward arc at the tip (m) and how tip-heavy it is. */
const CURVE = 0.12
const CURVE_POW = 1.8
/** Wind: the slow field's tip travel (m), spatial scale (1/m) and drift on
 *  the wind phase; the flutter's amplitude, wavelength and speed; the gust
 *  swell's speed and wavelength; the one-way lean's amplitude, its front's
 *  speed and wavelength, and how peaky it is (higher = rarer, harder). */
const WIND_AMP = 0.16
const WIND_SCALE = 0.045
const WIND_DRIFT = 0.9
const FLUTTER_AMP = 0.05
const FLUTTER_K = 0.9
const FLUTTER_SPEED = 2.6
const GUST_SPEED = 0.22
const GUST_K = 0.05
const LEAN_AMP = 0.34
const LEAN_SPEED = 0.9
const LEAN_K = 0.07
const LEAN_POW = 2.5
/** The most a blade's tip may travel sideways, as a fraction of its height. */
const MAX_BEND = 0.85
/** The wind's direction on the ground, the dust's own drift normalised. */
const WIND_DIR = new THREE.Vector2(0.857, -0.514)
/** Press: how flat a fully pressed blade lies, and the per-blade sprawl mixed
 *  under the field's gradient so a blade dead-centre in a trail — where the
 *  gradient is zero — lies in a stable direction instead of flailing. */
const FLAT_MAX = 0.9
const PRESS_BIAS = 0.25
/** Colour: the ramp from the ground's own green at the root to the tip, the
 *  sheen at the very top, and root shade. */
const TIP = 0xbfd167
const SHEEN = 0xe3ecaa
const ROOT_SHADE = 0.6
const STRAW_LOW = 0x857a3c
const STRAW_TIP = 0xcfb96a
const STRAW_MIX = 0.7
/** Clump hue: a 6 m field swings blade colour warm↔cool by this much. */
const HUE_M = 6
const HUE_SWING = 0.3
/** Back-scatter glow and tip sheen, both day-gated and clamped so a field of
 *  aligned tips can never blow out into bloom. */
const TRANSLUCENCY = 0.22
const TIP_SHEEN = 0.12
const SHEEN_GUST = 0.6
const GLOW_MAX = 0.28
/** Flowers: head height range (m), width, petal colours and patch scale. */
const FLOWER_MIN = 0.22
const FLOWER_MAX = 0.36
const FLOWER_WIDTH = 0.11
const PETALS = [0xf4f0e2, 0xf3d24a, 0xa78ad9, 0xef8fa6]
const FLOWER_M = 28
/** No blades above this altitude — the rim's alpine bleach starts there. */
const ALT_BARE_LO = 30
const ALT_BARE_HI = 44
/** Macro patchiness: the field thins on the low side of a 40 m noise. */
const PATCH_M = 40
const PATCH_FLOOR = 0.5

export interface Grass {
  update(dt: number): void
  setTier(q: Quality): void
  /** The mood's wind, as the same multiple the dust and mist use. */
  setWind(scale: number): void
}

/** A blade strip: `segments` quads from root (v = 0) to tip (v = 1), x in
 *  [−1, 1] before the taper, plus the `aFade` the cel material reads. */
function bladeGeometry(segments: number): THREE.InstancedBufferGeometry {
  const rows = segments + 1
  const pos = new Float32Array(rows * 2 * 3)
  const fade = new Float32Array(rows * 2).fill(1)
  for (let r = 0; r < rows; r++) {
    const v = r / segments
    pos[r * 2 * 3] = -1
    pos[r * 2 * 3 + 1] = v
    pos[(r * 2 + 1) * 3] = 1
    pos[(r * 2 + 1) * 3 + 1] = v
  }
  const idx: number[] = []
  for (let r = 0; r < segments; r++) {
    const a = r * 2
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
  }
  const geo = new THREE.InstancedBufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aFade', new THREE.BufferAttribute(fade, 1))
  geo.setIndex(idx)
  return geo
}

const hex = (h: number): Node<'vec3'> => asVec3(color(h))

export function makeGrass(view: View, terrain: TerrainView, press: PressField): Grass {
  const hm = terrain.heightMap
  const look = terrain.look
  const uDensity = uniform(0)
  const uWindScale = uniform(1)
  const uTime = uniform(0)
  const heightTex = texture(hm.texture)

  /** Four exact texels, bilinear — the grid's column-major layout is width nz
   *  (along z) by height nx (along x), see `HeightMap`. Returns the height and
   *  the two slopes so the normal costs nothing extra. */
  const groundAt = (xz: Node<'vec2'>) => {
    const fx = xz.x.sub(hm.origin.x).div(hm.size.x).mul(hm.samples.x.sub(1))
    const fz = xz.y.sub(hm.origin.y).div(hm.size.y).mul(hm.samples.y.sub(1))
    const jx = fx.floor().clamp(0, hm.samples.x.sub(2))
    const iz = fz.floor().clamp(0, hm.samples.y.sub(2))
    const tx = fx.sub(jx).clamp(0, 1)
    const tz = fz.sub(iz).clamp(0, 1)
    const j0 = int(jx)
    const i0 = int(iz)
    // `.load` on the NODE, never `textureLoad(heightTex.value, …)`: the latter
    // bakes the texture object it was handed — the 1×1 placeholder — into the
    // shader, and a rebind's `.value` swap never reaches it. Every blade then
    // reads height 0 and the field floats over the low ground.
    const h00 = heightTex.load(ivec2(i0, j0)).r
    const h01 = heightTex.load(ivec2(i0.add(1), j0)).r
    const h10 = heightTex.load(ivec2(i0, j0.add(1))).r
    const h11 = heightTex.load(ivec2(i0.add(1), j0.add(1))).r
    const hx0 = asFloat(mix(h00, h10, tx))
    const hx1 = asFloat(mix(h01, h11, tx))
    const h = asFloat(mix(hx0, hx1, tz))
    const cellX = hm.size.x.div(hm.samples.x.sub(1))
    const cellZ = hm.size.y.div(hm.samples.y.sub(1))
    const dhdx = asFloat(mix(h10.sub(h00), h11.sub(h01), tz)).div(cellX)
    const dhdz = hx1.sub(hx0).div(cellZ)
    return { h: h.add(hm.baseY), normal: vec3(dhdx.negate(), 1, dhdz.negate()).normalize() }
  }

  const hash2 = (p: Node<'vec2'>) => fract(p.dot(vec2(127.1, 311.7)).sin().mul(43758.5453))

  /** The tuft field and its gradient at a ground point. */
  const tuftAt = (xz: Node<'vec2'>) => {
    let t: Node<'float'> = float(0)
    let gx: Node<'float'> = float(0)
    let gz: Node<'float'> = float(0)
    for (const w of TUFT_WAVES) {
      const ph = xz.x.mul(w.kx).add(xz.y.mul(w.kz))
      t = t.add(ph.sin().mul(w.amp))
      const c = ph.cos().mul(w.amp)
      gx = gx.add(c.mul(w.kx))
      gz = gz.add(c.mul(w.kz))
    }
    return { t, gx, gz }
  }

  const meshes: THREE.Mesh[] = []
  for (const tier of TIERS) {
    const geo = bladeGeometry(tier.segments)
    geo.instanceCount = tier.w * tier.w

    // --- the cell this instance owns, in ABSOLUTE lattice indices. Float
    //     arithmetic on the index: exact below 2^24.
    const fi = float(instanceIndex)
    const cellX = fi.mod(tier.w)
    const cellZ = fi.div(tier.w).floor()
    const camCell = cameraPosition.xz.div(tier.spacing).floor()
    const ix = camCell.x.add(cellX).sub(tier.w / 2)
    const iz = camCell.y.add(cellZ).sub(tier.w / 2)
    const cell = vec2(ix, iz)
    const r1 = hash2(cell)
    const r2 = hash2(cell.add(vec2(7.3, 1.1)))
    const r3 = hash2(cell.add(vec2(3.9, 9.7)))
    const r4 = hash2(cell.add(vec2(17.2, 5.5)))
    const rootXZ = vec2(ix.add(r1).mul(tier.spacing), iz.add(r2).mul(tier.spacing))
    const ground = groundAt(rootXZ)
    const root = vec3(rootXZ.x, ground.h, rootXZ.y)
    const N = ground.normal
    const tuft = tuftAt(rootXZ)
    const clump = tuft.t.max(0)

    // --- alive? the ring, the ground's say, the tuft's, and the blade's lot
    const d = rootXZ.sub(cameraPosition.xz).length()
    const ring = smoothstep(tier.rIn - tier.fade, tier.rIn, d).mul(float(1).sub(smoothstep(tier.rOut - tier.fade, tier.rOut, d)))
    const patches = asFloat(mix(float(PATCH_FLOOR), float(1), smoothstep(-0.3, 0.4, mx_fractal_noise_float(rootXZ.mul(1 / PATCH_M), 2, 2, 0.5))))
    const gaps = asFloat(mix(float(TUFT_GAP_DENSITY), float(1), smoothstep(-0.5, 0.3, tuft.t)))
    const bare = float(1).sub(smoothstep(ALT_BARE_LO, ALT_BARE_HI, root.y))
    const inside = smoothstep(0, 1, rootXZ.x.sub(hm.origin.x))
      .mul(smoothstep(0, 1, hm.origin.x.add(hm.size.x).sub(rootXZ.x)))
      .mul(smoothstep(0, 1, rootXZ.y.sub(hm.origin.y)))
      .mul(smoothstep(0, 1, hm.origin.y.add(hm.size.y).sub(rootXZ.y)))
    let want = uDensity
      .mul(tier.density)
      .mul(grassOnSlope(N.y))
      .mul(float(1).sub(pavedWeight(terrain.paved, rootXZ)))
      .mul(patches)
      .mul(gaps)
      .mul(bare)
      .mul(inside)
    if (tier.flower) {
      // Flowers keep to their own patches, and not in the straw.
      const bloom = smoothstep(0.2, 0.55, mx_fractal_noise_float(rootXZ.mul(1 / FLOWER_M).add(vec2(5.1, 42.7)), 2, 2, 0.5))
      want = want.mul(bloom).mul(float(1).sub(dryField(rootXZ)))
    }
    const alive = r3.lessThan(want).select(ring, float(0))

    // --- the blade's size: its own lot, the zone, the tuft
    const v = attribute<'vec3'>('position', 'vec3').y
    const side = attribute<'vec3'>('position', 'vec3').x
    const zone = asFloat(mix(float(ZONE_LO), float(ZONE_HI), smoothstep(-0.4, 0.5, mx_fractal_noise_float(rootXZ.mul(1 / ZONE_M).add(vec2(13.7, 3.1)), 2, 2, 0.5))))
    const base = tier.flower
      ? asFloat(mix(float(FLOWER_MIN), float(FLOWER_MAX), r4))
      : asFloat(mix(float(HEIGHT_MIN), float(HEIGHT_MAX), r4)).mul(zone).mul(clump.mul(TUFT_HEIGHT).add(1))
    const yaw = r2.mul(6.2831853)
    const widthAxis = vec3(yaw.cos(), 0, yaw.sin())
    const bladeFwd = vec3(yaw.sin().negate(), 0, yaw.cos())
    const width = tier.flower ? FLOWER_WIDTH : WIDTH
    const taper = tier.flower ? float(1).sub(v.mul(v).mul(0.35)) : float(1).sub(v.mul(v))

    // --- wind: slow field + flutter, swelled by the gust; a one-way lean front
    const along = rootXZ.x.mul(WIND_DIR.x).add(rootXZ.y.mul(WIND_DIR.y))
    const field = mx_fractal_noise_float(
      rootXZ.mul(WIND_SCALE).add(vec2(WIND_DIR.x, WIND_DIR.y).mul(look.windPhase.mul(WIND_DRIFT * WIND_SCALE))),
      2,
      2,
      0.5,
    )
    const gust = uTime.mul(GUST_SPEED).add(along.mul(GUST_K)).sin().mul(0.35).add(0.65)
    const flutter = along.mul(FLUTTER_K).add(uTime.mul(FLUTTER_SPEED)).sin().mul(FLUTTER_AMP)
    const leanPulse = uTime.mul(LEAN_SPEED).add(along.mul(LEAN_K)).sin().mul(0.5).add(0.5).pow(LEAN_POW)
    const lean = leanPulse.mul(LEAN_AMP)
    const windBend = field.mul(0.5).add(0.5).mul(WIND_AMP).add(flutter).mul(gust).add(lean).mul(uWindScale)
    const windDir = vec3(WIND_DIR.x, 0, WIND_DIR.y)

    // --- press: one tap, flatten and lie away from whatever pressed
    const pUv = rootXZ.sub(press.origin).div(press.size)
    const pr = press.node.sample(pUv)
    const flat = asFloat(pr.r).mul(FLAT_MAX)
    const biasA = r1.mul(6.2831853)
    const grad = vec3(asFloat(pr.g), 0, asFloat(pr.b)).negate().add(vec3(biasA.cos(), 0, biasA.sin()).mul(PRESS_BIAS))
    const pushDir = grad.div(grad.length().max(0.0001))

    // --- splay off the tuft's crown
    const splayLen = vec2(tuft.gx, tuft.gz).length()
    const splayDir = vec3(tuft.gx, 0, tuft.gz).div(splayLen.max(0.0001)).negate()
    const splay = splayDir.mul(splayLen.mul(2).clamp(0, 1).mul(TUFT_SPLAY))

    // --- compose: width, height (less when pressed), the fold, wind, curve, splay
    const h = base.mul(alive)
    const vv = v.mul(v)
    const upright = float(1).sub(flat)
    const bend = windBend.mul(h).min(h.mul(MAX_BEND))
    const p = root
      .add(widthAxis.mul(side.mul(width).mul(taper)))
      .add(vec3(0, h.mul(v).mul(upright), 0))
      .add(pushDir.mul(h.mul(v).mul(0.92).mul(flat)))
      .add(windDir.mul(bend.mul(vv)).mul(upright))
      .add(bladeFwd.mul(v.pow(CURVE_POW).mul(CURVE).mul(h)).mul(upright))
      .add(splay.mul(vv).mul(h).mul(upright))

    // --- colour: the ground's green at the root, up the ramp to the tip
    const groundCol = asVec3(varying(groundAlbedo(terrain.paved, look, root, N)))
    const dry = asFloat(varying(dryField(rootXZ)))
    const hue = asFloat(varying(mx_fractal_noise_float(rootXZ.mul(1 / HUE_M), 2, 2, 0.5).mul(0.5).add(0.5)))
    const vTip = asFloat(varying(v))
    const vFlat = asFloat(varying(flat))
    const vLean = asFloat(varying(leanPulse))
    const petal = asVec3(varying(mix(mix(hex(PETALS[0]!), hex(PETALS[1]!), smoothstep(0.25, 0.3, r4)), mix(hex(PETALS[2]!), hex(PETALS[3]!), smoothstep(0.75, 0.8, r4)), smoothstep(0.5, 0.55, r4))))
    let col: Node<'vec3'>
    if (tier.flower) {
      // A stem to the head, then the petal.
      col = asVec3(mix(groundCol, petal, smoothstep(0.45, 0.62, vTip)))
    } else {
      const ramp = asVec3(mix(groundCol.mul(ROOT_SHADE), groundCol, smoothstep(0.02, 0.3, vTip)))
      const lit = asVec3(mix(ramp, hex(TIP), smoothstep(0.35, 0.9, vTip).mul(0.55)))
      const sheened = asVec3(mix(lit, hex(SHEEN), smoothstep(0.88, 1, vTip).mul(0.5)))
      const tint = asVec3(mix(vec3(0.88, 1.0, 1.16), vec3(1.09, 1.0, 0.8), hue))
      const hued = sheened.mul(asVec3(mix(vec3(1, 1, 1), tint, HUE_SWING)))
      const straw = asVec3(mix(hex(STRAW_LOW), hex(STRAW_TIP), smoothstep(0.1, 0.9, vTip)))
      col = asVec3(mix(hued, straw, dry.mul(STRAW_MIX)))
    }
    // Pressed blades read darker: shadowed, bruised.
    col = col.mul(float(1).sub(vFlat.mul(0.3)))

    // --- back-scatter and sheen, sun-gated
    const viewDir = cameraPosition.sub(positionWorld).normalize()
    const transVec = look.sunDir.add(vec3(0, 0.4, 0)).negate()
    const back = viewDir.dot(transVec).clamp(0, 1).pow(1.4)
    const glowTint = asVec3(mix(col, vec3(0.55, 0.7, 0.2), 0.5))
    const translucency = glowTint.mul(back).mul(vTip).mul(TRANSLUCENCY)
    const halfV = look.sunDir.add(viewDir).normalize()
    const sheen = halfV.y.clamp(0, 1).pow(20).mul(smoothstep(0.65, 1, vTip)).mul(TIP_SHEEN).mul(vLean.mul(SHEEN_GUST).add(0.4))
    const glow = translucency.add(hex(SHEEN).mul(sheen)).mul(look.day).mul(cloudShade(look, positionWorld.xz)).clamp(0, GLOW_MAX)

    const mat = makeCelMaterial({ colorNode: col, rimStrength: 0 })
    const m = mat as unknown as { positionNode: unknown; normalNode: unknown; emissiveNode: unknown }
    m.positionNode = p
    m.normalNode = transformNormalToView(N)
    m.emissiveNode = glow
    mat.side = THREE.DoubleSide

    const mesh = new THREE.Mesh(geo, mat)
    mesh.frustumCulled = false // the window is camera-relative inside the shader
    mesh.matrixAutoUpdate = false
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.visible = false
    view.scene.add(mesh)
    meshes.push(mesh)
  }

  terrain.onRebind = () => {
    heightTex.value = terrain.heightMap.texture
  }

  let tierDensity = 0
  return {
    update(dt): void {
      if (tierDensity > 0) uTime.value += dt
    },
    setTier(q: Quality): void {
      tierDensity = q.grass
      uDensity.value = tierDensity
      press.enabled = tierDensity > 0
      for (const m of meshes) m.visible = tierDensity > 0
    },
    setWind(scale: number): void {
      uWindScale.value = scale
    },
  }
}
