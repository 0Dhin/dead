import * as THREE from 'three'
import { deriveBodyDims, type SimWorld } from '@schizo/engine'
import { attribute, int, ivec2, mat4, normalGeometry, positionGeometry, textureLoad, vec4 } from 'three/tsl'
import type { Views } from '../def'
import { bindCore, poseTargets, type BoundVrmCore, type VrmLike, type VrmLoader } from './avatar'
import type { RigRenderer } from './rig'

/**
 * THE CROWD TIER (ADR 0046) — every zombie past the hero budget wears the
 * SAME skinned mesh in one instanced draw, its bone palette in a texture row
 * indexed by `instanceIndex`. No cloned scene subtree, no springs, no
 * per-body draw: the cost of a skinned crowd stops scaling with how many.
 *
 * HOW A BODY GETS ITS POSE — parity with the hero tier by construction: one
 * detached REFERENCE clone per src is bound through the hero's own `bindCore`
 * (same corrections, same fit, same everything), and each crowd body poses
 * that reference through the hero's own `poseTargets` + `humanoid.update()`,
 * then its raw skeleton's world matrices are read into the palette. The crowd
 * IS the hero pipeline run against shared bones — only the scene-graph
 * residency and the springs are gone.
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
const CROWD_CAP = 256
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
  /** id → stable palette row; freed rows recycle through the free-list. */
  rowOf: Map<number, number>
  freeRows: number[]
  /** Members drawn this frame, in instance order — instance i reads row
   *  `rowIndex[i]`, carried to the shader as a per-instance attribute. */
  rowIndex: THREE.InstancedBufferAttribute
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

function crowdSkinNodes(tex: THREE.DataTexture): { positionNode: Tsl; normalNode: Tsl } {
  const row = int(attribute('crowdRow') as Tsl)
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
  const positionNode = blend(vec4(positionGeometry, 1)).xyz
  const normalNode = blend(vec4(normalGeometry, 0)).xyz.normalize()
  return { positionNode, normalNode }
}

export class AvatarCrowd {
  private readonly groups = new Map<string, CrowdGroup>()
  private readonly building = new Set<string>()
  private frameNo = 0
  /** Reused membership scratch (hot-loop allocation rule). */
  private readonly members: number[] = []

  constructor(
    private readonly scene: THREE.Scene,
    private readonly views: Views,
    private readonly rig: RigRenderer,
    private readonly loader: VrmLoader,
    /** Test seam only — the shipped cap is CROWD_CAP. */
    private readonly cap: number = CROWD_CAP,
  ) {}

  /** Ids the crowd is currently dressing — the prim pools hide these through
   *  the same `replacedEntities` seam the hero tier uses. */
  readonly dressed = new Set<number>()

  private async build(defName: string, world: SimWorld, morphEntId: number): Promise<void> {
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
    const ent = world.entities.get(morphEntId)
    if (!ent) {
      this.building.delete(defName)
      return
    }
    // The reference is bound at THIS body's morph; other bodies scale off it
    // by capsule-height ratio (exact for uniform morphs — the variants' size
    // identity — approximate for per-region ones, which do not move hips).
    const core = bindCore(ref, rigDef, skin, ent.morph, new Set())
    const refDims = deriveBodyDims(ent.morph)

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

    const palette = new Float32Array(CROWD_CAP * J * 16)
    const tex = new THREE.DataTexture(palette, J * 4, CROWD_CAP, THREE.RGBAFormat, THREE.FloatType)
    tex.needsUpdate = true

    const rowIndex = new THREE.InstancedBufferAttribute(new Float32Array(CROWD_CAP), 1)
    rowIndex.setUsage(THREE.DynamicDrawUsage)

    const nodes = crowdSkinNodes(tex)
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
      const inst = new THREE.InstancedMesh(geom, cloned.length === 1 ? cloned[0]! : cloned, CROWD_CAP)
      // Identity instance matrices, once — the palette carries the transform.
      inst.frustumCulled = false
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
      rowOf: new Map(),
      freeRows: Array.from({ length: CROWD_CAP }, (_, i) => CROWD_CAP - 1 - i),
      rowIndex,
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
    for (const [defName, group] of this.groups) {
      // ── Eligibility, then NEAREST-cap. Selection must be by distance, not
      // entity-map order: over the cap, map order churns membership as ids
      // enter and leave the ring, and every drop is a body handed back to the
      // prims — the flap the exit overlap below exists for, multiplied.
      const members = this.members
      members.length = 0
      this.rankD2.clear()
      for (const ent of world.entities.values()) {
        if (ent.defName !== defName) continue
        if (isHero(ent.id)) continue
        // A retiring corpse falls back to prims, which already dissolve.
        if (((ent.state as { gone?: number }).gone ?? 0) > 0) continue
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
      for (const id of members) {
        if (!group.rowOf.has(id)) {
          group.rowOf.set(id, group.freeRows.pop()!)
          this.freshRows.add(id)
        }
      }

      let draw = 0
      let dirty = false
      const seat = (id: number): void => {
        group.rowIndex.array[draw++] = group.rowOf.get(id)!
      }
      for (let i = 0; i < members.length; i++) {
        const id = members[i]!
        seat(id)
        this.dressed.add(id)
        this.rig.replacedEntities.add(id)

        // The rig's stride, staggered by id — a skipped body keeps its row.
        const band = this.rig.lodBandOf(id)
        const stride = band === 0 ? 1 : band === 1 ? CROWD_STRIDE_MID : CROWD_STRIDE_FAR
        if ((this.frameNo + id) % stride !== 0 && !this.freshRows.has(id)) continue
        this.freshRows.delete(id)

        const ent = world.entities.get(id)
        const bones = ent && this.rig.boneWorldOf(id)
        if (!ent || !bones) continue

        // Per-body fit off the reference: uniform-morph exact ratios.
        const dims = deriveBodyDims(ent.morph)
        const k = dims.capsuleHeight / group.refHeight
        group.ref.scene.scale.setScalar(group.refScale * k)
        const onLegs = 1 - this.rig.ragdollBlendOf(id)
        poseTargets(group.core.targets, group.faceFix, group.faceYaw, bones, group.refHip * k * onLegs)
        // Normalized → raw. NOT `ref.update(dt)`: that would also run the
        // springs, whose solve reads world matrices that are mid-rewrite here
        // — the crowd has no springs by design.
        group.ref.humanoid.update?.()
        group.ref.scene.updateMatrixWorld(true)

        // world × (invBind × bindMatrix) per bone into this body's row.
        const row = group.rowOf.get(id)!
        const base = row * group.bones.length * 16
        for (let b = 0; b < group.bones.length; b++) {
          _pm.multiplyMatrices(group.bones[b]!.matrixWorld, group.invBindBind[b]!)
          _pm.toArray(group.palette, base + b * 16)
        }
        dirty = true
      }
      // The exit-overlap draws: departing bodies (unless the hero took them —
      // it is already drawing those), on their still-valid rows.
      for (const id of departing) {
        if (isHero(id)) continue
        seat(id)
        this.dressed.add(id)
      }
      // Now the rows free — after the draw list was built against them.
      for (const id of departing) {
        const row = group.rowOf.get(id)!
        group.rowOf.delete(id)
        group.freeRows.push(row)
      }

      if (dirty) group.tex.needsUpdate = true
      group.rowIndex.needsUpdate = true
      for (const m of group.meshes) m.count = draw
    }

    // Lazily build a group the first time an eligible body appears.
    for (const ent of world.entities.values()) {
      const view = this.views[ent.defName]
      if (!view?.avatar || !view.rig) continue
      if (this.groups.has(ent.defName) || this.building.has(ent.defName)) continue
      this.building.add(ent.defName)
      void this.build(ent.defName, world, ent.id)
    }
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
