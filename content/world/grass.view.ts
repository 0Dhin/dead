import * as THREE from 'three'
import {
  Loop,
  color,
  float,
  fract,
  int,
  ivec2,
  instanceIndex,
  mix,
  mx_fractal_noise_float,
  attribute,
  cameraPosition,
  smoothstep,
  texture,
  textureLoad,
  transformNormalToView,
  uniform,
  uniformArray,
  varying,
  vec2,
  vec3,
} from 'three/tsl'
import type { Node } from 'three/webgpu'
import { bodyIdOf, type SimWorld } from '@schizo/engine'
import type { View } from '@schizo/client'
import { makeCelMaterial } from '@schizo/client/materials'
import { grassOnSlope, groundAlbedo, pavedWeight, type TerrainView } from './terrain.view'
import type { Quality } from './quality.view'

/**
 * THE GRASS (ADR 0094) — a field of blades that is nowhere in the sim and
 * costs the CPU three uniform writes a frame.
 *
 * ── The dust's trick, planted ──
 *
 * `dust.view.ts` draws motes as a lattice folded around the camera; a blade
 * is the same idea with the fold done in LATTICE INDICES rather than metres.
 * Instance `i` of a tier owns cell `(i mod W, i div W)` of a W×W window whose
 * corner is the camera's own cell, and everything about the blade — its
 * jitter inside the cell, its height, its lean, whether it exists at all — is
 * a hash of the ABSOLUTE cell it currently stands in. Walk one cell east and
 * every instance takes over its eastern neighbour's cell and its neighbour's
 * hash: the field does not move, the window over it does. No spawn, no
 * despawn, no per-blade state, and the count is a constant whatever the
 * world's size.
 *
 * Each blade plants itself by reading the terrain's height texture (four
 * exact texels, bilinear in the shader) and takes the terrain's NORMAL as
 * its own — Breath of the Wild's grass and Ghost of Tsushima's both light
 * blades with the ground's normal, which is what makes a field read as one
 * surface under the cel bands rather than as ten thousand cards. The root
 * colour is `groundAlbedo` at the root, so blades thinning out with distance
 * land on the ground's own green.
 *
 * ── What bends it ──
 *
 * Wind is two terms: a slow fractal field on the world's accumulated
 * `windPhase` (the same integral the mist banks and the dust drift on, so the
 * weather agrees with itself) and a fast gust ripple. Bodies press it flat:
 * a fixed-capacity registry of the nearest capsules (ADR 0011's shape — the
 * count is a uniform, so a horde walking in never recompiles anything) and
 * each blade leans away from every one within reach.
 *
 * ── What it does not do, yet ──
 *
 * No shadow casting (blade shadows are noise; the terrain's shadow falls on
 * the blades), no trample memory (grass springs back the moment a body
 * leaves), no far tier past the mid ring (the mist and the ground colour
 * carry it — the whole point of `groundAlbedo` being shared).
 */

/** The two rings. Near: dense, many-segment blades to `NEAR_R`; mid: sparser,
 *  three-segment blades to `MID_R`, which is about where the froxel air ends
 *  and the ground colour has to carry on alone. Fades overlap so no seam. */
const NEAR_R = 20
const NEAR_FADE = 4
const MID_R = 54
const MID_FADE = 8

interface Tier {
  /** Cells per side of the window. */
  w: number
  /** Metres per cell. */
  spacing: number
  segments: number
  /** Blade share at quality 1, before the ground's own mask. */
  density: number
  /** Ring: alive between these radii (m), fading over the widths above. */
  rIn: number
  rOut: number
}

const TIERS: Tier[] = [
  { w: 120, spacing: 0.36, segments: 7, density: 1, rIn: 0, rOut: NEAR_R },
  { w: 132, spacing: 0.86, segments: 3, density: 0.85, rIn: NEAR_R - NEAR_FADE, rOut: MID_R },
]

/** Blade size (m): height range picked per blade, base width at the root. */
const HEIGHT_MIN = 0.42
const HEIGHT_MAX = 0.9
const WIDTH = 0.055
/** A blade's own resting lean, as a fraction of its height at the tip. */
const LEAN = 0.22
/** Wind: the slow field's reach in metres of tip travel, its spatial scale
 *  (1/m) and how fast the field slides on the wind phase; the gust ripple's
 *  amplitude, wavelength and speed. */
const WIND_AMP = 0.28
const WIND_SCALE = 0.045
const WIND_DRIFT = 0.9
const GUST_AMP = 0.07
const GUST_K = 0.35
const GUST_SPEED = 2.2
/** The wind's direction on the ground, the dust's own drift normalised. */
const WIND_DIR = new THREE.Vector2(0.857, -0.514)
/** Trample: bodies within this radius (m) of a root push it; the push at
 *  the centre, as tip travel; how much of the blade's height it takes. */
const TRAMPLE_R = 0.75
const TRAMPLE_PUSH = 0.55
const TRAMPLE_FLATTEN = 0.65
const MAX_TRAMPLERS = 24
/** How far from the camera a body is worth registering (m). */
const TRAMPLE_RANGE = 26
/** Colour: the tip lifts toward this from the root's ground colour. */
const TIP = 0xbfd167
const TIP_MIX = 0.55
/** No blades above this altitude — the rim's alpine bleach starts there. */
const ALT_BARE_LO = 30
const ALT_BARE_HI = 44
/** Macro patchiness: the field thins on the low side of a 40 m noise. */
const PATCH_M = 40
const PATCH_FLOOR = 0.5

/** The typings hand back `unknown`-typed nodes from `mix`, `varying` and
 *  array elements; the runtime objects are the same. One cast seam, as the
 *  froxel and post files keep. */
const asFloat = (n: unknown): Node<'float'> => n as Node<'float'>
const asVec3 = (n: unknown): Node<'vec3'> => n as Node<'vec3'>

export interface Grass {
  update(view: View, world: SimWorld, dt: number): void
  setTier(q: Quality): void
  /** The mood's wind, as the same multiple the dust and mist use. */
  setWind(scale: number): void
  /** The world's accumulated wind phase — one integral for all the air. */
  setWindPhase(phase: number): void
}

/** A blade strip: `segments` quads from root (v = 0) to tip (v = 1), x in
 *  [−1, 1] before the taper, plus the `aFade` the cel material reads. */
function bladeGeometry(segments: number): THREE.InstancedBufferGeometry {
  const rows = segments + 1
  const pos = new Float32Array(rows * 2 * 3)
  const fade = new Float32Array(rows * 2).fill(1)
  for (let r = 0; r < rows; r++) {
    const v = r / segments
    pos[(r * 2) * 3] = -1
    pos[(r * 2) * 3 + 1] = v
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

export function makeGrass(view: View, terrain: TerrainView): Grass {
  const hm = terrain.heightMap
  const uDensity = uniform(0)
  const uWindPhase = uniform(0)
  const uWindScale = uniform(1)
  const uTime = uniform(0)
  const tramplePos = uniformArray(Array.from({ length: MAX_TRAMPLERS }, () => new THREE.Vector3()))
  const trampleCount = uniform(0, 'int')
  // The texture node follows `.value`, so a rebind swaps the texture without
  // touching the material.
  const heightTex = texture(hm.texture)

  /** Four exact texels, bilinear — the grid's column-major layout is width nz
   *  (along z) by height nx (along x), see `HeightMap`. Returns (height, and
   *  the two slopes) so the normal costs nothing extra. */
  const groundAt = (xz: Node<'vec2'>) => {
    const fx = xz.x.sub(hm.origin.x).div(hm.size.x).mul(hm.samples.x.sub(1))
    const fz = xz.y.sub(hm.origin.y).div(hm.size.y).mul(hm.samples.y.sub(1))
    const jx = fx.floor().clamp(0, hm.samples.x.sub(2))
    const iz = fz.floor().clamp(0, hm.samples.y.sub(2))
    const tx = fx.sub(jx).clamp(0, 1)
    const tz = fz.sub(iz).clamp(0, 1)
    const j0 = int(jx)
    const i0 = int(iz)
    const h00 = textureLoad(heightTex.value, ivec2(i0, j0)).r
    const h01 = textureLoad(heightTex.value, ivec2(i0.add(1), j0)).r
    const h10 = textureLoad(heightTex.value, ivec2(i0, j0.add(1))).r
    const h11 = textureLoad(heightTex.value, ivec2(i0.add(1), j0.add(1))).r
    const hx0 = asFloat(mix(h00, h10, tx)) // along x at z0
    const hx1 = asFloat(mix(h01, h11, tx)) // along x at z1
    const h = asFloat(mix(hx0, hx1, tz))
    const cellX = hm.size.x.div(hm.samples.x.sub(1))
    const cellZ = hm.size.y.div(hm.samples.y.sub(1))
    const dhdx = asFloat(mix(h10.sub(h00), h11.sub(h01), tz)).div(cellX)
    const dhdz = hx1.sub(hx0).div(cellZ)
    return { h: h.add(hm.baseY), normal: vec3(dhdx.negate(), 1, dhdz.negate()).normalize() }
  }

  const hash2 = (p: Node<'vec2'>) => fract(p.dot(vec2(127.1, 311.7)).sin().mul(43758.5453))

  const meshes: THREE.Mesh[] = []
  for (const tier of TIERS) {
    const geo = bladeGeometry(tier.segments)
    geo.instanceCount = tier.w * tier.w

    // --- the cell this instance owns, in ABSOLUTE lattice indices
    // Float arithmetic on the index: exact below 2^24, and a lattice of
    // 17k cells is nowhere near it.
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

    // --- alive? the ring, the ground's own say, and the blade's lot
    const d = rootXZ.sub(cameraPosition.xz).length()
    const ring = smoothstep(tier.rIn - NEAR_FADE, tier.rIn, d).mul(
      float(1).sub(smoothstep(tier.rOut - (tier === TIERS[0] ? NEAR_FADE : MID_FADE), tier.rOut, d)),
    )
    const patches = asFloat(mix(float(PATCH_FLOOR), float(1), smoothstep(-0.3, 0.4, mx_fractal_noise_float(rootXZ.mul(1 / PATCH_M), 2, 2, 0.5))))
    const bare = float(1).sub(smoothstep(ALT_BARE_LO, ALT_BARE_HI, root.y))
    const inside = smoothstep(0, 1, rootXZ.x.sub(hm.origin.x))
      .mul(smoothstep(0, 1, hm.origin.x.add(hm.size.x).sub(rootXZ.x)))
      .mul(smoothstep(0, 1, rootXZ.y.sub(hm.origin.y)))
      .mul(smoothstep(0, 1, hm.origin.y.add(hm.size.y).sub(rootXZ.y)))
    const want = uDensity
      .mul(tier.density)
      .mul(grassOnSlope(N.y))
      .mul(float(1).sub(pavedWeight(terrain.paved, rootXZ)))
      .mul(patches)
      .mul(bare)
      .mul(inside)
    // A blade at the ring's edge shrinks rather than pops.
    const alive = r3.lessThan(want).select(ring, float(0))

    // --- the blade
    const v = attribute<'vec3'>('position', 'vec3').y
    const side = attribute<'vec3'>('position', 'vec3').x
    const height = asFloat(mix(float(HEIGHT_MIN), float(HEIGHT_MAX), r4)).mul(alive)
    const yaw = r2.mul(6.2831853)
    const widthAxis = vec3(yaw.cos(), 0, yaw.sin())
    const leanDir = vec3(r1.mul(6.2831853).cos(), 0, r1.mul(6.2831853).sin())
    const taper = float(1).sub(v.mul(v))
    const wind = mx_fractal_noise_float(
      rootXZ.mul(WIND_SCALE).add(vec2(WIND_DIR.x, WIND_DIR.y).mul(uWindPhase.mul(WIND_DRIFT * WIND_SCALE))),
      2,
      2,
      0.5,
    )
      .mul(0.5)
      .add(0.5)
      .mul(WIND_AMP)
      .add(rootXZ.x.mul(GUST_K).add(rootXZ.y.mul(GUST_K * 0.6)).add(uTime.mul(GUST_SPEED)).sin().mul(GUST_AMP))
      .mul(uWindScale)
    const windDir = vec3(WIND_DIR.x, 0, WIND_DIR.y)
    // Bodies press the blade over, away from them, and shorten it.
    const push = vec3(0, 0, 0).toVar()
    const flat = float(0).toVar()
    Loop(trampleCount as unknown as number, ({ i }) => {
      const tp = asVec3(tramplePos.element(i))
      const away = rootXZ.sub(tp.xz)
      const dist = away.length()
      const w = float(1).sub(smoothstep(0, TRAMPLE_R, dist))
      push.addAssign(vec3(away.x, 0, away.y).div(dist.max(0.05)).mul(w.mul(TRAMPLE_PUSH)))
      flat.assign(flat.max(w))
    })
    const h = height.mul(float(1).sub(flat.mul(TRAMPLE_FLATTEN)))
    const vv = v.mul(v)
    const p = root
      .add(widthAxis.mul(side.mul(WIDTH).mul(taper)))
      .add(vec3(0, h.mul(v), 0))
      .add(leanDir.mul(h.mul(LEAN).mul(vv)))
      .add(windDir.mul(wind.mul(h).mul(vv)))
      .add(push.mul(vv.mul(h.max(0.15))))

    // --- colour: the ground's green at the root, lifting toward the tip
    const rootCol = asVec3(varying(groundAlbedo(terrain.paved, root, N)))
    const vTip = asFloat(varying(v))
    const mat = makeCelMaterial({
      colorNode: mix(rootCol, color(TIP), vTip.mul(TIP_MIX)),
      rimStrength: 0,
    })
    ;(mat as unknown as { positionNode: unknown }).positionNode = p
    ;(mat as unknown as { normalNode: unknown }).normalNode = transformNormalToView(N)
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

  const trampleArr = tramplePos.array as THREE.Vector3[]
  const near: Array<{ d: number; x: number; y: number; z: number }> = []
  let tierDensity = 0

  return {
    update(v: View, world: SimWorld, dt: number): void {
      if (tierDensity <= 0 || !terrain.bound) return
      uTime.value += dt
      // The nearest bodies to the camera: every entity's ROOT part (the
      // walking capsule, the hull), if it is a real, moving thing.
      near.length = 0
      const cx = v.camera.position.x
      const cz = v.camera.position.z
      for (const ent of world.entities.values()) {
        const rec = world.bodies.get(bodyIdOf(ent.id, 0))
        if (!rec || rec.fixed || rec.sensor || rec.ghosted) continue
        const dx = rec.currPos[0] - cx
        const dz = rec.currPos[2] - cz
        const d = dx * dx + dz * dz
        if (d > TRAMPLE_RANGE * TRAMPLE_RANGE) continue
        if (near.length < MAX_TRAMPLERS) {
          near.push({ d, x: rec.currPos[0], y: rec.currPos[1], z: rec.currPos[2] })
        } else {
          // Replace the furthest kept one if this is nearer.
          let far = 0
          for (let k = 1; k < near.length; k++) if (near[k]!.d > near[far]!.d) far = k
          if (near[far]!.d > d) {
            const slot = near[far]!
            slot.d = d
            slot.x = rec.currPos[0]
            slot.y = rec.currPos[1]
            slot.z = rec.currPos[2]
          }
        }
      }
      for (let k = 0; k < near.length; k++) trampleArr[k]!.set(near[k]!.x, near[k]!.y, near[k]!.z)
      trampleCount.value = near.length
    },
    setTier(q: Quality): void {
      tierDensity = q.grass
      uDensity.value = tierDensity
      for (const m of meshes) m.visible = tierDensity > 0
    },
    setWind(scale: number): void {
      uWindScale.value = scale
    },
    setWindPhase(phase: number): void {
      uWindPhase.value = phase
    },
  }
}
