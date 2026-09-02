import * as THREE from 'three'
import { color, float, mix, mx_fractal_noise_float, normalWorld, positionWorld, smoothstep, uniform, vec2 } from 'three/tsl'
import type { UniformNode } from 'three/webgpu'
import type { View } from '@schizo/client'
import { makeCelMaterial } from '@schizo/client/materials'
import { heightfieldMesh, type BodyRec, type PrimGeom, type SimWorld } from '@schizo/engine'
import { recipeOf, type TerrainStamp } from '../terrain/kit'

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
 * doing the rest. So the albedo here is three noises and a slope, evaluated
 * per fragment, and the plaza is the one flatten stamp painted as tarmac —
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

/** The plaza's tarmac: the old slab's tone, kept so the buildings still sit
 *  on the lot they were built on. */
const PAVED = 0x4a5548
/** The two greens the field mixes between on the macro noise: a warm
 *  yellow-green and a cooler blue-green. The cel ramp's lifted shade
 *  (0.45) is what makes the cool one read as shadowed grass, not mud. */
const GRASS_WARM = 0x7fa142
const GRASS_COOL = 0x4f7d3a
/** Dry patches, mixed in on a finer noise — straw over green. */
const GRASS_DRY = 0xa7a65c
/** Rock where the slope breaks, in two values so the macro noise shows. */
const ROCK_DARK = 0x605c56
const ROCK_LIGHT = 0x8b857a
/** The high rim: bleached toward this above `ALT_LO`, fully by `ALT_HI`. */
const ALPINE = 0xb8b9ae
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

/** Ground albedo at a world position — exported so the grass reads the same
 *  green at its roots. `paved` is the plaza box, driven from the recipe. */
export const groundAlbedo = (paved: PavedUniforms) => {
  const p = positionWorld
  const macro = mx_fractal_noise_float(p.xz.mul(1 / MACRO_M), 2, 2, 0.5).mul(0.5).add(0.5)
  const fine = mx_fractal_noise_float(p.xz.mul(1 / FINE_M).add(vec2(31.7, 11.3)), 2, 2, 0.5)
  const grass = mix(color(GRASS_WARM), color(GRASS_COOL), macro)
  const dry = smoothstep(0.12, 0.45, fine).mul(0.4)
  const field = mix(grass, color(GRASS_DRY), dry)
  const rock = mix(color(ROCK_DARK), color(ROCK_LIGHT), macro)
  const rockMix = smoothstep(ROCK_FROM, ROCK_FULL, normalWorld.y)
  const alt = smoothstep(ALT_LO, ALT_HI, p.y)
  const land = mix(mix(field, rock, rockMix), color(ALPINE), alt.mul(0.5))
  // The plaza: a rounded-box SDF against the stamp, painted as the lot.
  const q = vec2(p.x.sub(paved.centre.x).abs().sub(paved.half.x), p.z.sub(paved.centre.y).abs().sub(paved.half.y))
  const outside = float(q.max(0).length())
  const inside = float(q.x.max(q.y).min(0))
  const d = outside.add(inside)
  const pavedW = float(1).sub(smoothstep(float(0), float(PAVED_FADE), d)).mul(paved.on)
  return mix(land, color(PAVED), pavedW)
}

export interface PavedUniforms {
  centre: UniformNode<'vec2', THREE.Vector2>
  half: UniformNode<'vec2', THREE.Vector2>
  on: UniformNode<'float', number>
}

export const makePavedUniforms = (): PavedUniforms => ({
  centre: uniform(new THREE.Vector2()),
  half: uniform(new THREE.Vector2()),
  on: uniform(0),
})

/** The first paved flatten in a recipe's stamps, if any, onto the uniforms. */
export const drivePaved = (u: PavedUniforms, stamps: readonly TerrainStamp[]): void => {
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
export function gridNormals(g: Heightfield): Float32Array {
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

export interface TerrainView {
  /** Once per frame, before the draw: bind or rebind to the world's ground. */
  update(world: SimWorld): void
  /** The bound heightfield and where it sits, for the grass — null until bound. */
  readonly bound: { rec: BodyRec; geom: Heightfield } | null
  readonly paved: PavedUniforms
  /** The drawn mesh, for a tool that wants to raycast the ground. */
  readonly mesh: THREE.Mesh | null
}

export function makeTerrainView(view: View): TerrainView {
  const paved = makePavedUniforms()
  const material = makeCelMaterial({ colorNode: groundAlbedo(paved), rimStrength: 0.04 })
  let mesh: THREE.Mesh | null = null
  let bound: { rec: BodyRec; geom: Heightfield } | null = null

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
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    mesh.updateMatrix()
    view.scene.add(mesh)
    bound = { rec, geom }
    const ent = world.entities.get(rec.entityId)
    drivePaved(paved, ent ? recipeOf(ent.params).stamps : [])
  }

  return {
    get bound() {
      return bound
    },
    get paved() {
      return paved
    },
    get mesh() {
      return mesh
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
