import * as THREE from 'three'
import { MeshBasicNodeMaterial } from 'three/webgpu'
import { attribute, texture } from 'three/tsl'
import type { EntityInst, SimWorld, V3 } from '@schizo/engine'
import type { SkidMark, Views } from '../def'
import { PARKED, colorToLinear, skidTexture } from './puff'
import type { VehicleFxState } from './vehicleFx'

/**
 * Ground skid marks (ViewDef.skid) — soft, textured tire tracks laid where a
 * wheel slips + is grounded, darkening with tire HEAT and fading over `life`.
 * Derived from the shared VehicleFxState; nothing rides the wire.
 *
 * BLENDING: normal ALPHA blend of a dark desaturated rubber colour through a
 * soft-edged, ribbed tread texture (puff.skidTexture) — so a mark reads as a
 * consistent semi-transparent scuff on ANY terrain (subtle on dark tarmac, more
 * visible on light concrete) and its soft edges melt into the ground. This
 * replaces the old MultiplyBlending, which multiplied the surface colour and so
 * swung between near-black and washed-grey with the sun/surface and never
 * blended. Per-instance opacity (heat × remaining life) rides a custom
 * `aAlpha` instanced attribute read by the material's `opacityNode` (a TSL
 * MeshBasicNodeMaterial — the seam the deferred soft-particle smoke shares).
 *
 * A mark is NOT body-tracked — laid once at a world point and frozen. One
 * InstancedMesh of flat quads (one draw call) over a RING BUFFER (`cap`, oldest
 * overwritten). Segments span last→current so consecutive ones abut into a
 * continuous ribbed streak.
 *
 * GROUND-TRUTHED: the contact point, its normal, and the surface tag come from
 * the per-wheel down-probe (VehicleFxState). So marks (a) never appear in the
 * air — an airborne wheel has `contact: null` and lays nothing, killing the
 * old jump-apex / flipped-truck phantoms; (b) lie FLAT on slopes — each quad is
 * oriented to the probed surface normal, not a fixed world +Y; and (c) are
 * SURFACE-CONDITIONAL — `surfaces` is a per-terrain tint allow-list (rubber-dark
 * on tarmac, browner on dirt, none on water/untagged). Width tapers with the
 * heat-strength so a light scuff runs thinner than a hot burnout. Marks past
 * the LOD cutoff aren't laid (invisible anyway).
 */

const SEGMENT_SPACING = 0.15 // m between laid segments
const LIFT = 0.012 // m above the contact point to beat z-fighting
const LOD_FAR = 130 // m — don't lay marks past this
const MAX_OPACITY = 0.72 // peak alpha of a fresh hot mark (kept < 1 so it stays a scuff, not paint)
/**
 * Alpha below which a fragment is DISCARDED rather than blended (ADR 0041).
 * A mark is a quad with no normal attribute, so on the AO tiers its soft
 * transparent edges would otherwise overwrite the normal buffer and GTAO
 * would multiply a dark rectangle over every tyre track.
 */
const ALPHA_CUTOFF = 0.02


interface Resolved {
  wheels: string[]
  slipThreshold: number
  heatGate: number
  minSpeed: number
  width: number
  life: number
  cap: number
}

interface SkidInst {
  def: Resolved
  mesh: THREE.InstancedMesh
  aAlpha: THREE.InstancedBufferAttribute // per-instance opacity (heat × remaining)
  aTint: THREE.InstancedBufferAttribute // per-instance rubber colour (per surface), vec3
  age: Float32Array
  strength: Float32Array // per-instance heat-darkness set at lay time, 0..1
  head: number // ring cursor
  last: Map<string, V3 | null>
  /** Per-surface mark colour (linear rgb) — the `surfaces` allow-list; null
   *  means "mark every grounded surface with baseTint". */
  tints: Map<string, [number, number, number]> | null
  baseTint: [number, number, number]
}

/** Per-surface mark policy (headless-testable). With a `tints` allow-list, only
 *  its surfaces mark (untagged/unlisted → null = no mark); without one, every
 *  grounded surface marks with `baseTint`. */
export function skidTint(
  tints: Map<string, [number, number, number]> | null,
  baseTint: [number, number, number],
  surface: string | undefined,
): [number, number, number] | null {
  if (!tints) return baseTint
  return surface !== undefined ? tints.get(surface) ?? null : null
}

export class SkidSync {
  private instances = new Map<number, SkidInst>()
  private m = new THREE.Matrix4()
  private basis = new THREE.Matrix4() // per-segment orientation from (travel, normal, width)
  private pos = new THREE.Vector3()
  private quat = new THREE.Quaternion()
  private scale = new THREE.Vector3()
  private vN = new THREE.Vector3() // surface normal
  private vT = new THREE.Vector3() // travel tangent (in the surface plane)
  private vZ = new THREE.Vector3() // width axis (normal × tangent)

  constructor(
    private scene: THREE.Scene,
    private views: Views,
    private camera: THREE.Camera,
  ) {}

  frame(world: SimWorld, dt: number, fx: VehicleFxState): void {
    for (const ent of world.entities.values()) {
      const skid = this.views[ent.defName]?.skid
      if (skid && !this.instances.has(ent.id)) this.instances.set(ent.id, this.bind(skid))
    }
    for (const [id, inst] of this.instances) {
      const ent = world.entities.get(id)
      if (!ent) {
        this.scene.remove(inst.mesh)
        inst.mesh.dispose()
        this.instances.delete(id)
        continue
      }
      this.update(ent, inst, fx, dt)
    }
  }

  private update(ent: EntityInst, inst: SkidInst, fx: VehicleFxState, dt: number): void {
    const a = inst.aAlpha.array as Float32Array
    let dirty = false
    // Fade every live mark (opacity = heat-strength × remaining life), and
    // PARK the one that just ran out. One test decides both: `remain === 0` is
    // this file's only definition of expired.
    //
    // Parking is not tidiness. The mesh draws its whole ring every frame —
    // `count` is the cap and a faded slot is never compacted out — so a mark
    // left at full size after its alpha hit zero still runs its quad through
    // the rasterizer and samples the tread texture for every fragment, all of
    // it thrown away by the blend. On a car that has been drifting, that is
    // 255 stale quads under the live one. A zero-scale matrix collapses the
    // quad to a point instead, and a LIVE mark is untouched.
    for (let i = 0; i < inst.age.length; i++) {
      if (inst.age[i] >= inst.def.life) continue
      inst.age[i] += dt
      const remain = inst.age[i] >= inst.def.life ? 0 : 1 - inst.age[i] / inst.def.life
      a[i] = inst.strength[i] * remain * MAX_OPACITY
      if (remain === 0) inst.mesh.setMatrixAt(i, PARKED)
      dirty = true
    }
    // Lay new segments per wheel — GROUNDED (probe hit) + slipping + on a
    // markable surface + near enough to see. Airborne wheels lay nothing.
    const vfx = fx.get(ent.id)
    const c = this.camera.position
    const speed = vfx?.speed ?? 0 // a faster slide lays a slightly darker line
    for (const w of inst.def.wheels) {
      const ws = vfx?.wheels[w]
      const tint = ws?.grounded && ws.contact ? this.tintFor(inst, ws.surface) : null
      // Lay ONLY when the tyre is genuinely breaking loose: grounded + slipping
      // past the threshold + HOT enough (heat gate) + at real pace (minSpeed —
      // no launch-wheelspin marks pulling away from a stop). Airborne / untagged
      // surface → none.
      if (
        !ws ||
        !ws.grounded ||
        !ws.contact ||
        speed < inst.def.minSpeed ||
        ws.slip < inst.def.slipThreshold ||
        ws.heat < inst.def.heatGate ||
        !tint
      ) {
        inst.last.set(w, null)
        continue
      }
      const cur = ws.contact
      // LOD: keep continuity but don't lay marks too far to matter.
      if (Math.hypot(cur[0] - c.x, cur[1] - c.y, cur[2] - c.z) >= LOD_FAR) {
        inst.last.set(w, cur)
        continue
      }
      const prev = inst.last.get(w) ?? null
      if (!prev) {
        inst.last.set(w, cur)
        continue
      }
      const dx = cur[0] - prev[0]
      const dy = cur[1] - prev[1]
      const dz = cur[2] - prev[2]
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz)
      if (dist < SEGMENT_SPACING) continue
      // Strength RAMPS with tire heat (no flat floor) — a brief slip past the
      // gate lays a faint scuff; a sustained lockup / burnout darkens toward a
      // solid black line. SPEED adds a small bonus so a fast slide reads blacker.
      const strength = Math.min(1, 0.1 + ws.heat * 0.9 + 0.12 * Math.min(1, speed / 18))
      this.laySegment(inst, a, prev, cur, dist, strength, ws.normal ?? UP, tint)
      inst.last.set(w, cur)
      dirty = true
    }
    if (dirty) {
      inst.aAlpha.needsUpdate = true
      inst.aTint.needsUpdate = true
      inst.mesh.instanceMatrix.needsUpdate = true
    }
  }

  /** The rubber tint for a surface, or null if this vehicle doesn't mark it. */
  private tintFor(inst: SkidInst, surface: string | undefined): [number, number, number] | null {
    return skidTint(inst.tints, inst.baseTint, surface)
  }

  private laySegment(
    inst: SkidInst,
    a: Float32Array,
    prev: V3,
    cur: V3,
    dist: number,
    strength: number,
    normal: V3,
    tint: [number, number, number],
  ): void {
    const i = inst.head
    inst.head = (inst.head + 1) % inst.age.length
    // Orient the quad to the ground: local +Y = surface normal, +X = travel
    // direction projected into the surface plane, +Z = width. So a mark lies
    // flat on a slope instead of clipping through it.
    const n = this.vN.set(normal[0], normal[1], normal[2])
    if (n.lengthSq() < 1e-8) n.set(0, 1, 0)
    else n.normalize()
    const t = this.vT.set(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2])
    t.addScaledVector(n, -t.dot(n)) // strip the normal component → in-plane travel
    if (t.lengthSq() < 1e-8) t.set(1, 0, 0).addScaledVector(n, -n.x) // travel ∥ normal fallback
    t.normalize()
    const z = this.vZ.crossVectors(t, n).normalize() // width axis, right-handed (t × n)
    this.basis.makeBasis(t, n, z)
    this.quat.setFromRotationMatrix(this.basis)
    // Midpoint, lifted along the NORMAL to beat z-fighting on any slope.
    this.pos.set(
      (prev[0] + cur[0]) / 2 + n.x * LIFT,
      (prev[1] + cur[1]) / 2 + n.y * LIFT,
      (prev[2] + cur[2]) / 2 + n.z * LIFT,
    )
    const width = inst.def.width * (0.6 + 0.4 * strength) // light scuffs run thinner
    this.scale.set(dist + width * 0.5, 1, width) // overlap neighbours a touch
    this.m.compose(this.pos, this.quat, this.scale)
    inst.mesh.setMatrixAt(i, this.m)
    inst.age[i] = 0
    inst.strength[i] = strength
    a[i] = strength * MAX_OPACITY
    const tc = inst.aTint.array as Float32Array
    tc[i * 3] = tint[0]
    tc[i * 3 + 1] = tint[1]
    tc[i * 3 + 2] = tint[2]
  }

  private bind(skid: SkidMark): SkidInst {
    const def: Resolved = {
      wheels: skid.wheels,
      slipThreshold: skid.slipThreshold ?? 5,
      heatGate: skid.heatGate ?? 0.1,
      minSpeed: skid.minSpeed ?? 0,
      width: skid.width ?? 0.34,
      life: skid.life ?? 16,
      cap: skid.cap ?? 256,
    }
    const geo = new THREE.PlaneGeometry(1, 1)
    geo.rotateX(-Math.PI / 2) // flat in XZ, normal +Y; local X = length, Z = width
    const aAlpha = new THREE.InstancedBufferAttribute(new Float32Array(def.cap), 1)
    aAlpha.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aAlpha', aAlpha)
    const aTint = new THREE.InstancedBufferAttribute(new Float32Array(def.cap * 3), 3)
    aTint.setUsage(THREE.DynamicDrawUsage)
    geo.setAttribute('aTint', aTint)
    // Dark desaturated rubber scuff, alpha-blended through the soft tread
    // texture; per-instance colour (surface tint) + opacity from attributes.
    const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
    mat.alphaTest = ALPHA_CUTOFF // ADR 0041
    mat.colorNode = attribute('aTint', 'vec3')
    mat.opacityNode = texture(skidTexture()).a.mul(attribute('aAlpha', 'float'))
    // Per-surface tint allow-list (rubber-dark on tarmac, browner on dirt, …);
    // absent → mark every grounded surface with the base tint (back-compat).
    const baseTint = colorToLinear(skid.color ?? 0x2c2622)
    let tints: Map<string, [number, number, number]> | null = null
    if (skid.surfaces) {
      tints = new Map()
      for (const [name, hex] of Object.entries(skid.surfaces)) tints.set(name, colorToLinear(hex))
    }
    const mesh = new THREE.InstancedMesh(geo, mat, def.cap)
    mesh.frustumCulled = false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    // Park every instance invisible (alpha 0, zero scale, off-screen).
    for (let i = 0; i < def.cap; i++) mesh.setMatrixAt(i, PARKED)
    mesh.instanceMatrix.needsUpdate = true
    this.scene.add(mesh)
    const last = new Map<string, V3 | null>()
    for (const w of def.wheels) last.set(w, null)
    return {
      def,
      mesh,
      aAlpha,
      aTint,
      age: new Float32Array(def.cap).fill(def.life),
      strength: new Float32Array(def.cap),
      head: 0,
      last,
      tints,
      baseTint,
    }
  }
}

const UP: V3 = [0, 1, 0] // fallback normal when a probe hit lacks one (never, in practice)
