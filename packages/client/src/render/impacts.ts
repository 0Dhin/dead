import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { attribute, texture } from 'three/tsl'
import type { V3 } from '@schizo/engine'
import { PARKED, colorToLinear, puffTexture } from './puff'
import type { ImpactKind } from './fx'

/**
 * The marks a shot leaves behind (ADR 0067): bullet holes and ejected brass.
 * Both are createApp-driven off the same two shot feeds ShotFX uses (the
 * local gun's exact script state, remote guns' derived probe), and both are
 * PERMANENCE — the Vlambeer lesson the impact puffs can't teach: a fight you
 * can read off the wall after it is over.
 *
 * Bullet holes are `skids.ts`'s recipe verbatim: ONE InstancedMesh of flat
 * quads over a ring buffer (oldest overwritten), per-instance alpha + tint
 * attributes on a TSL basic material, laid once at a world point and frozen.
 * They are laid ONLY on hits the sim marked `still` (fixed scenery/ground) —
 * a world-space decal on a crate would hang in the air the moment the crate
 * moved.
 *
 * Casings are a small ring of instanced brass boxes with the cheapest physics
 * that reads: gravity, one floor height probed at spawn (the caller's ray),
 * a damped bounce or two, a settle, and a shrink-out. Render-side
 * Math.random is fine here — nothing feeds back into the sim.
 */

// --- Bullet holes
const HOLE_CAP = 192 // ring size; ~19 magazines of pistol fire before the first hole is reused
const HOLE_SIZE = 0.055 // m — base quad, scaled by the weapon's ShotSpec.hole
const HOLE_LIFE = 45 // s a hole stays…
const HOLE_FADE = 10 // …and the tail of that it spends fading
const HOLE_LIFT = 0.008 // m along the normal past skid LIFT's z-fighting lesson
const HOLE_OPACITY = 0.85
/**
 * Alpha below which a fragment is DISCARDED rather than blended (ADR 0041).
 * A hole is a quad with no normal attribute, so on the AO tiers the empty
 * corners of the radial would otherwise overwrite the normal buffer and GTAO
 * would paint a dark square around every bullet hole.
 */
const ALPHA_CUTOFF = 0.02

/** Per-kind scorch tint — dark takes of the surface's own family, so a hole
 *  reads as damage IN the material rather than a sticker on it. */
const HOLE_TINT: Record<ImpactKind, number> = {
  flesh: 0x2a0f0c, // unused (flesh is never `still`) but the table stays total
  dust: 0x33291d,
  concrete: 0x2b2a26,
  metal: 0x121419,
  wood: 0x2e1f10,
  splash: 0x203a48, // unused (water heals) but the table stays total
  // Pale, not scorched: a round through glazing reads as crazing, and a
  // dark blot on a bright pane reads as a sticker.
  glass: 0xc8d6dd,
}

// --- Casings
const CASING_CAP = 64 // rifle at 10/s lives 3.5 s → ~35 live worst case; headroom for two guns
const CASING_LIFE = 3.5 // s on the ground before the shrink-out
const CASING_OUT = 0.35 // s of shrink
const CASING_SIZE: V3 = [0.009, 0.009, 0.022] // m — pistol brass; ShotSpec.casing.size scales it
const CASING_TINT = 0xc9a24a
const CASING_HDR = 1.25 // a faint glint over the bloom floor, not a tracer
const CASING_BOUNCE = 0.35 // vertical restitution of the floor hit
const CASING_FLOOR_DRAG = 0.55 // horizontal speed kept per bounce
const CASING_REST_VY = 0.5 // m/s below which the brass stops bouncing and lies

export class BulletHoles {
  private mesh: THREE.InstancedMesh
  private aAlpha: THREE.InstancedBufferAttribute
  private aTint: THREE.InstancedBufferAttribute
  private age = new Float32Array(HOLE_CAP).fill(HOLE_LIFE)
  private head = 0
  private m = new THREE.Matrix4()
  private pos = new THREE.Vector3()
  private quat = new THREE.Quaternion()
  private roll = new THREE.Quaternion()
  private scale = new THREE.Vector3()
  private vN = new THREE.Vector3()
  private tints = new Map<ImpactKind, [number, number, number]>()

  // `scene` is a plain parameter (FootstepFX's rule): the mesh is added here
  // and nothing reads it after — a property trips noUnusedLocals.
  constructor(scene: THREE.Scene) {
    const geo = new THREE.PlaneGeometry(1, 1) // faces +Z; +Z is aimed along the surface normal
    this.aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(HOLE_CAP), 1)
    this.aAlpha.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aAlpha', this.aAlpha)
    this.aTint = new THREE.InstancedBufferAttribute(new Float32Array(HOLE_CAP * 3), 3)
    this.aTint.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aTint', this.aTint)
    // The skid material shape: dark tint alpha-blended through the shared
    // soft radial, per-instance colour + opacity off attributes.
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    mat.alphaTest = ALPHA_CUTOFF // ADR 0041
    mat.colorNode = attribute('aTint', 'vec3')
    mat.opacityNode = texture(puffTexture()).a.mul(attribute('aAlpha', 'float'))
    this.mesh = new THREE.InstancedMesh(geo, mat, HOLE_CAP)
    this.mesh.frustumCulled = false
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    for (let i = 0; i < HOLE_CAP; i++) this.mesh.setMatrixAt(i, PARKED)
    this.mesh.instanceMatrix.needsUpdate = true
    scene.add(this.mesh)
    for (const k of Object.keys(HOLE_TINT) as ImpactKind[]) this.tints.set(k, colorToLinear(HOLE_TINT[k]))
  }

  /** Lay one hole. Caller gates on the sim's `still` — this trusts it. */
  add(point: V3, normal: V3, kind: ImpactKind, sizeScale = 1): void {
    const i = this.head
    this.head = (this.head + 1) % HOLE_CAP
    const n = this.vN.set(normal[0], normal[1], normal[2])
    if (n.lengthSq() < 1e-8) n.set(0, 1, 0)
    else n.normalize()
    this.quat.setFromUnitVectors(AXIS_Z, n)
    // A random roll about the normal so a burst into one wall doesn't tile.
    this.roll.setFromAxisAngle(n, Math.random() * Math.PI * 2)
    this.quat.premultiply(this.roll)
    this.pos.set(point[0] + n.x * HOLE_LIFT, point[1] + n.y * HOLE_LIFT, point[2] + n.z * HOLE_LIFT)
    const size = HOLE_SIZE * sizeScale * (0.85 + Math.random() * 0.3)
    this.scale.set(size, size, 1)
    this.m.compose(this.pos, this.quat, this.scale)
    this.mesh.setMatrixAt(i, this.m)
    this.mesh.instanceMatrix.needsUpdate = true
    this.age[i] = 0
    const a = this.aAlpha.array as Float32Array
    a[i] = HOLE_OPACITY
    const t = this.tints.get(kind) ?? this.tints.get('dust')!
    const tc = this.aTint.array as Float32Array
    tc[i * 3] = t[0]
    tc[i * 3 + 1] = t[1]
    tc[i * 3 + 2] = t[2]
    this.aAlpha.needsUpdate = true
    this.aTint.needsUpdate = true
  }

  /**
   * Age the ring: fade the last HOLE_FADE seconds of a hole's life, and PARK
   * the one that just ran out. `left <= 0` is the only definition of expired
   * here — the alpha and the collapsed quad are the same decision.
   *
   * Parking is what makes an old hole free rather than merely invisible. The
   * mesh draws all HOLE_CAP instances every frame (a ring is never compacted),
   * so a hole left at full size after its alpha reached zero still rasterizes
   * its quad and samples the radial for every fragment of it — work the blend
   * then throws away. Zero scale collapses it to a point; a live hole, fading
   * or not, keeps exactly the matrix it was laid with.
   */
  frame(dt: number): void {
    const a = this.aAlpha.array as Float32Array
    let dirty = false
    let parked = false
    for (let i = 0; i < HOLE_CAP; i++) {
      if (this.age[i] >= HOLE_LIFE) continue
      this.age[i] += dt
      const left = HOLE_LIFE - this.age[i]
      if (left <= 0) {
        a[i] = 0
        this.mesh.setMatrixAt(i, PARKED)
        parked = true
        dirty = true
      } else if (left < HOLE_FADE) {
        a[i] = HOLE_OPACITY * (left / HOLE_FADE)
        dirty = true
      }
    }
    if (dirty) this.aAlpha.needsUpdate = true
    if (parked) this.mesh.instanceMatrix.needsUpdate = true
  }
}

const AXIS_Z = new THREE.Vector3(0, 0, 1)

interface Casing {
  age: number // >= CASING_LIFE + CASING_OUT means idle
  vel: THREE.Vector3
  pos: THREE.Vector3
  quat: THREE.Quaternion
  spinAxis: THREE.Vector3
  spinRate: number // rad/s, decays on bounces
  floorY: number
  resting: boolean
  size: number
}

export class CasingFX {
  private mesh: THREE.InstancedMesh
  private slots: Casing[] = []
  private head = 0
  private m = new THREE.Matrix4()
  private scale = new THREE.Vector3()
  private dq = new THREE.Quaternion()

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BoxGeometry(CASING_SIZE[0], CASING_SIZE[1], CASING_SIZE[2])
    const mat = new THREE.MeshBasicMaterial({ color: CASING_TINT })
    mat.color.multiplyScalar(CASING_HDR)
    this.mesh = new THREE.InstancedMesh(geo, mat, CASING_CAP)
    this.mesh.frustumCulled = false
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    for (let i = 0; i < CASING_CAP; i++) this.mesh.setMatrixAt(i, PARKED)
    this.mesh.instanceMatrix.needsUpdate = true
    scene.add(this.mesh)
    for (let i = 0; i < CASING_CAP; i++) {
      this.slots.push({
        age: CASING_LIFE + CASING_OUT,
        vel: new THREE.Vector3(),
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
        spinAxis: new THREE.Vector3(1, 0, 0),
        spinRate: 0,
        floorY: -1000,
        resting: false,
        size: 1,
      })
    }
  }

  /** Throw one casing. `floorY` is the caller's one downward probe at the
   *  eject point (render-side ray) — the whole collision model. */
  spawn(pos: V3, vel: V3, floorY: number, size = 1): void {
    const c = this.slots[this.head]
    this.head = (this.head + 1) % CASING_CAP
    c.age = 0
    c.pos.set(pos[0], pos[1], pos[2])
    c.vel.set(vel[0], vel[1], vel[2])
    c.quat.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
    c.spinAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize()
    c.spinRate = 14 + Math.random() * 18 // fast tumble out of the port
    c.floorY = floorY
    c.resting = false
    c.size = size
  }

  frame(dt: number): void {
    let dirty = false
    for (let i = 0; i < CASING_CAP; i++) {
      const c = this.slots[i]
      if (c.age >= CASING_LIFE + CASING_OUT) continue
      c.age += dt
      dirty = true
      if (!c.resting) {
        c.vel.y -= 9.8 * dt
        c.pos.addScaledVector(c.vel, dt)
        this.dq.setFromAxisAngle(c.spinAxis, c.spinRate * dt)
        c.quat.premultiply(this.dq)
        const rest = c.floorY + CASING_SIZE[1] * 0.6 * c.size
        if (c.pos.y < rest && c.vel.y < 0) {
          c.pos.y = rest
          if (-c.vel.y < CASING_REST_VY) {
            c.resting = true // lies where it stopped, mid-tumble — brass does
            c.spinRate = 0
          } else {
            c.vel.y = -c.vel.y * CASING_BOUNCE
            c.vel.x *= CASING_FLOOR_DRAG
            c.vel.z *= CASING_FLOOR_DRAG
            c.spinRate *= 0.5
          }
        }
      }
      // The shrink-out at end of life — cheaper than an alpha attribute and
      // reads as the brass simply being lost to the ground.
      const out = c.age > CASING_LIFE ? Math.max(0, 1 - (c.age - CASING_LIFE) / CASING_OUT) : 1
      const s = c.size * out
      this.scale.set(s, s, s)
      this.m.compose(c.pos, c.quat, this.scale)
      this.mesh.setMatrixAt(i, this.m)
      if (out === 0) c.age = CASING_LIFE + CASING_OUT // park idle
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true
  }
}
