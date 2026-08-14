import * as THREE from 'three'
import type { EntityInst, SimWorld } from '@schizo/engine'
import type { ModelSkin, Views } from '../def'
import { sampleBodyPose, type PrimPools } from './pools'

/**
 * GLB model skins (ViewDef.model): drape a loaded model over an entity's
 * replicated parts. The sim is untouched — prim colliders remain the physics
 * truth and the server never loads assets. Poses use the ONE shared
 * interpolation convention (sampleBodyPose) plus the spin/steer render
 * override, anchored PRE-geomRot: a skinned part can never jitter against a
 * prim part under the error-decay smoothing, because both read the same
 * numbers. Async by design: prims draw until the asset resolves (the prim
 * look IS the fallback), then the mapped parts' instances hide.
 */

interface Binding {
  /** Group driven to the part's body pose each frame. */
  group: THREE.Group
  bodyId: number
}

interface ModelInst {
  bindings: Binding[]
  hiddenBodies: number[]
  root: THREE.Group
}

type GLTFLike = { scene: THREE.Group }
type Loader = { loadAsync(url: string): Promise<GLTFLike> }

export class ModelSync {
  private instances = new Map<number, ModelInst>()
  private pending = new Set<number>()
  private cache = new Map<string, Promise<GLTFLike>>()
  private loader: Loader | null = null
  private loaderPromise: Promise<Loader> | null = null
  private tPos = new THREE.Vector3()
  private tQuat = new THREE.Quaternion()
  private tOv = new THREE.Quaternion()

  constructor(
    private scene: THREE.Scene,
    private views: Views,
    private pools: PrimPools,
    /** Injectable for headless tests; defaults to three's GLTFLoader. */
    loader?: Loader,
  ) {
    if (loader) this.loader = loader
  }

  private async loaderReady(): Promise<Loader> {
    if (this.loader) return this.loader
    this.loaderPromise ??= import('three/addons/loaders/GLTFLoader.js').then((m) => {
      this.loader = new m.GLTFLoader() as unknown as Loader
      return this.loader
    })
    return this.loaderPromise
  }

  private load(src: string): Promise<GLTFLike> {
    let p = this.cache.get(src)
    if (!p) {
      p = this.loaderReady().then((l) => l.loadAsync(src))
      this.cache.set(src, p)
    }
    return p
  }

  frame(world: SimWorld, alpha: number): void {
    for (const ent of world.entities.values()) {
      const model = this.views[ent.defName]?.model
      if (!model) continue
      if (!this.instances.has(ent.id) && !this.pending.has(ent.id)) {
        this.pending.add(ent.id) // reserve while the async load runs
        void this.bind(world, ent, model)
      }
    }
    for (const [id, inst] of this.instances) {
      if (!world.entities.has(id)) {
        this.drop(id, inst)
        continue
      }
      for (const b of inst.bindings) {
        const rec = world.bodies.get(b.bodyId)
        if (!rec) continue
        sampleBodyPose(rec, alpha, this.tPos, this.tQuat)
        const ov = this.pools.renderRotOf(b.bodyId)
        if (ov) this.tQuat.multiply(this.tOv.set(ov[0], ov[1], ov[2], ov[3]))
        b.group.position.copy(this.tPos)
        b.group.quaternion.copy(this.tQuat)
      }
    }
  }

  private async bind(world: SimWorld, ent: EntityInst, model: ModelSkin): Promise<void> {
    let gltf: GLTFLike
    try {
      gltf = await this.load(model.src)
    } catch (err) {
      console.error(`model skin failed to load (${model.src}) — keeping prims:`, err)
      return
    }
    // The entity may have despawned while the asset streamed in.
    if (!world.entities.has(ent.id)) {
      this.pending.delete(ent.id)
      return
    }

    const sceneClone = gltf.scene.clone(true)
    const rootPart = model.root ?? ent.partIds.keys().next().value!
    const inst: ModelInst = { bindings: [], hiddenBodies: [], root: new THREE.Group() }
    this.scene.add(inst.root)

    const fit = (obj: THREE.Object3D): THREE.Object3D => {
      // Visual-only fit wrapper: scale/offset/rot in the part's body frame.
      const wrap = new THREE.Group()
      if (model.scale) wrap.scale.setScalar(model.scale)
      if (model.offset) wrap.position.set(model.offset[0], model.offset[1], model.offset[2])
      if (model.rot) wrap.quaternion.set(model.rot[0], model.rot[1], model.rot[2], model.rot[3])
      wrap.add(obj)
      return wrap
    }

    const bindTo = (partName: string, obj: THREE.Object3D): void => {
      const bodyId = ent.partIds.get(partName)
      if (bodyId === undefined) {
        console.warn(`model skin for '${ent.defName}': no part '${partName}'`)
        return
      }
      // The node's authored origin IS the part anchor (pre-geomRot body
      // frame) — zero its scene-graph transform; the group carries the pose.
      obj.position.set(0, 0, 0)
      obj.quaternion.identity()
      const group = new THREE.Group()
      group.add(fit(obj))
      inst.root.add(group)
      inst.bindings.push({ group, bodyId })
    }

    for (const [nodeName, partName] of Object.entries(model.nodeMap ?? {})) {
      const node = sceneClone.getObjectByName(nodeName)
      if (!node) {
        console.warn(`model skin for '${ent.defName}': no GLB node '${nodeName}'`)
        continue
      }
      node.removeFromParent()
      bindTo(partName, node)
    }
    bindTo(rootPart, sceneClone)

    // Mapped parts stop drawing prims; unmapped parts keep theirs (mixing
    // is fine — that's the async fallback contract, permanently).
    const hide =
      model.hideParts === 'all'
        ? [...ent.partIds.keys()]
        : (model.hideParts ?? [rootPart, ...Object.values(model.nodeMap ?? {})])
    for (const partName of hide) {
      const bodyId = ent.partIds.get(partName)
      if (bodyId === undefined) continue
      this.pools.hide(bodyId)
      inst.hiddenBodies.push(bodyId)
    }

    this.pending.delete(ent.id)
    this.instances.set(ent.id, inst)
  }

  private drop(id: number, inst: ModelInst): void {
    for (const bodyId of inst.hiddenBodies) this.pools.unhide(bodyId)
    inst.root.removeFromParent()
    this.instances.delete(id)
  }
}
