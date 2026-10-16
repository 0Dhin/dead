import * as THREE from 'three'
import type { EntityInst, Q4, SimWorld, V3, WieldViewmodel } from '@schizo/engine'
import type { ModelSkin, Views } from '../def'
import { sampleBodyPose, type PrimPools } from './pools'
import { SceneryBatches, type BatchRef } from './batches'
import type { AttachFrame } from './rig'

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
  /**
   * Placed once and then off the world-matrix walk entirely.
   *
   * Every binding is on a FIXED body (a tree, a rock, a building's skin), so
   * the pose it was placed at is the pose it will always have — and the
   * scatter alone is 357 of these, each wrapped in the five or six groups
   * `bind` builds, all composing the same matrix every frame. With
   * `matrixWorldAutoUpdate` off on the root three skips the whole subtree:
   * ~1,900 nodes out of a 4,700-node walk, for scenery that never moves.
   */
  static: boolean
  /**
   * Where this skin's meshes went once it was adopted into the shared
   * batches (ADR 0126), so a despawn hands the slots back. Empty for
   * everything that still draws as its own objects — a moving skin, and the
   * meshes `SceneryBatches` refused.
   */
  batchRefs: BatchRef[]
  /** Visual muzzle in the part frame (after align). FX leave this, not the sim pin. */
  muzzleLocal: V3 | null
  mixer: THREE.AnimationMixer | null
  byAction: Map<number, THREE.AnimationAction>
  actionSeq: number
}

type GLTFLike = { scene: THREE.Group; animations?: THREE.AnimationClip[] }
type Loader = { loadAsync(url: string): Promise<GLTFLike> }

const _g = new THREE.Vector3()
const _m = new THREE.Vector3()
const _src = new THREE.Vector3()
const _dst = new THREE.Vector3()
const _by = new THREE.Vector3()
const _up = new THREE.Vector3()
const _qg = new THREE.Quaternion()
const _R = new THREE.Quaternion()
const _roll = new THREE.Quaternion()

/** Put `align.grip` on the wieldable grip socket and aim the muzzle BONE
 *  axis along body −Z. Grip→muzzle is the handle-to-slide diagonal (this
 *  pistol: ~20° up) — using that as the bore pitches the barrel at the floor
 *  while shots stay on the look. Pick the muzzle bone axis closest to that
 *  vector instead. Roll = grip-bone +Y toward sights-up. */
export function alignBones(
  root: THREE.Object3D,
  align: { grip: string; muzzle: string },
  ent: EntityInst,
): { offset: V3; rot: Q4; muzzleLocal: V3 } | null {
  const grip = root.getObjectByName(align.grip)
  const muzzle = root.getObjectByName(align.muzzle)
  if (!grip || !muzzle) {
    console.warn(`model skin for '${ent.defName}': align missing '${align.grip}' or '${align.muzzle}'`)
    return null
  }
  root.updateMatrixWorld(true)
  grip.getWorldPosition(_g)
  muzzle.getWorldPosition(_m)
  const gripAt: V3 = ent.def.wieldable?.grip ?? [0, 0, 0]
  _src.copy(_m).sub(_g)
  if (_src.lengthSq() < 1e-10) return null
  _src.normalize()
  muzzle.getWorldQuaternion(_qg)
  // Closest signed bone axis to grip→muzzle = the bore, not the diagonal.
  let best = -1
  _dst.set(0, 0, 0)
  for (const ax of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as const) {
    _by.set(ax[0], ax[1], ax[2]).applyQuaternion(_qg)
    const d = _by.dot(_src)
    if (Math.abs(d) > best) {
      best = Math.abs(d)
      _dst.copy(_by)
      if (d < 0) _dst.negate()
    }
  }
  if (_dst.lengthSq() < 1e-10) return null
  _dst.normalize()
  _src.set(0, 0, -1)
  _R.setFromUnitVectors(_dst, _src)
  grip.getWorldQuaternion(_qg)
  _by.set(0, 1, 0).applyQuaternion(_qg).applyQuaternion(_R)
  _by.addScaledVector(_src, -_by.dot(_src))
  _up.set(0, 1, 0)
  if (_by.lengthSq() > 1e-10) {
    _roll.setFromUnitVectors(_by.normalize(), _up)
    _R.premultiply(_roll)
  }
  _m.applyQuaternion(_R)
  _g.applyQuaternion(_R)
  const offset: V3 = [gripAt[0] - _g.x, gripAt[1] - _g.y, gripAt[2] - _g.z]
  return {
    offset,
    rot: [_R.x, _R.y, _R.z, _R.w],
    muzzleLocal: [_m.x + offset[0], _m.y + offset[1], _m.z + offset[2]],
  }
}

export class ModelSync {
  /** gear id → who wears it and where. Rebuilt in `frame`, so `placeHolster`
   *  is one lookup rather than a walk of every entity per worn model. */
  private readonly holderOf = new Map<number, { wearer: EntityInst; slot: string }>()
  private instances = new Map<number, ModelInst>()
  private pending = new Set<number>()
  /** Bumped by `reset()` — see `AvatarSync.gen`. */
  private gen = 0
  private cache = new Map<string, Promise<GLTFLike>>()
  private loader: Loader | null = null
  private loaderPromise: Promise<Loader> | null = null
  private tPos = new THREE.Vector3()
  private tQuat = new THREE.Quaternion()
  private tOv = new THREE.Quaternion()
  /** The shared batches every static skin folds into (ADR 0126). Built
   *  here rather than passed in because its lifetime is this sync's: the
   *  batches exist to hold what `bind` produced. */
  private readonly batches: SceneryBatches | null

  constructor(
    private scene: THREE.Scene,
    private views: Views,
    private pools: PrimPools,
    /** Injectable for headless tests; defaults to three's GLTFLoader. */
    loader?: Loader,
    /**
     * `false` keeps every static skin as its own render objects (ADR 0126) —
     * the A/B dial `?crowdskin=off` and `?avatars=off` are, and for the same
     * reason: a render change that cannot be turned off cannot be blamed.
     * `createApp` reads `?batch=off`.
     */
    batching = true,
  ) {
    if (loader) this.loader = loader
    this.batches = batching ? new SceneryBatches(scene) : null
  }

  /** What the adopted scenery costs now — batches and the placements inside
   *  them. Read by `site/test/scenery-draws.test.ts`, which measures the shape
   *  of the submission rather than counting scene nodes. */
  get scenery(): { batches: number; instances: number; meshes: readonly THREE.BatchedMesh[] } {
    return this.batches === null
      ? { batches: 0, instances: 0, meshes: [] }
      : { batches: this.batches.count, instances: this.batches.instances, meshes: this.batches.meshes }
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

  frame(
    world: SimWorld,
    alpha: number,
    dt = 0,
    rig?: {
      glueToHand(weapon: EntityInst, pos: THREE.Vector3, rot: THREE.Quaternion): boolean
      aimBlendOf(entityId: number): number
      avatarBones: ReadonlyMap<number, ReadonlyMap<string, AttachFrame>>
    },
    fp?: { entity: number; pos: V3; quat: Q4 },
  ): void {
    for (const ent of world.entities.values()) {
      const model = this.views[ent.defName]?.model
      if (!model) continue
      if (!this.instances.has(ent.id) && !this.pending.has(ent.id)) {
        this.pending.add(ent.id)
        void this.bind(world, ent, model).catch((err) => {
          console.error(`model skin bind failed (${model.src ?? 'procedural'}):`, err)
          this.pending.delete(ent.id)
        })
      }
    }
    // Who wears what, once per frame — `placeHolster` used to walk every
    // entity's gear for every worn model, which is O(models × entities) for
    // an answer that is one map lookup.
    this.holderOf.clear()
    if (this.instances.size > 0) {
      for (const ent of world.entities.values()) {
        if (!ent.gear) continue
        for (const slot in ent.gear) {
          const gearId = ent.gear[slot]
          if (typeof gearId === 'number') this.holderOf.set(gearId, { wearer: ent, slot })
        }
      }
    }
    let fpGunId: number | undefined
    let fpVm: WieldViewmodel | undefined
    if (fp && typeof world.wieldPairsForTick === 'function') {
      for (const pair of world.wieldPairsForTick().values()) {
        if (pair.pawn.id === fp.entity) {
          fpGunId = pair.weapon.id
          fpVm = pair.weapon.def.wieldable?.viewmodel
          break
        }
      }
    }
    for (const [id, inst] of this.instances) {
      if (!world.entities.has(id)) {
        this.drop(id, inst)
        continue
      }
      if (inst.static) continue
      const ent = world.entities.get(id)
      for (const b of inst.bindings) {
        if (fp && fpVm && id === fpGunId) {
          // Hands are hidden while wielding. Stay on the authored viewmodel
          // so ADS cannot pull the mesh through the near plane onto a short arm.
          this.placeViewmodel(fpVm, fp, fp ? (rig?.aimBlendOf(fp.entity) ?? 0) : 0)
        } else if (this.placeHolster(world, id, alpha, rig?.avatarBones)) {
          // Worn: visual hip socket.
        } else {
          const rec = world.bodies.get(b.bodyId)
          if (!rec) continue
          sampleBodyPose(rec, alpha, this.tPos, this.tQuat)
          const ov = this.pools.renderRotOf(b.bodyId)
          if (ov) this.tQuat.multiply(this.tOv.set(ov[0], ov[1], ov[2], ov[3]))
          if (ent) rig?.glueToHand(ent, this.tPos, this.tQuat)
        }
        b.group.position.copy(this.tPos)
        b.group.quaternion.copy(this.tQuat)
      }
      // Every binding on a fixed body, none of them a viewmodel or worn:
      // place the subtree once and take it off the walk.
      if (!inst.mixer && inst.bindings.length > 0 && inst.bindings.every((b) => world.bodies.get(b.bodyId)?.fixed === true) && !this.holderOf.has(id)) {
        inst.root.updateMatrixWorld(true)
        inst.root.matrixWorldAutoUpdate = false
        inst.static = true
        // …and then it stops being scene objects at all (ADR 0126). The world
        // matrices are current on the line above, which is exactly what the
        // batch stores; anything it will not take stays in the subtree and
        // draws unchanged.
        inst.batchRefs = this.batches?.adopt(inst.root) ?? []
      }
      if (inst.mixer && ent) {
        const seq = ent.animActionSeq ?? 0
        if (seq !== inst.actionSeq) {
          inst.actionSeq = seq
          const act = inst.byAction.get(ent.animAction ?? 0)
          if (act) {
            act.reset()
            act.setLoop(THREE.LoopOnce, 1)
            act.clampWhenFinished = true
            act.play()
          }
        }
        inst.mixer.update(dt)
      }
    }
  }

  /** Visual muzzle in world space, or null when this entity has no model skin. */
  muzzleOf(id: number): V3 | null {
    const inst = this.instances.get(id)
    if (!inst?.muzzleLocal) return null
    const g = inst.bindings[0]?.group
    if (!g) return null
    this.tPos.set(inst.muzzleLocal[0], inst.muzzleLocal[1], inst.muzzleLocal[2])
    this.tPos.applyQuaternion(g.quaternion)
    this.tPos.add(g.position)
    return [this.tPos.x, this.tPos.y, this.tPos.z]
  }

  /** Holstered mesh rides the wearer's visual hip socket (PLAYER_SLOTS
   *  boneOffset), not the physics pin. The pin stays out past the capsule so
   *  the contact solver stays quiet; the deagle already draws here. Slim
   *  VRMs scale that offset by the published pelvis AttachFrame. */
  private placeHolster(
    world: SimWorld,
    id: number,
    alpha: number,
    avatarBones?: ReadonlyMap<number, ReadonlyMap<string, AttachFrame>>,
  ): boolean {
    const gun = world.entities.get(id)
    if (!gun) return false
    const holder = this.holderOf.get(id)
    if (!holder) return false
    const { wearer, slot } = holder
    const sd = wearer.def?.slots?.[slot]
    const off = sd?.boneOffset
    if (!off) return false
    const bodyId = wearer.partIds.get('body') ?? wearer.partIds.values().next().value
    const rec = bodyId !== undefined ? world.bodies.get(bodyId) : undefined
    if (!rec) return false
    sampleBodyPose(rec, alpha, _g, this.tQuat)
    const bone = sd.bone
    const af = bone ? avatarBones?.get(wearer.id)?.get(bone) : undefined
    const sx = af?.scale.x ?? 1
    const sy = af?.scale.y ?? 1
    const sz = af?.scale.z ?? 1
    this.tPos.set(off[0] * sx, off[1] * sy, off[2] * sz)
    this.tPos.applyQuaternion(this.tQuat)
    if (af) {
      this.tPos.applyQuaternion(af.rot)
      this.tPos.add(af.pos)
      this.tQuat.premultiply(af.rot)
    } else {
      this.tPos.add(_g)
    }
    const att = gun.def?.attach?.rot
    if (att) this.tQuat.multiply(this.tOv.set(att[0], att[1], att[2], att[3]))
    return true
  }

  private placeViewmodel(vm: WieldViewmodel, fp: { pos: V3; quat: Q4 }, aimW: number): void {
    const a = aimW
    const to = vm.aimPos ?? vm.pos
    this.tPos.set(
      vm.pos[0] + (to[0] - vm.pos[0]) * a,
      vm.pos[1] + (to[1] - vm.pos[1]) * a,
      vm.pos[2] + (to[2] - vm.pos[2]) * a,
    )
    this.tQuat.set(fp.quat[0], fp.quat[1], fp.quat[2], fp.quat[3])
    this.tPos.applyQuaternion(this.tQuat)
    this.tPos.x += fp.pos[0]
    this.tPos.y += fp.pos[1]
    this.tPos.z += fp.pos[2]
    const r = vm.rot
    const ra = vm.aimRot ?? r
    if (r || ra) {
      this.tOv.set(r?.[0] ?? 0, r?.[1] ?? 0, r?.[2] ?? 0, r?.[3] ?? 1)
      if (ra && ra !== r) {
        this.tQuat.set(ra[0], ra[1], ra[2], ra[3])
        this.tOv.slerp(this.tQuat, a)
      }
      this.tQuat.set(fp.quat[0], fp.quat[1], fp.quat[2], fp.quat[3]).multiply(this.tOv)
    }
  }

  private async bind(world: SimWorld, ent: EntityInst, model: ModelSkin): Promise<void> {
    const gen = this.gen
    let gltf: GLTFLike
    try {
      // A procedural skin is built from the params; a file is loaded once
      // and cloned per entity.
      if (model.make) gltf = model.make(ent.params) as GLTFLike
      else if (model.src !== undefined) gltf = await this.load(model.src)
      else throw new Error('a model skin needs `src` or `make`')
    } catch (err) {
      console.error(`model skin failed (${model.src ?? 'procedural'}) — keeping prims:`, err)
      this.pending.delete(ent.id)
      return
    }
    // A reset (the world was replaced) while the asset streamed in.
    if (gen !== this.gen) return
    // The entity may have despawned while the asset streamed in.
    if (!world.entities.has(ent.id)) {
      this.pending.delete(ent.id)
      return
    }

    // scene.clone(true) keeps the clone bound to the TEMPLATE skeleton, so a
    // skinned gun renders at world origin while the body is in the hand.
    // SkeletonUtils.clone remaps bones into the clone (same reason avatar.ts
    // never uses Object3D.clone on a VRM).
    const { clone } = await import('three/addons/utils/SkeletonUtils.js')
    const sceneClone = clone(gltf.scene)
    sceneClone.traverse((o) => {
      if ((o as THREE.SkinnedMesh).isSkinnedMesh) o.frustumCulled = false
    })
    // Identity the authored root so bone worlds are in the part frame,
    // then snap grip/muzzle onto the sim sockets if asked.
    sceneClone.position.set(0, 0, 0)
    sceneClone.quaternion.identity()
    const aligned = model.align ? alignBones(sceneClone, model.align, ent) : null
    const offset = model.offset ?? aligned?.offset
    const rot = model.rot ?? aligned?.rot
    const rootPart = model.root ?? ent.partIds.keys().next().value!
    const inst: ModelInst = {
      bindings: [],
      hiddenBodies: [],
      root: new THREE.Group(),
      static: false,
      batchRefs: [],
      muzzleLocal: aligned?.muzzleLocal ?? null,
      mixer: null,
      byAction: new Map(),
      actionSeq: -1,
    }
    this.scene.add(inst.root)

    const fit = (obj: THREE.Object3D): THREE.Object3D => {
      // Visual-only fit wrapper: scale/offset/rot in the part's body frame.
      const wrap = new THREE.Group()
      if (model.scale) wrap.scale.setScalar(model.scale)
      if (offset) wrap.position.set(offset[0], offset[1], offset[2])
      if (rot) wrap.quaternion.set(rot[0], rot[1], rot[2], rot[3])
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

    if (model.clips?.length && gltf.animations?.length) {
      inst.mixer = new THREE.AnimationMixer(sceneClone)
      for (const spec of model.clips) {
        const clip = gltf.animations.find((c) => c.name === spec.name)
        if (!clip) {
          console.warn(`model skin for '${ent.defName}': no clip '${spec.name}'`)
          continue
        }
        inst.byAction.set(spec.onAction, inst.mixer.clipAction(clip))
      }
    }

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
    inst.mixer?.stopAllAction()
    for (const bodyId of inst.hiddenBodies) this.pools.unhide(bodyId)
    if (inst.batchRefs.length > 0) {
      this.batches?.release(inst.batchRefs)
      inst.batchRefs = []
    }
    inst.root.removeFromParent()
    this.instances.delete(id)
  }

  /** How many skins are still loading. Zero means what is drawn is final —
   *  the studio's model bench waits on this before it measures the drawn
   *  shape, which is not knowable until the GLB is in. */
  get binding(): number {
    return this.pending.size
  }

  /**
   * Whether a bound skin is what is keeping this BODY hidden.
   *
   * `hideParts` is applied once, when the GLB lands — so a caller that hides
   * and re-shows prims of its own accord cannot recover the answer by looking
   * at the pool: unhide everything and the collision box a skin exists to
   * replace comes back, drawn through the mesh. The studio's model bench does
   * exactly that on its prims toggle, and this is what it asks first.
   */
  hidesBody(bodyId: number): boolean {
    for (const inst of this.instances.values()) if (inst.hiddenBodies.includes(bodyId)) return true
    return false
  }

  /** This entity's bound skin, for a caller that needs to MEASURE what is
   *  drawn. A skin replaces its prims (`hideParts`), so on a def like the
   *  combat pistol the colliders no longer bound the visible shape and this
   *  is the only thing that does. Null until the GLB lands. */
  rootOf(id: number): THREE.Object3D | null {
    return this.instances.get(id)?.root ?? null
  }

  /**
   * Drop every bound skin and forget the loader cache.
   *
   * The app never tears one of these down — it lives as long as the page. The
   * studio's model bench builds one PER SUBJECT, so without this the previous
   * subject's mesh stays parented to the scene, drawn over the next one.
   * `PhysDebug.dispose` exists for the same reason and was added the same way.
   */
  /**
   * The WORLD was replaced (joinMatch). Every binding goes: ids carry over
   * between worlds and name different things, so a sweep that only drops
   * MISSING ids would keep the old world's skins on whatever reuses them.
   * Unlike `dispose()` the load cache and the batches stay — same scene.
   */
  reset(): void {
    for (const [id, inst] of this.instances) this.drop(id, inst)
    this.instances.clear()
    this.pending.clear()
    this.gen++
  }

  dispose(): void {
    for (const [id, inst] of this.instances) this.drop(id, inst)
    this.pending.clear()
    this.cache.clear()
    // The batches own GPU buffers and textures of their own (ADR 0126), and
    // the studio builds a fresh sync per stage — without this, every rebuild
    // of the world tool leaks three multi-draw arenas.
    this.batches?.dispose()
  }
}
