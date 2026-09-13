import * as THREE from 'three'
import { DEFAULT_MORPH, deriveBodyDims, type BodyMorph, type EntityInst, type SimWorld } from '@schizo/engine'
import { attribute, int, ivec2, mat4, normalGeometry, positionGeometry, textureLoad, vec4 } from 'three/tsl'
import type { Views } from '../def'
import {
  avatarsEnabled,
  bindCore,
  DEFAULT_VRM_BONE_MAP,
  poseTargets,
  type AvatarSkin,
  type BoundVrmCore,
  type VrmLike,
  type VrmLoader,
} from './avatar'
import type { RigRenderer } from './rig'
import { yieldWarmWork } from './warm-batches'

/** Scratch for the crowd's feet-only hip correction (see `poseRowReference`). */
const _crowdLift = new THREE.Vector3()

/**
 * THE CROWD TIER (ADR 0046) — every zombie past the hero budget wears the
 * SAME skinned mesh in one instanced draw, its bone palette in a texture row
 * indexed by `instanceIndex`. No cloned scene subtree, no springs, no
 * per-body draw: the cost of a skinned crowd stops scaling with how many.
 *
 * HOW A BODY GETS ITS POSE — the K_j pure-math program (`buildKjProgram`):
 * one detached REFERENCE clone per src is bound through the hero's own
 * `bindCore` (same corrections, same fit, same everything), and at build time
 * the whole normalized→raw scene-graph walk is FOLDED into one constant per
 * joint; per frame, a palette row is quat math straight off the rig's posed
 * bone matrices — no Object3D is touched. The reference clone stays as the
 * PARITY ORACLE (`parityProbe` — the hero pipeline run against shared bones)
 * and as the shipping fallback for a VRM the fold refuses.
 *
 * WHAT IS DELIBERATELY NOT HERE (Phase 1): springs (hair/coat hold their
 * bind drape — judged at crowd distance, owed eyes); fingers (rest pose);
 * attach frames (crowd bodies wear no gear); dissolve (a retiring corpse —
 * `state.gone > 0` — is EXCLUDED so it falls back to the prim path, which
 * already fades); first person (always hero).
 *
 * THE UPLOAD IS A WHOLE TEXTURE, deliberately: attribute update-ranges
 * inflate ~20× on the WebGPU backend (docs/horde-procgen.md §5a post-mortem),
 * while a DataTexture upload is one writeTexture. Rows are STABLE — a body
 * keeps its row for its crowd lifetime via a slot free-list — because strided
 * bodies are not re-posed every frame and a shuffled row would hand one body
 * another body's stale pose.
 */

/** Palette capacity — crowd rows, and the instanced meshes' instance cap.
 *  256 × 54 joints × 4 texels × 16 B ≈ 0.9 MB resident, ~53 MB/s uploaded at
 *  60 fps — inside the measured whole-buffer budget the old pools paid. */
export const CROWD_CAP = 256
/** Beyond this the prim rig carries the body — same rationale as the hero
 *  drop radius (fog, far stride), one ring further out. */
const CROWD_MAX_M = 60
const CROWD_MAX_D2 = CROWD_MAX_M * CROWD_MAX_M
/** Pose stride by the rig's own LOD band, like the hero tier: near bodies
 *  every frame, mid every 2nd, far every 4th, staggered by id. */
const CROWD_STRIDE_MID = 2
const CROWD_STRIDE_FAR = 4

interface CrowdGroup {
  src: string
  ref: VrmLike
  core: BoundVrmCore
  faceFix: THREE.Quaternion
  faceYaw: number
  /** The reference's fit scale and the capsule height it was fitted to —
   *  per-body scale/hip are ratios off these (uniform-morph exact). */
  refScale: number
  refHeight: number
  refHip: number
  /** Raw skeleton bones in palette order, with `invBind × bindMatrix`
   *  premultiplied per bone (constant), so a palette row is world × that. */
  bones: THREE.Object3D[]
  invBindBind: THREE.Matrix4[]
  meshes: THREE.InstancedMesh[]
  palette: Float32Array
  tex: THREE.DataTexture
  /** Per row, the body's rigid motion since its palette was last written
   *  (ADR 0088) — one mat4 per row, identity on a fold frame, applied in the
   *  vertex stage so a row the stride skipped still moves every frame. */
  delta: Float32Array
  deltaTex: THREE.DataTexture
  /** Inverse of the rig's cumulative glide at each row's last fold: a later
   *  skip carries only what the rig glided AFTER the palette was written. */
  rowFoldInv: THREE.Matrix4[]
  /** id → stable palette row; freed rows recycle through the free-list. */
  rowOf: Map<number, number>
  freeRows: number[]
  /** Members drawn this frame, in instance order — instance i reads row
   *  `rowIndex[i]`, carried to the shader as a per-instance attribute. */
  rowIndex: THREE.InstancedBufferAttribute
  /** The K_j pure-math pose program (ADR 0046) — null means this VRM refused
   *  the fold and rows pose through the reference clone instead. */
  kj: KjProgram | null
}

/**
 * The palette-skinning override: geometry position/normal transformed by the
 * 4-bone blend fetched from this instance's palette row. The row rides a
 * per-instance attribute (stable rows ≠ instance order).
 *
 * TSL's TypeScript types cannot follow a dynamic node graph — the same
 * friction `post.view.ts` absorbs with its `asFloat`/`asVec4` casts — so this
 * builder is typed loosely and the real validator is the WGSL compile on
 * first render, which is where any graph mistake reports.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tsl = any

function crowdSkinNodes(tex: THREE.DataTexture, deltaTex: THREE.DataTexture): { positionNode: Tsl; normalNode: Tsl } {
  const row = int(attribute('crowdRow') as Tsl)
  // The row's GLIDE (ADR 0088): the body's rigid motion since this row's
  // palette was last written — identity on a fold frame — as one mat4 per
  // row in a second texture, so a row the stride skipped still moves every
  // frame and the palette's layout and writers are untouched.
  const glide: Tsl = mat4(
    textureLoad(deltaTex as Tsl, ivec2(int(0), row)),
    textureLoad(deltaTex as Tsl, ivec2(int(1), row)),
    textureLoad(deltaTex as Tsl, ivec2(int(2), row)),
    textureLoad(deltaTex as Tsl, ivec2(int(3), row)),
  )
  const boneMatrix = (bone: Tsl): Tsl => {
    const x = int(bone).mul(4)
    return mat4(
      textureLoad(tex as Tsl, ivec2(x, row)),
      textureLoad(tex as Tsl, ivec2(x.add(1), row)),
      textureLoad(tex as Tsl, ivec2(x.add(2), row)),
      textureLoad(tex as Tsl, ivec2(x.add(3), row)),
    )
  }
  const si = attribute('skinIndex') as Tsl
  const sw = attribute('skinWeight') as Tsl
  const blend = (v: Tsl): Tsl =>
    boneMatrix(si.x).mul(v).mul(sw.x)
      .add(boneMatrix(si.y).mul(v).mul(sw.y))
      .add(boneMatrix(si.z).mul(v).mul(sw.z))
      .add(boneMatrix(si.w).mul(v).mul(sw.w))
  const positionNode = glide.mul(blend(vec4(positionGeometry, 1))).xyz
  const normalNode = glide.mul(blend(vec4(normalGeometry, 0))).xyz.normalize()
  return { positionNode, normalNode }
}

/** One raw joint in the K_j program — see `buildKjProgram`. */
interface JointStep {
  /** Parent's index in the program (parents precede children); -1 = the ref
   *  scene root. */
  parent: number
  /** This joint's palette slot (index into `CrowdGroup.bones`), or -1 for an
   *  ancestor that skins no vertices itself. */
  palette: number
  restPos: THREE.Vector3
  restQ: THREE.Quaternion
  /** Mapped joints: the whole normalized→raw turn as ONE constant,
   *  K_j = c_j ∘ rawRestWorldQ_j (ADR 0046 §derivation 2), so the pose-time
   *  world rotation is a single multiply, driver ∘ K. Null = unmapped, which
   *  follows its parent: world = parentWorld ∘ restQ. */
  k: THREE.Quaternion | null
  /** Index into `KjProgram.drivers`; -1 when unmapped. */
  driver: number
  /** The one joint whose POSITION is driven: pelvis world + hip lift. */
  hips: boolean
}

interface KjProgram {
  joints: JointStep[]
  /** Per driver: the fy bone whose posed world matrix feeds it. (The bind's
   *  correction constant is already folded into each joint's K.) */
  drivers: { fyName: string }[]
  /** The driver whose matrix also positions the hips. */
  hipsDriver: number
  /** The ref scene root's own rest frame — the clone is detached, so root ∘
   *  chain IS world. Scale is NOT captured: the per-body fit `s` is it. */
  rootQ: THREE.Quaternion
  rootPos: THREE.Vector3
  /** Pose-time scratch, sized at build — the hot loop allocates nothing. */
  driveQ: THREE.Quaternion[]
  driveOk: boolean[]
  worldQ: THREE.Quaternion[]
  worldPos: THREE.Vector3[]
}

/**
 * THE K_j PURE-MATH POSE PATH (ADR 0046, "the derivations worth not
 * re-deriving"). The reference-clone path runs a whole scene-graph machine
 * per posed row — `poseTargets`' maintained-matrix walk, three-vrm's
 * normalized→raw transfer, a forced `updateMatrixWorld` over the entire
 * clone — measured at ~29 µs a body, ~2.2 ms a frame at horde-300. Every
 * step of it is CONSTANT except the fy driver rotations, so it folds: a
 * normalized bone's rest world rotation is identity, hence
 * rawWorldQ_j = normWorldQ_j ∘ rawRestWorldQ_j, and with
 * normWorldQ = faceFix ∘ fyWorldQ ∘ c_j the whole turn is one precomputed
 * K_j = c_j ∘ rawRestWorldQ_j per mapped joint. Unmapped joints ride their
 * parent (world = parentWorld ∘ restLocal); positions accumulate
 * parentPos + s·(parentQ · restLocalPos) under the uniform fit scale s; the
 * hips alone take a driven position (pelvis world + hip lift), the same rule
 * `poseTargets` applies.
 *
 * The reference path stays in the class as THE PARITY ORACLE — the hero
 * pipeline is the reference implementation (`parityProbe`, pinned headlessly
 * in avatar-crowd.test.ts and diffed live on a real VRM). Returns null —
 * reference path ships — for anything the fold cannot express: no raw-bone
 * access, a scaled joint, a bone outside the clone's scene, unmapped hips.
 */
const buildKjProgram = (
  ref: VrmLike,
  core: BoundVrmCore,
  skin: AvatarSkin,
  skeletonBones: THREE.Object3D[],
): KjProgram | null => {
  const humanoid = ref.humanoid
  if (!humanoid.getRawBoneNode) return null
  const map = skin.boneMap ?? DEFAULT_VRM_BONE_MAP
  const targetByFy = new Map<string, BoundVrmCore['targets'][number]>()
  for (const t of core.targets) targetByFy.set(t.fyName, t)
  const drivers: KjProgram['drivers'] = []
  const driven = new Map<THREE.Object3D, { c: THREE.Quaternion | null; driver: number; hips: boolean }>()
  let hipsDriver = -1
  for (const [fyName, vrmName] of Object.entries(map)) {
    const t = targetByFy.get(fyName)
    if (!t) continue
    const raw = humanoid.getRawBoneNode(vrmName)
    if (!raw) continue
    if (t.hips) hipsDriver = drivers.length
    driven.set(raw, { c: t.c, driver: drivers.length, hips: t.hips })
    drivers.push({ fyName })
  }
  if (hipsDriver < 0) return null
  // The node set: palette bones ∪ driven raws ∪ every ancestor up to the
  // scene root. A pre-order traverse then yields parents-first, which is the
  // program's evaluation order.
  const root = ref.scene
  const wanted = new Set<THREE.Object3D>()
  const addChain = (n: THREE.Object3D): boolean => {
    let cur: THREE.Object3D | null = n
    while (cur !== null && cur !== root) {
      wanted.add(cur)
      cur = cur.parent
    }
    return cur === root
  }
  for (const b of skeletonBones) if (!addChain(b)) return null
  for (const r of driven.keys()) if (!addChain(r)) return null
  const ordered: THREE.Object3D[] = []
  root.traverse((o) => {
    if (wanted.has(o)) ordered.push(o)
  })
  const index = new Map(ordered.map((o, i) => [o, i]))
  const paletteOf = new Map(skeletonBones.map((b, i) => [b, i]))
  // Raw rest WORLD rotations, root frame included, accumulated parents-first.
  const restWorld: THREE.Quaternion[] = []
  const joints: JointStep[] = []
  for (let i = 0; i < ordered.length; i++) {
    const o = ordered[i]!
    // The fold carries ONE uniform scale — a joint with its own rest scale
    // would need a scale chain. No VRM in the kit has one; refuse rather
    // than approximate, and the reference path ships for that model.
    if (Math.abs(o.scale.x - 1) + Math.abs(o.scale.y - 1) + Math.abs(o.scale.z - 1) > 1e-6) return null
    const parent = o.parent === root ? -1 : index.get(o.parent!)!
    const rw = (parent < 0 ? root.quaternion.clone() : restWorld[parent]!.clone()).multiply(o.quaternion)
    restWorld.push(rw)
    const d = driven.get(o)
    joints.push({
      parent,
      palette: paletteOf.get(o) ?? -1,
      restPos: o.position.clone(),
      restQ: o.quaternion.clone(),
      k: d ? (d.c ? rw.clone().premultiply(d.c) : rw.clone()) : null,
      driver: d ? d.driver : -1,
      hips: d?.hips ?? false,
    })
  }
  return {
    joints,
    drivers,
    hipsDriver,
    rootQ: root.quaternion.clone(),
    rootPos: root.position.clone(),
    driveQ: drivers.map(() => new THREE.Quaternion()),
    driveOk: drivers.map(() => false),
    worldQ: joints.map(() => new THREE.Quaternion()),
    worldPos: joints.map(() => new THREE.Vector3()),
  }
}

export class AvatarCrowd {
  private readonly groups = new Map<string, CrowdGroup>()
  private readonly building = new Set<string>()
  private readonly pendingBuilds = new Map<string, Promise<void>>()

  private startBuild(defName: string, morph: BodyMorph): Promise<void> {
    const pending = this.pendingBuilds.get(defName)
    if (pending) return pending
    this.building.add(defName)
    const job = this.build(defName, morph)
    this.pendingBuilds.set(defName, job)
    const clear = (): void => { this.pendingBuilds.delete(defName) }
    void job.then(clear, clear)
    return job
  }
  private frameNo = 0
  /** Reused membership scratch (hot-loop allocation rule). */
  private readonly members: number[] = []

  constructor(
    private readonly scene: THREE.Scene,
    private readonly views: Views,
    private readonly rig: RigRenderer,
    private readonly loader: VrmLoader,
    /** How many bodies this device dresses, ≤ {@link CROWD_CAP} (ADR 0116).
     *  Every buffer below is sized from it, so it is a BANDWIDTH number as
     *  much as a count: the palette is uploaded whole every frame, ~0.9 MB at
     *  256 rows. Clamped here, so a world asking for more gets the ceiling. */
    cap: number = CROWD_CAP,
  ) {
    this.cap = Math.max(1, Math.min(CROWD_CAP, Math.floor(cap)))
  }
  private readonly cap: number

  /** Ids the crowd is currently dressing — the prim pools hide these through
   *  the same `replacedEntities` seam the hero tier uses. */
  readonly dressed = new Set<number>()

  /**
   * `morph` is what the reference binds AT; other bodies scale off it by
   * capsule-height ratio (exact for uniform morphs — the variants' size
   * identity — approximate for per-region ones, which do not move hips). It is
   * a live body's morph on the lazy path, and `DEFAULT_MORPH` when `prewarm`
   * builds a def with nobody wearing it yet.
   */
  private async build(defName: string, morph: BodyMorph): Promise<void> {
    const view = this.views[defName]
    const skin = view?.avatar
    const rigDef = view?.rig
    if (!skin || !rigDef) return
    let ref: VrmLike
    try {
      ref = await this.loader(skin.src)
    } catch (err) {
      console.error(`crowd avatar failed to load (${skin.src}) — prims for this def:`, err)
      return // `building` stays set: a failed URL fails identically every frame
    }
    const core = bindCore(ref, rigDef, skin, morph, new Set())
    const refDims = deriveBodyDims(morph)

    // The raw skeleton: the skinned meshes' bones, palette order = skeleton
    // order. `combineSkeletons` ran at parse, so this is usually ONE mesh.
    const skinnedMeshes: THREE.SkinnedMesh[] = []
    ref.scene.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinnedMeshes.push(o as THREE.SkinnedMesh)
    })
    if (skinnedMeshes.length === 0) {
      this.building.delete(defName)
      return
    }
    const skeleton = skinnedMeshes[0]!.skeleton
    const J = skeleton.bones.length
    const invBindBind = skeleton.bones.map((_, i) => {
      // Palette convention: vertex_world = (boneWorld × invBind × bindMatrix) ×
      // position, with the instanced mesh at identity so world IS object space.
      const m = new THREE.Matrix4().copy(skeleton.boneInverses[i]!)
      return m.multiply(skinnedMeshes[0]!.bindMatrix)
    })

    const palette = new Float32Array(this.cap * J * 16)
    const tex = new THREE.DataTexture(palette, J * 4, this.cap, THREE.RGBAFormat, THREE.FloatType)
    tex.needsUpdate = true
    const delta = new Float32Array(this.cap * 16)
    for (let r = 0; r < this.cap; r++) _identity.toArray(delta, r * 16)
    const deltaTex = new THREE.DataTexture(delta, 4, this.cap, THREE.RGBAFormat, THREE.FloatType)
    deltaTex.needsUpdate = true

    const rowIndex = new THREE.InstancedBufferAttribute(new Float32Array(this.cap), 1)
    rowIndex.setUsage(THREE.DynamicDrawUsage)

    const nodes = crowdSkinNodes(tex, deltaTex)
    const meshes: THREE.InstancedMesh[] = []
    for (const sm of skinnedMeshes) {
      // Clone the material and override its vertex stage with the palette
      // skinning. MToonNodeMaterial is a NodeMaterial, so the seam exists; if
      // a material refuses the override on real hardware, the flag build is
      // where that gets found and iterated — headless cannot compile it.
      const mats = Array.isArray(sm.material) ? sm.material : [sm.material]
      const cloned = mats.map((m) => {
        const c = m.clone() as THREE.Material & { positionNode?: unknown; normalNode?: unknown }
        c.positionNode = nodes.positionNode
        c.normalNode = nodes.normalNode
        return c
      })
      const geom = sm.geometry.clone()
      geom.setAttribute('crowdRow', rowIndex)
      const inst = new THREE.InstancedMesh(geom, cloned.length === 1 ? cloned[0]! : cloned, this.cap)
      // Identity instance matrices, once — the palette carries the transform.
      inst.frustumCulled = false
    inst.matrixAutoUpdate = false
      // NO shadows in Phase 1, deliberately: the shadow pass may render with a
      // depth material that ignores `positionNode`, which would cast one giant
      // unskinned blob at the origin. Whether WebGPU's depth path honours the
      // override is checkable only on hardware — turn it on there, not here.
      inst.castShadow = false
      inst.receiveShadow = true
      inst.count = 0
      this.scene.add(inst)
      meshes.push(inst)
    }

    const kj = buildKjProgram(ref, core, skin, skeleton.bones)
    if (!kj) console.warn(`crowd ${defName}: VRM refused the K_j fold — reference-clone pose path (slower)`)
    this.groups.set(defName, {
      src: skin.src,
      ref,
      core,
      faceFix: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), skin.faceYaw ?? 0),
      faceYaw: skin.faceYaw ?? 0,
      refScale: ref.scene.scale.x,
      refHeight: refDims.capsuleHeight,
      refHip: core.hipOffsetY,
      bones: skeleton.bones,
      invBindBind,
      meshes,
      palette,
      tex,
      delta,
      deltaTex,
      rowFoldInv: Array.from({ length: this.cap }, () => new THREE.Matrix4()),
      rowOf: new Map(),
      freeRows: Array.from({ length: this.cap }, (_, i) => this.cap - 1 - i),
      rowIndex,
      kj,
    })
    this.building.delete(defName)
  }

  /**
   * Dress every eligible body the hero tier did not take. `isHero` must be
   * BOUND-only — never "bound or pending". Excluding pending ids was the
   * reported blink-of-nothing: for the frames an async hero bind takes, the
   * crowd had dropped the body while the un-dress sweep kept its prims hidden
   * because "the hero has it", and nobody drew it. The crowd dresses straight
   * through the pending window and hands over the frame the instance appears;
   * `avatar-crowd.test.ts` pins the invariant with a deliberately slow bind.
   */
  frame(world: SimWorld, isHero: (id: number) => boolean): void {
    this.frameNo++
    this.dressed.clear()
    // The gfx.avatars setting, polled per frame like the hero tier's own
    // gate: with 'Prims' chosen, eligibility is EMPTY, so every dressed body
    // departs through the ordinary exit overlap and the prims come back
    // gap-free — the same machinery, not a second teardown path.
    const on = avatarsEnabled()
    for (const [defName, group] of this.groups) {
      // ── Eligibility, then NEAREST-cap. Selection must be by distance, not
      // entity-map order: over the cap, map order churns membership as ids
      // enter and leave the ring, and every drop is a body handed back to the
      // prims — the flap the exit overlap below exists for, multiplied.
      const members = this.members
      members.length = 0
      this.rankD2.clear()
      if (on)
        for (const ent of world.entities.values()) {
          if (ent.defName !== defName) continue
          if (isHero(ent.id)) continue
          // A DISSOLVING body falls back to prims, which already fade — one
          // instanced skin cannot fade one of its instances. Note "dissolving"
          // and not "dead": a corpse now lies where it fell for 45 s
          // (`content/creatures/corpse.ts`), and the old `gone > 0` test went
          // true the tick it LANDED, so every body in a pile would have been
          // drawn as prim boxes for its whole life.
          if (this.rig.isFading(ent.id)) continue
          const d2 = this.rig.lodDist2Of(ent.id)
          if (d2 > CROWD_MAX_D2) continue
          if (this.rig.boneWorldOf(ent.id) === null) continue
          members.push(ent.id)
          this.rankD2.set(ent.id, d2)
        }
      if (members.length > this.cap) {
        members.sort(this.rankCmp)
        members.length = this.cap
      }
      const memberSet = this.memberSet
      memberSet.clear()
      for (const id of members) memberSet.add(id)

      // ── Departures FIRST, with an EXIT OVERLAP. `rig.frame` ran before this
      // pass, so a `replacedEntities.delete` here only shows prims NEXT frame
      // — a body dropped from the draw list now would be drawn by nobody for
      // one frame, which is the reported blink. So a departing body draws one
      // LAST crowd frame while its prims are already on the way back: overlap,
      // like the entry, never a gap. Its row frees at the end of this pass —
      // valid through this frame's draw, reusable next frame.
      const departing = this.departing
      departing.length = 0
      for (const [id] of group.rowOf) {
        if (!memberSet.has(id)) departing.push(id)
      }
      for (const id of departing) {
        this.freshRows.delete(id) // seated-then-departed before its first pose
        if (!isHero(id)) this.rig.replacedEntities.delete(id)
      }

      // Seat the arrived. Fresh bodies pose immediately whatever their stride.
      //
      // THE FREE LIST CAN RUN OUT: a departing body keeps its row until after
      // the draw list is built (the overlap that stops it blinking out), so on
      // a churning frame arrivals get `cap` minus the departing. Unreachable at
      // 256; routine at a phone's 32 — and `pop()` on an empty array is
      // `undefined`, a NaN row, and a TypeError that killed the frame. An
      // arrival with no row wears prims until next frame, which is invisible.
      for (const id of members) {
        if (!group.rowOf.has(id)) {
          const row = group.freeRows.pop()
          if (row === undefined) break
          group.rowOf.set(id, row)
          this.freshRows.add(id)
        }
      }

      let draw = 0
      let dirty = false
      let deltaDirty = false
      // Only a body that holds a row is drawn, and never past `this.cap`
      // instances. The boolean is load-bearing: `dressed` and
      // `replacedEntities` HIDE a body's prims, so marking an undrawn body
      // dressed would make it vanish rather than leave it in prims.
      const seat = (id: number): boolean => {
        const row = group.rowOf.get(id)
        if (row === undefined || draw >= this.cap) return false
        group.rowIndex.array[draw++] = row
        return true
      }
      for (let i = 0; i < members.length; i++) {
        const id = members[i]!
        if (!seat(id)) continue
        this.dressed.add(id)
        this.rig.replacedEntities.add(id)
        const row = group.rowOf.get(id)!

        // The rig's stride, staggered by id — a skipped body keeps its row,
        // and GLIDES it (ADR 0088): the row's delta is the body's motion since
        // its palette was written, read from the rig's cumulative glide.
        const band = this.rig.lodBandOf(id)
        const stride = band === 0 ? 1 : band === 1 ? CROWD_STRIDE_MID : CROWD_STRIDE_FAR
        if ((this.frameNo + id) % stride !== 0 && !this.freshRows.has(id)) {
          const cum = this.rig.glideCumOf(id)
          if (cum) {
            _pm.multiplyMatrices(cum, group.rowFoldInv[row]!)
            _pm.toArray(group.delta, row * 16)
            deltaDirty = true
          }
          continue
        }
        this.freshRows.delete(id)

        const ent = world.entities.get(id)
        const bones = ent && this.rig.boneWorldOf(id)
        if (!ent || !bones) continue

        this.fitOf(group, ent)
        const base = row * group.bones.length * 16
        if (group.kj) this.poseRowKj(group, group.kj, bones, this.fit.s, this.fit.hipLift, base, group.palette)
        else this.poseRowReference(group, bones, this.fit.s, this.fit.hipLift, base, group.palette)
        dirty = true
        // The palette is current: the row's glide resets, and the fold remembers
        // where the rig's cumulative glide stood so later skips carry only what
        // the rig applies after this.
        const cum = this.rig.glideCumOf(id)
        if (cum) group.rowFoldInv[row]!.copy(cum).invert()
        else group.rowFoldInv[row]!.identity()
        _identity.toArray(group.delta, row * 16)
        deltaDirty = true
      }
      // The exit-overlap draws: departing bodies (unless the hero took them —
      // it is already drawing those), on their still-valid rows.
      for (const id of departing) {
        if (isHero(id)) continue
        if (!seat(id)) continue
        this.dressed.add(id)
      }
      // Now the rows free — after the draw list was built against them.
      for (const id of departing) {
        const row = group.rowOf.get(id)!
        group.rowOf.delete(id)
        group.freeRows.push(row)
      }

      if (dirty) group.tex.needsUpdate = true
      if (deltaDirty) group.deltaTex.needsUpdate = true
      group.rowIndex.needsUpdate = true
      for (const m of group.meshes) m.count = draw
    }

    // Lazily build a group the first time an eligible body appears — not
    // while the setting says prims, so 'Prims' from boot never parses a VRM.
    // `prewarm` below is what keeps this off the gameplay path: by the time a
    // wave brings a def nobody has seen, its group is already built.
    if (on)
      for (const ent of world.entities.values()) {
        const view = this.views[ent.defName]
        if (!view?.avatar || !view.rig) continue
        if (this.groups.has(ent.defName) || this.building.has(ent.defName)) continue
        void this.startBuild(ent.defName, ent.morph).catch((error) => {
          console.warn('[schizo] crowd preparation failed:', error)
        })
      }
  }

  /**
   * Build a group for EVERY def that can wear one, before play (ADR 0124).
   *
   * The lazy path above builds on the frame a def's first body is drawn, and
   * that build is a VRM bind, a skeleton walk, a palette texture and a
   * skinned pipeline — tens of milliseconds, landing exactly when a wave
   * brings the first tank or the first tiny zombie into view. Doing them all
   * during the loading beat costs the same work at a moment nobody is
   * playing.
   *
   * Gated on the same setting as the lazy path: 'Prims' from boot must never
   * parse a VRM, which is what that setting is FOR on a weak machine.
   */
  async prewarm(world: SimWorld): Promise<void> {
    if (!avatarsEnabled()) return
    // A live body's morph where the world has one, so a def already on the
    // map binds exactly the reference the lazy path would have bound.
    const morphs = new Map<string, BodyMorph>()
    for (const ent of world.entities.values()) {
      if (!morphs.has(ent.defName)) morphs.set(ent.defName, ent.morph)
    }
    for (const defName of Object.keys(this.views)) {
      const view = this.views[defName]
      if (!view?.avatar || !view.rig) continue
      // A group already loading from a settle frame is work to await, not
      // evidence that the group is ready to compile.
      const pending = this.pendingBuilds.get(defName)
      if (pending) { await pending; continue }
      if (this.groups.has(defName) || this.building.has(defName)) continue
      await this.startBuild(defName, morphs.get(defName) ?? DEFAULT_MORPH)
      await yieldWarmWork()
    }
  }

  /** Per-body fit off the reference — uniform-morph exact ratios. ONE
   *  definition, shared by the shipping pose and `parityProbe`: the gate must
   *  measure exactly the fit that ships. Writes the reusable scratch (hot
   *  loop — no per-body object). */
  private readonly fit = { s: 0, hipLift: 0 }
  private fitOf(group: CrowdGroup, ent: EntityInst): void {
    const k = deriveBodyDims(ent.morph).capsuleHeight / group.refHeight
    this.fit.s = group.refScale * k
    this.fit.hipLift = group.refHip * k * (1 - this.rig.ragdollBlendOf(ent.id))
  }

  /** One palette row by K_j pure math — no Object3D is touched. `s` is the
   *  uniform world scale (refScale × body ratio), `hipLift` is
   *  hipOffsetY × onLegs in world metres, `base` the row's float offset. */
  private poseRowKj(
    group: CrowdGroup,
    prog: KjProgram,
    bones: ReadonlyMap<string, THREE.Matrix4>,
    s: number,
    hipLift: number,
    base: number,
    out: Float32Array,
  ): void {
    const { joints, drivers, driveQ, driveOk, worldQ, worldPos } = prog
    for (let d = 0; d < drivers.length; d++) {
      const m = bones.get(drivers[d]!.fyName)
      driveOk[d] = m !== undefined
      if (!m) continue
      driveQ[d]!.setFromRotationMatrix(m)
      if (group.faceYaw) driveQ[d]!.premultiply(group.faceFix)
    }
    const hipM = driveOk[prog.hipsDriver] ? bones.get(drivers[prog.hipsDriver]!.fyName) : undefined
    for (let j = 0; j < joints.length; j++) {
      const st = joints[j]!
      const pq = st.parent < 0 ? prog.rootQ : worldQ[st.parent]!
      const pp = st.parent < 0 ? prog.rootPos : worldPos[st.parent]!
      const wq = worldQ[j]!
      const wp = worldPos[j]!
      // A joint whose driver went missing follows its parent like an unmapped
      // one — rest-relative, never another body's stale pose.
      if (st.k !== null && driveOk[st.driver]) wq.copy(driveQ[st.driver]!).multiply(st.k)
      else wq.copy(pq).multiply(st.restQ)
      if (st.hips && hipM !== undefined) {
        wp.setFromMatrixPosition(hipM)
        wp.y += hipLift
      } else {
        wp.copy(st.restPos).multiplyScalar(s).applyQuaternion(pq).add(pp)
      }
      if (st.palette >= 0) {
        _pm.compose(wp, wq, _psc.setScalar(s)).multiply(group.invBindBind[st.palette]!)
        _pm.toArray(out, base + st.palette * 16)
      }
    }
  }

  /** The reference-clone path — the hero pipeline run against the shared
   *  clone: `poseTargets`, three-vrm's normalized→raw transfer, a full
   *  matrix-world pass, then the raw skeleton read out. THE PARITY ORACLE
   *  for the K_j program (ADR 0046: the hero path IS the reference
   *  implementation), and the shipping path for a VRM that refuses the fold. */
  private poseRowReference(
    group: CrowdGroup,
    bones: ReadonlyMap<string, THREE.Matrix4>,
    s: number,
    hipLift: number,
    base: number,
    out: Float32Array,
  ): void {
    group.ref.scene.scale.setScalar(s)
    // The crowd tier corrects FEET only: its bodies are the distant ones, they
    // never hang (the grip correction is the hero path's, gated on a move that
    // owns the body), and a vector per row would be an allocation per body.
    poseTargets(group.core.targets, group.faceFix, group.faceYaw, bones, _crowdLift.set(0, hipLift, 0))
    // Normalized → raw. NOT `ref.update(dt)`: that would also run the
    // springs, whose solve reads world matrices that are mid-rewrite here
    // — the crowd has no springs by design.
    group.ref.humanoid.update?.()
    group.ref.scene.updateMatrixWorld(true)
    // world × (invBind × bindMatrix) per bone into this body's row.
    for (let b = 0; b < group.bones.length; b++) {
      _pm.multiplyMatrices(group.bones[b]!.matrixWorld, group.invBindBind[b]!)
      _pm.toArray(out, base + b * 16)
    }
  }

  /**
   * ADR 0046's real gate, callable: pose one dressed body through BOTH paths
   * and return the largest |Δ| across its palette row — null when the body
   * is not dressed, has no pose input yet, or its group has no K_j program.
   * Headless pins call it per body; live, from the console on real hardware:
   * `__schizo.avatars.crowd?.parityProbe(__schizo.world, id)`.
   */
  parityProbe(world: SimWorld, id: number): number | null {
    for (const group of this.groups.values()) {
      if (!group.rowOf.has(id) || group.kj === null) continue
      const ent = world.entities.get(id)
      const bones = ent && this.rig.boneWorldOf(id)
      if (!ent || !bones) return null
      this.fitOf(group, ent)
      const n = group.bones.length * 16
      const kjOut = new Float32Array(n)
      const refOut = new Float32Array(n)
      this.poseRowKj(group, group.kj, bones, this.fit.s, this.fit.hipLift, 0, kjOut)
      this.poseRowReference(group, bones, this.fit.s, this.fit.hipLift, 0, refOut)
      let worst = 0
      for (let i = 0; i < n; i++) {
        const d = Math.abs(kjOut[i]! - refOut[i]!)
        if (d > worst) worst = d
      }
      return worst
    }
    return null
  }

  /** Distance ranking scratch — same shape as the hero tier's. */
  private readonly rankD2 = new Map<number, number>()
  private readonly rankCmp = (a: number, b: number): number =>
    (this.rankD2.get(a)! - this.rankD2.get(b)!) || (a - b)
  private readonly departing: number[] = []

  private readonly memberSet = new Set<number>()

  /** Rows seated this frame that must pose immediately, stride or not. */
  private readonly freshRows = new Set<number>()

  dispose(): void {
    for (const g of this.groups.values()) {
      for (const m of g.meshes) {
        this.scene.remove(m)
        m.geometry.dispose() // the crowd's clone — the template keeps its own
        m.dispose()
      }
      g.tex.dispose()
    }
    this.groups.clear()
  }
}

/** Module scratch for the palette write. */
const _pm = new THREE.Matrix4()
/** Never written — the identity a folded row's glide resets to. */
const _identity = new THREE.Matrix4()
const _psc = new THREE.Vector3()
