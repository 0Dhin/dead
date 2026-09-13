import * as THREE from 'three'
import { StorageTexture } from 'three/webgpu'
import type { ComputeNode, Node, UniformNode } from 'three/webgpu'
import {
  Fn,
  If,
  Loop,
  float,
  instanceIndex,
  int,
  ivec2,
  smoothstep,
  texture,
  textureStore,
  uniform,
  uniformArray,
  vec2,
  vec4,
} from 'three/tsl'
import { bodyIdOf, geomHalfExtents, type PrimGeom, type SimWorld, type V3 } from '@schizo/engine'
import { computeView, type View } from '@schizo/client'
import { asFloat, asVec4 } from './tsl.view'

/**
 * THE PRESS FIELD — where the grass has been walked on, and for how long
 * (ADR 0094). A top-down texture riding under the camera: bodies stamp it
 * each frame, it decays on the GPU, and every blade reads how pressed its
 * root is in ONE tap. Trails through a meadow fall out of that for free, and
 * the cost is fixed whether one pawn or a horde is pressing.
 *
 * Ported from the snake's `GrassPressField`, flattened from a sphere onto the
 * ground plane and moved from a render pass onto a compute — the froxel
 * already proved the storage-texture path here. Texel: R = press (0..1),
 * G/B = the field's gradient in world x/z (one frame stale, invisible), so a
 * blade's push direction is its negation.
 *
 * The window is SNAPPED to whole texels as the camera moves and the previous
 * frame is re-read through the offset, so pressed grass stays pressed where
 * it is rather than smearing with the window.
 */

/** Texels per side and metres per side: 0.25 m texels, a 64 m window — the
 *  grass's own mid ring, past which no blade reads it. */
const N = 256
const M = 64
const TEXEL = M / N
/** Seconds for pressed grass to recover to 1/e; seconds for a body to press
 *  it flat. Recovery is slow enough to read a trail behind a walker. */
const RECOVER = 4.5
const ATTACK = 0.12
/** Inside this fraction of a stamp's radius the press is total; it falls to
 *  nothing at the rim. */
const PLATEAU = 0.55
const MAX_STAMPS = 32
/** Bodies further than this from the camera never stamp (m). */
const RANGE = 40

/**
 * `geomHalfExtents`, memoised on the geom object. The engine's helper builds
 * a fresh 3-array per call, and three world fields called it per body per
 * frame for a def-static answer. One definition (`ripple.view.ts` and
 * `water.view.ts` import it); a WeakMap keeps a despawned def collectable.
 * The returned array is the cache: read it, never write it.
 */
const HALF_EXTENTS = new WeakMap<PrimGeom, V3>()
export const halfExtentsOf = (g: PrimGeom): V3 => {
  let he = HALF_EXTENTS.get(g)
  if (!he) {
    he = geomHalfExtents(g)
    HALF_EXTENTS.set(g, he)
  }
  return he
}

export interface PressField {
  /** The field this frame, for a material — read it through `pressAt`. */
  readonly node: ReturnType<typeof texture>
  /** World xz of the window's corner, and its size. */
  readonly origin: UniformNode<'vec2', THREE.Vector2>
  readonly size: number
  /** Once per frame, before the draw: move the window, stamp, decay. */
  update(view: View, world: SimWorld, dt: number): void
  enabled: boolean
}

/**
 * The field at a world xz: press in `.r`, the gradient in `.gb`. Past the
 * window's rim the texture clamps to its edge texel, so without the fade a
 * body standing at the rim would flatten grass fifty metres away; the last
 * eighth of the window fades the read to nothing instead.
 */
export const pressAt = (field: PressField, xz: Node<'vec2'>) => {
  const uv = xz.sub(field.origin).div(field.size)
  const off = uv.sub(0.5).abs()
  const rim = float(1).sub(smoothstep(0.375, 0.5, off.x.max(off.y)))
  return asVec4(field.node.sample(uv)).mul(rim)
}

export function makePressField(view: View): PressField {
  const texA = makeTex()
  const texB = makeTex()
  const node = texture(texA)
  const origin = uniform(new THREE.Vector2())
  const prevOrigin = uniform(new THREE.Vector2())
  const decay = uniform(1)
  const attack = uniform(1)
  const stamps = uniformArray(Array.from({ length: MAX_STAMPS }, () => new THREE.Vector4()))
  const count = uniform(0, 'int')

  /**
   * One direction of the ping-pong: read `prev`, write `out`. Built TWICE,
   * once each way, because a compute captures the storage texture it writes
   * at build time — swapping texture objects underneath one compute left it
   * reading and writing the same texture, which WebGPU refuses every frame
   * ("writable usage and another usage in the same synchronization scope")
   * and the field went dead.
   */
  const step = (prevNode: ReturnType<typeof texture>, write: StorageTexture) => Fn(() => {
    const idx = int(instanceIndex)
    const x = idx.mod(N)
    const y = idx.div(N)
    If(idx.lessThan(N * N), () => {
      const wx = origin.x.add(float(x).add(0.5).mul(TEXEL))
      const wz = origin.y.add(float(y).add(0.5).mul(TEXEL))
      // Where this texel was in the previous window, or nothing if it has
      // just scrolled in.
      const px = wx.sub(prevOrigin.x).div(TEXEL).sub(0.5)
      const py = wz.sub(prevOrigin.y).div(TEXEL).sub(0.5)
      const inside = px.greaterThanEqual(1).and(px.lessThan(N - 2)).and(py.greaterThanEqual(1)).and(py.lessThan(N - 2))
      const rpx = px.round()
      const rpy = py.round()
      // `.load` on the node so the ping-pong's `.value` swap reaches the
      // reads; `textureLoad(prevNode.value, …)` would bake the first texture
      // in and read the one being written every other frame.
      const at = (dx: number, dy: number) =>
        asFloat(prevNode.load(ivec2(int(rpx.add(dx).clamp(0, N - 1)), int(rpy.add(dy).clamp(0, N - 1)))).r)
      const prev = inside.select(at(0, 0), float(0))
      const gx = inside.select(at(1, 0).sub(at(-1, 0)).div(2 * TEXEL), float(0))
      const gz = inside.select(at(0, 1).sub(at(0, -1)).div(2 * TEXEL), float(0))
      const target = float(0).toVar()
      Loop(count as unknown as number, ({ i }) => {
        const s = asVec4(stamps.element(i)) // x, z, radius, strength
        const d = vec2(wx.sub(s.x), wz.sub(s.y)).length().div(s.z)
        target.assign(target.max(s.w.mul(float(1).sub(smoothstep(PLATEAU, 1, d)))))
      })
      // Decay toward nothing; rise toward a presser over the attack time.
      const decayed = prev.mul(decay)
      const ramped = prev.add(target.sub(prev).mul(attack))
      const press = decayed.max(ramped).clamp(0, 1)
      textureStore(write, ivec2(x, y), vec4(press, gx, gz, 1)).toStack()
    })
  })
  const toB = step(texture(texA), texB)().compute(N * N) as unknown as ComputeNode
  const toA = step(texture(texB), texA)().compute(N * N) as unknown as ComputeNode
  /** Which texture holds this frame's field. */
  let latest: 'A' | 'B' = 'A'

  const arr = stamps.array as THREE.Vector4[]
  /** This frame's nearest pressers. Allocated ONCE at its cap and filled by
   *  index: the old shape pushed a fresh object literal per body per frame
   *  and `Object.assign`d another to replace one, which is a garbage rate
   *  proportional to the horde for a list that never outgrows `MAX_STAMPS`. */
  const near = Array.from({ length: MAX_STAMPS }, () => ({ d: 0, x: 0, z: 0, r: 0 }))
  let nearLen = 0
  const next = new THREE.Vector2()

  const api: PressField = {
    node,
    origin,
    size: M,
    enabled: false,
    update(v, world, dt) {
      if (!api.enabled) return
      // The window under the camera, snapped to whole texels.
      const cam = v.camera.position
      next.set(Math.floor((cam.x - M / 2) / TEXEL) * TEXEL, Math.floor((cam.z - M / 2) / TEXEL) * TEXEL)
      prevOrigin.value.copy(origin.value)
      origin.value.copy(next)
      decay.value = Math.exp(-dt / RECOVER)
      attack.value = 1 - Math.exp(-dt / ATTACK)
      // This frame's pressers: every entity's root body that is real and
      // near — a capsule's radius and a stride's worth around it (a 0.3 m
      // margin pressed a disc too small to read past the feet), a hull's
      // half-extent.
      nearLen = 0
      for (const ent of world.entities.values()) {
        const rec = world.bodies.get(bodyIdOf(ent.id, 0))
        if (!rec || rec.fixed || rec.sensor || rec.ghosted) continue
        const dx = rec.currPos[0] - cam.x
        const dz = rec.currPos[2] - cam.z
        const d = dx * dx + dz * dz
        if (d > RANGE * RANGE) continue
        const he = halfExtentsOf(rec.geom)
        const r = Math.max(he[0], he[2]) + 0.45
        let slot = -1
        if (nearLen < MAX_STAMPS) slot = nearLen++
        else {
          let far = 0
          for (let k = 1; k < nearLen; k++) if (near[k]!.d > near[far]!.d) far = k
          if (near[far]!.d > d) slot = far
        }
        if (slot < 0) continue
        const s = near[slot]!
        s.d = d
        s.x = rec.currPos[0]
        s.z = rec.currPos[2]
        s.r = r
      }
      for (let k = 0; k < nearLen; k++) arr[k]!.set(near[k]!.x, near[k]!.z, near[k]!.r, 1)
      count.value = nearLen
      // Read the last frame's field, write this frame's, and point the grass
      // at what was just written.
      if (latest === 'A') {
        computeView(v, toB)
        latest = 'B'
        node.value = texB
      } else {
        computeView(v, toA)
        latest = 'A'
        node.value = texA
      }
    },
  }
  return api
}

function makeTex(): StorageTexture {
  const t = new StorageTexture(N, N)
  t.type = THREE.HalfFloatType
  t.format = THREE.RGBAFormat
  t.generateMipmaps = false
  // A Texture's default is to flip on upload; a storage texture is written
  // by coordinate and read by uv, and those must agree.
  t.flipY = false
  t.minFilter = THREE.LinearFilter
  t.magFilter = THREE.LinearFilter
  t.wrapS = THREE.ClampToEdgeWrapping
  t.wrapT = THREE.ClampToEdgeWrapping
  return t
}
