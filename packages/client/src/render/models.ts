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

/**
 * What a model skin needs from the rig, and nothing more.
 *
 * `drawnRootOf` because a held weapon is not drawn where its body streams,
 * and `hiddenEntities` because a skinned entity that ALSO has a rig must stop
 * drawing its bones — the prim build is the load-time fallback and, for a
 * weapon, the thing that carries the placement, so it is hidden rather than
 * deleted.
 */
interface RigLink {
  drawnRootOf(entityId: number): THREE.Matrix4 | null
  readonly hiddenEntities: Set<number>
}

interface Binding {
  /** Group driven to the part's body pose each frame. */
  group: THREE.Group
  bodyId: number
}

interface ModelInst {
  bindings: Binding[]
  hiddenBodies: number[]
  root: THREE.Group
  /** Set when this skin hid a rig's bones, so `drop` restores exactly what it
   *  took — an entity whose model unbinds must draw its prims again. */
  hidRigBones: boolean
  /** Only for a skin that declared `clips` — null is the common case and the
   *  frame loop skips it entirely. */
  clips: ClipRunner | null
}

/** A model that animates ITSELF: its own clips, fired off the replicated
 *  action lane. See ModelSkin.clips. */
interface ClipRunner {
  mixer: THREE.AnimationMixer
  /** AnimAction id → the prepared one-shot. */
  byAction: Map<number, THREE.AnimationAction>
  /** Last `animActionSeq` seen, so a trigger is an EDGE rather than a level —
   *  the same lane and the same test a one-shot sound uses, which is what
   *  keeps a gun's bang and its slide on one edge across replicas. */
  seq: number
}

type GLTFLike = { scene: THREE.Group; animations?: THREE.AnimationClip[] }
type Loader = { loadAsync(url: string): Promise<GLTFLike> }


/** Does this subtree carry a skeleton? Decides the clone strategy above. */
const hasSkin = (root: THREE.Object3D): boolean => {
  let found = false
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) found = true
  })
  return found
}

/** three's own rebinding clone, inlined rather than imported: SkeletonUtils is
 *  an addon and this is the whole of what we need from it — clone the graph,
 *  then repoint every SkinnedMesh at the CLONED bones by name. */
const skeletonClone = (source: THREE.Object3D): THREE.Group => {
  const clone = source.clone(true) as THREE.Group
  const boneByName = new Map<string, THREE.Bone>()
  clone.traverse((o) => {
    if ((o as THREE.Bone).isBone) boneByName.set(o.name, o as THREE.Bone)
  })
  const sourceMeshes: THREE.SkinnedMesh[] = []
  source.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) sourceMeshes.push(o as THREE.SkinnedMesh)
  })
  let i = 0
  clone.traverse((o) => {
    const sm = o as THREE.SkinnedMesh
    if (!sm.isSkinnedMesh) return
    const src = sourceMeshes[i++]
    if (!src) return
    const bones = src.skeleton.bones.map((b) => boneByName.get(b.name) ?? b)
    sm.bind(new THREE.Skeleton(bones, src.skeleton.boneInverses), sm.bindMatrix)
  })
  return clone
}

/**
 * Prepare one one-shot per declared action. Clips are resolved by NAME and a
 * missing one warns rather than throws: an asset swapped for a version without
 * the clip should draw a gun that does not cycle, not break the world.
 */
const makeClipRunner = (
  clips: Record<number, string>,
  scene: THREE.Object3D,
  animations: THREE.AnimationClip[] | undefined,
  ent: EntityInst,
): ClipRunner | null => {
  if (!animations || animations.length === 0) {
    console.warn(`model skin for '${ent.defName}': declared clips, but the GLB has none`)
    return null
  }
  const mixer = new THREE.AnimationMixer(scene)
  const byAction = new Map<number, THREE.AnimationAction>()
  for (const [id, name] of Object.entries(clips)) {
    const clip = animations.find((c) => c.name === name)
    if (!clip) {
      console.warn(`model skin for '${ent.defName}': no clip '${name}' in the GLB`)
      continue
    }
    const action = mixer.clipAction(clip)
    // Clamped one-shot: an action lane is a fire-and-forget event, so the
    // clip runs once and HOLDS its last frame rather than snapping back —
    // `reset()` on the next trigger is what returns it to the start, which
    // also makes rapid fire re-trigger cleanly instead of queueing.
    action.setLoop(THREE.LoopOnce, 1)
    action.clampWhenFinished = true
    byAction.set(Number(id), action)
  }
  if (byAction.size === 0) return null
  return { mixer, byAction, seq: ent.animActionSeq ?? 0 }
}

export class ModelSync {
  private instances = new Map<number, ModelInst>()
  private pending = new Set<number>()
  private cache = new Map<string, Promise<GLTFLike>>()
  private loader: Loader | null = null
  private loaderPromise: Promise<Loader> | null = null
  private tPos = new THREE.Vector3()
  private tQuat = new THREE.Quaternion()
  private tOv = new THREE.Quaternion()
  private tScl = new THREE.Vector3()

  /**
   * The rig, when there is one — asked for the DRAWN root of a static-rig
   * entity (a wielded weapon is seated in the chest frame or placed in camera
   * space, and neither is where its body streams; see
   * `RigRenderer.drawnRoot`). Optional so a world with no rig, and the
   * headless tests, construct exactly as before.
   */
  private rig: RigLink | null = null

  constructor(
    private scene: THREE.Scene,
    private views: Views,
    private pools: PrimPools,
    /** Injectable for headless tests; defaults to three's GLTFLoader. */
    loader?: Loader,
  ) {
    if (loader) this.loader = loader
  }

  /** Wire the rig in after construction — the two are built in either order
   *  by the app, and only this direction of the dependency is real. */
  useRig(rig: RigLink): void {
    this.rig = rig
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

  frame(world: SimWorld, alpha: number, dt = 0): void {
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
      // A static-rig entity the rig placed this frame is drawn from ITS
      // matrix, not from the streamed body pose. Only ever true for a weapon
      // being held; everything else takes the path below unchanged.
      const placed = this.rig?.drawnRootOf(id) ?? null
      for (const b of inst.bindings) {
        if (placed) {
          placed.decompose(this.tPos, this.tQuat, this.tScl)
          b.group.position.copy(this.tPos)
          b.group.quaternion.copy(this.tQuat)
          continue
        }
        const rec = world.bodies.get(b.bodyId)
        if (!rec) continue
        sampleBodyPose(rec, alpha, this.tPos, this.tQuat)
        const ov = this.pools.renderRotOf(b.bodyId)
        if (ov) this.tQuat.multiply(this.tOv.set(ov[0], ov[1], ov[2], ov[3]))
        b.group.position.copy(this.tPos)
        b.group.quaternion.copy(this.tQuat)
      }
      // A model that animates ITSELF. Nothing here runs for a skin without
      // `clips`, which is every skin in the world today — the null check IS
      // the opt-out, so a truck pays nothing for a pistol's slide.
      const c = inst.clips
      if (c === null) continue
      const seq = world.entities.get(id)!.animActionSeq ?? 0
      if (seq !== c.seq) {
        c.seq = seq
        const action = c.byAction.get(world.entities.get(id)!.animAction ?? 0)
        // `reset()` before `play()` so firing again mid-clip restarts it
        // rather than doing nothing — a clamped LoopOnce that has finished
        // will not play again on its own.
        if (action) action.reset().play()
      }
      if (dt > 0) c.mixer.update(dt)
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

    // **A skinned mesh cannot be `.clone()`d.** three's clone copies the mesh
    // and the bone Object3Ds but leaves the copy's skeleton pointing at the
    // ORIGINAL bones, so every instance of the model animates whichever one
    // was posed last — and with one instance it looks like it works. Anything
    // with a skeleton goes through SkeletonUtils, which rebinds.
    const sceneClone = hasSkin(gltf.scene) ? skeletonClone(gltf.scene) : gltf.scene.clone(true)
    const rootPart = model.root ?? ent.partIds.keys().next().value!
    const inst: ModelInst = { bindings: [], hiddenBodies: [], root: new THREE.Group(), clips: null, hidRigBones: false }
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

    if (model.clips !== undefined) inst.clips = makeClipRunner(model.clips, sceneClone, gltf.animations, ent)
    // The bones stop DRAWING (zero scale) and keep being posed, so the rig's
    // placement and everything that measures the silhouette still work. Only
    // now, at bind — before this the prims are the fallback the player sees.
    if (this.rig && this.views[ent.defName]?.rig) {
      this.rig.hiddenEntities.add(ent.id)
      inst.hidRigBones = true
    }

    this.pending.delete(ent.id)
    this.instances.set(ent.id, inst)
  }

  private drop(id: number, inst: ModelInst): void {
    if (inst.hidRigBones) this.rig?.hiddenEntities.delete(id)
    for (const bodyId of inst.hiddenBodies) this.pools.unhide(bodyId)
    inst.root.removeFromParent()
    this.instances.delete(id)
  }
}
