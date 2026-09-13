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
  texture,
  textureStore,
  uniform,
  uniformArray,
  vec2,
  vec4,
} from 'three/tsl'
import { bodyIdOf, type SimWorld } from '@schizo/engine'
import { computeView, type View } from '@schizo/client'
import { waterLevelAt, type TerrainRecipe } from '../terrain/kit'
import { halfExtentsOf } from './press.view'
import { asFloat, asVec4 } from './tsl.view'

/**
 * THE RIPPLE FIELD (ADR 0105) — the water's surface as a WAVE, not a pattern.
 *
 * The first wake was drawn off the grass's press field: a body's footprint
 * turned to foam, and rings faked as a sine of the press value. It read as a
 * white disc with stripes moving the wrong way, because a press value has no
 * physics in it — it is where a body IS, decaying. Water remembers where a
 * body WAS as a wave that travels, reflects off nothing and dies, and the
 * cheapest honest way to get that is to simulate it.
 *
 * So this is the textbook two-buffer wave equation on a storage texture that
 * rides under the camera like the press field does:
 *
 *   h′ = (2h − h₋₁ + c²∇²h) · damping
 *
 * Bodies at the surface push the height down where they are (a bow wave in
 * front, a trough behind, rings out of everything), an arrival at speed
 * pushes harder, and the surface reads the height's gradient as a normal and
 * its steepness as churn. One 256² compute per fixed 1/60 step, ~65k texels —
 * the press field's cost again, for rings that expand at the right speed,
 * cross each other and fade. A pool nobody is in sleeps (`SLEEP_AFTER`) and
 * pays nothing but the scan.
 *
 * Texel: R = height now, G = height last step, B/A = the gradient of R in
 * world x/z (so the surface reads a normal in one tap). The window snaps to
 * whole texels as the camera moves and the previous frame is re-read through
 * the offset, exactly as `press.view.ts` does — a wave stays where it is when
 * the camera walks.
 */

/** Texels per side and metres per side: 0.156 m texels over a 40 m window —
 *  a hand's width, fine enough that a 1 m ring is six texels across. */
const N = 256
const M = 40
const TEXEL = M / N
/**
 * Wave speed (m/s) and the per-step damping. 1.4 m/s is a small pool's
 * ripple; the stability bound is c·dt/dx < 1/√2, and at 60 Hz this sits at
 * 0.54 of it. Damping per step, so a ring dies over about two seconds.
 *
 * `DT` is a CONSTANT because the scheme's stability bound is a constant: a
 * step taken with the frame's own dt would go unstable the first time a frame
 * ran long. It used to be STEPPED once per frame, which made it a lie — the
 * waves ran at half speed on a 30 fps phone and fast on a 144 Hz panel. It is
 * now driven by the accumulator below, which is what makes the constant true.
 */
const SPEED = 1.4
const DT = 1 / 60
const DAMP = 0.988
const C2 = (SPEED * DT) / TEXEL
/**
 * The fixed-timestep clock. Real time accumulates, whole `DT`s come out, and
 * the remainder is carried — so the wave speed is the same at 30, 60 and
 * 144 Hz. Capped at two steps a frame: below 30 fps the field slows down
 * rather than spiralling (each extra step costs another 65,536-thread
 * compute, which is the wrong thing to spend on a device that is already
 * late), and banking the debt would make it sprint the moment the hitch
 * ended.
 */
const MAX_STEPS = 2
/**
 * Seconds with nothing stamping the field before it stops stepping. The
 * damping has taken a wake to ~11% of its height by then (0.988^180) at an
 * amplitude that starts at 8 mm, so what freezes is invisible — and a still
 * pool with nobody in it stops paying a compute a frame. The first stamp
 * wakes it on the same frame.
 */
const SLEEP_AFTER = 3
/**
 * How hard a body pushes the surface down per m/s of its speed, in metres
 * per STEP. Small on purpose, and MOVEMENT-only: a push applied every step
 * under a body that stays put integrates against the damping into a
 * standing dent (~80 steps' worth at 0.988), and the first cut put a
 * 0.4 m hole under a treading swimmer that the refraction read as a white
 * disc. A moving body leaves each push behind it, so the wake is a wave and
 * the resting body rings only when it arrives.
 */
const PUSH_PER_MS = 0.0014
const PUSH_MAX = 0.008
/** An arrival from above: the plunge, per m/s of fall, once. */
const PLUNGE_PER_MS = 0.004
const PLUNGE_MAX = 0.03
const MAX_STAMPS = 24
/** Bodies further than this from the camera never stamp (m). */
const RANGE = 24
/** m over the surface a body's bottom may sit and still count as in it. */
const SURFACE_SLACK = 0.12
/** m/s DOWN that makes an arrival a plunge rather than a wade-in. */
const PLUNGE_VY = 2.2

export interface RippleField {
  /** The field this frame — read it through `rippleAt`. */
  readonly node: ReturnType<typeof texture>
  readonly origin: UniformNode<'vec2', THREE.Vector2>
  readonly size: number
  /** Once per frame, before the draw: move the window, stamp, step. */
  update(view: View, world: SimWorld, recipe: TerrainRecipe | null, dt: number): void
  enabled: boolean
}

/** The field at a world xz: height in `.r`, its gradient in `.ba`. Faded to
 *  nothing over the window's last eighth, like the press field, so a ring
 *  never hits the window's edge as a wall. */
export const rippleAt = (field: RippleField, xz: Node<'vec2'>) => {
  const uv = xz.sub(field.origin).div(field.size)
  const off = uv.sub(0.5).abs()
  const rim = float(1).sub(off.x.max(off.y).sub(0.375).div(0.125).clamp(0, 1))
  return asVec4(field.node.sample(uv)).mul(rim)
}

export function makeRippleField(view: View): RippleField {
  const texA = makeTex()
  const texB = makeTex()
  const node = texture(texA)
  const origin = uniform(new THREE.Vector2())
  const prevOrigin = uniform(new THREE.Vector2())
  const stamps = uniformArray(Array.from({ length: MAX_STAMPS }, () => new THREE.Vector4()))
  const count = uniform(0, 'int')

  /**
   * One direction of the ping-pong: read `prev`, write `out`. Built twice,
   * once each way, for the reason `press.view.ts` gives — a compute captures
   * the storage texture it writes at build time.
   */
  const step = (prevNode: ReturnType<typeof texture>, write: StorageTexture) =>
    Fn(() => {
      const idx = int(instanceIndex)
      const x = idx.mod(N)
      const y = idx.div(N)
      If(idx.lessThan(N * N), () => {
        const wx = origin.x.add(float(x).add(0.5).mul(TEXEL))
        const wz = origin.y.add(float(y).add(0.5).mul(TEXEL))
        // Where this texel was in the previous window.
        const px = wx.sub(prevOrigin.x).div(TEXEL).sub(0.5)
        const py = wz.sub(prevOrigin.y).div(TEXEL).sub(0.5)
        const rpx = px.round()
        const rpy = py.round()
        const inside = rpx.greaterThanEqual(1).and(rpx.lessThan(N - 1)).and(rpy.greaterThanEqual(1)).and(rpy.lessThan(N - 1))
        const at = (dx: number, dy: number) =>
          asVec4(prevNode.load(ivec2(int(rpx.add(dx).clamp(0, N - 1)), int(rpy.add(dy).clamp(0, N - 1)))))
        const c = at(0, 0)
        const h = inside.select(asFloat(c.r), float(0))
        const hPrev = inside.select(asFloat(c.g), float(0))
        const l = inside.select(asFloat(at(-1, 0).r), float(0))
        const r = inside.select(asFloat(at(1, 0).r), float(0))
        const u = inside.select(asFloat(at(0, -1).r), float(0))
        const d = inside.select(asFloat(at(0, 1).r), float(0))
        const lap = l.add(r).add(u).add(d).sub(h.mul(4))
        // The step, then the sources: a body pushes the surface DOWN where it
        // stands, by a bump whose width is its own radius.
        const next = float(2).mul(h).sub(hPrev).add(lap.mul(C2 * C2)).mul(DAMP).toVar()
        Loop(count as unknown as number, ({ i }) => {
          const s = asVec4(stamps.element(i)) // x, z, radius, push
          const dist = vec2(wx.sub(s.x), wz.sub(s.y)).length().div(s.z)
          const bump = float(1).sub(dist.mul(dist)).max(0)
          next.subAssign(s.w.mul(bump.mul(bump)))
        })
        // The gradient of what was just computed, from the neighbours' OLD
        // heights: one step stale, which nothing can see, and it saves a
        // second pass.
        const gx = r.sub(l).div(2 * TEXEL)
        const gz = d.sub(u).div(2 * TEXEL)
        textureStore(write, ivec2(x, y), vec4(next, h, gx, gz)).toStack()
      })
    })
  const toB = step(texture(texA), texB)().compute(N * N) as unknown as ComputeNode
  const toA = step(texture(texB), texA)().compute(N * N) as unknown as ComputeNode
  let latest: 'A' | 'B' = 'A'

  const arr = stamps.array as THREE.Vector4[]
  /** This frame's stampers — allocated ONCE at its cap and filled by index,
   *  for the reason `press.view.ts`'s copy gives. */
  const near = Array.from({ length: MAX_STAMPS }, () => ({ d: 0, x: 0, z: 0, r: 0, push: 0 }))
  let nearLen = 0
  const next = new THREE.Vector2()
  /** Per body: was it in the water last frame — the plunge is an edge. */
  const wet = new Set<number>()
  /** The fixed-step clock's carry, and how long the field has gone unstamped. */
  let acc = 0
  let idle = SLEEP_AFTER

  const api: RippleField = {
    node,
    origin,
    size: M,
    enabled: false,
    update(v, world, recipe, dt) {
      if (!api.enabled || recipe === null) return
      // The clock first, so a frame that owes no step still does no work but
      // the gather — which is what says whether to wake up.
      acc = Math.min(acc + dt, DT * MAX_STEPS)
      const steps = Math.min(MAX_STEPS, Math.floor(acc / DT))
      const cam = v.camera.position
      next.set(Math.floor((cam.x - M / 2) / TEXEL) * TEXEL, Math.floor((cam.z - M / 2) / TEXEL) * TEXEL)
      nearLen = 0
      for (const ent of world.entities.values()) {
        const rec = world.bodies.get(bodyIdOf(ent.id, 0))
        if (!rec || rec.fixed || rec.sensor || rec.ghosted) continue
        const dx = rec.currPos[0] - cam.x
        const dz = rec.currPos[2] - cam.z
        const d2 = dx * dx + dz * dz
        if (d2 > RANGE * RANGE) continue
        const top = waterLevelAt(recipe, rec.currPos[0], rec.currPos[2])
        if (top === -Infinity) {
          wet.delete(rec.id)
          continue
        }
        const he = halfExtentsOf(rec.geom)
        const bottom = rec.currPos[1] - he[1]
        const inWater = bottom < top + SURFACE_SLACK && rec.currPos[1] + he[1] > top - 0.6
        if (!inWater) {
          wet.delete(rec.id)
          continue
        }
        const vx = (rec.currPos[0] - rec.prevPos[0]) * 60
        const vy = (rec.currPos[1] - rec.prevPos[1]) * 60
        const vz = (rec.currPos[2] - rec.prevPos[2]) * 60
        const speed = Math.sqrt(vx * vx + vz * vz)
        let push = Math.min(PUSH_MAX, speed * PUSH_PER_MS)
        if (!wet.has(rec.id)) {
          wet.add(rec.id)
          // The movement push is per STEP and so is already frame-rate proof
          // — 60 steps go by every second at any frame rate. The plunge is an
          // IMPULSE, applied once on the arrival edge, so it is divided by the
          // steps this frame will take or a 30 fps arrival would splash twice
          // as hard as a 60 fps one.
          if (vy < -PLUNGE_VY) push = Math.min(PLUNGE_MAX, push + (-vy * PLUNGE_PER_MS) / Math.max(1, steps))
        }
        if (push < 1e-5) continue
        const r = Math.max(he[0], he[2]) + 0.25
        let slot = -1
        if (nearLen < MAX_STAMPS) slot = nearLen++
        else {
          let far = 0
          for (let k = 1; k < nearLen; k++) if (near[k]!.d > near[far]!.d) far = k
          if (near[far]!.d > d2) slot = far
        }
        if (slot < 0) continue
        const s = near[slot]!
        s.d = d2
        s.x = rec.currPos[0]
        s.z = rec.currPos[2]
        s.r = r
        s.push = push
      }
      // Asleep until something stamps: a pool nobody is in decays to nothing
      // and then costs a scan, not a compute.
      idle = nearLen > 0 ? 0 : idle + dt
      if (idle >= SLEEP_AFTER) {
        // Asleep: the clock does not bank time it is not spending, or the
        // first frame back would take the whole cap in one go.
        acc = 0
        return
      }
      if (steps === 0) return
      acc -= steps * DT
      prevOrigin.value.copy(origin.value)
      origin.value.copy(next)
      for (let k = 0; k < nearLen; k++) arr[k]!.set(near[k]!.x, near[k]!.z, near[k]!.r, near[k]!.push)
      count.value = nearLen
      for (let n = 0; n < steps; n++) {
        // The window moves once a frame, not once a step: the second step of a
        // slow frame reads the field it just wrote, in place.
        if (n === 1) prevOrigin.value.copy(origin.value)
        if (latest === 'A') {
          computeView(v, toB)
          latest = 'B'
          node.value = texB
        } else {
          computeView(v, toA)
          latest = 'A'
          node.value = texA
        }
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
  t.flipY = false
  t.minFilter = THREE.LinearFilter
  t.magFilter = THREE.LinearFilter
  t.wrapS = THREE.ClampToEdgeWrapping
  t.wrapT = THREE.ClampToEdgeWrapping
  return t
}
