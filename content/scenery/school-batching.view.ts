import { Box3, Vector3, DynamicDrawUsage, InstancedMesh, Matrix4, Mesh, Object3D, Scene, type Material, type BufferGeometry, type BufferAttribute, type InterleavedBufferAttribute } from 'three'

import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { installSchoolBundles } from './school-bundles.view'
import { schoolBundlesWanted } from '../world/school-profile.view'
import type { WebGPURenderer } from 'three/webgpu'

export const schoolBatchingWanted = (search: string) => new URLSearchParams(search).get('schoolBatch') !== 'off'

const CELL = 12 // Room-sized batches preserve useful frustum culling outdoors.
const materialOf = (mesh: Mesh): Material | undefined => Array.isArray(mesh.material)
  ? mesh.material.length === 1 ? mesh.material[0] : undefined : mesh.material

function category(object: Object3D): string {
  for (let o: Object3D | null = object; o; o = o.parent) {
    const name = o.name.replaceAll('_', ' ')
    if (/foliage/i.test(name)) return 'foliage'
    // Keep layered clock bodies/faces together on the normal render path.
    if (/wall clock/i.test(name)) return 'clock'
    if (/window|interactive sash/i.test(name)) return 'window'
    if (/optional school fixtures|room fittings|sports equipment room|drinks corner|room finishing|windowsill flowers|frame screws|screw slots|coupling sleeves/i.test(name)) return 'fixture'
  }
  return 'structure'
}

/** Combine whole imported instance groups, never split their individual
 * instances into extra draws. Keep floor/material/geometry boundaries and
 * preserve every transform. The map is static; interactive leaves are extracted
 * before this function runs. Glass, custom instance colours and hidden objects
 * retain their independent render paths. */
export function batchSchoolInstances(root: Object3D) {
  root.updateWorldMatrix(true, true)
  const inverse = root.matrixWorld.clone().invert(), bounds = new Box3(), center = new Vector3()
  const groups = new Map<string, { material: Material; meshes: InstancedMesh[]; kind: string }>()
  root.traverse(object => {
    if (!(object instanceof InstancedMesh) || object.children.length || object.instanceColor || object.morphTexture || !object.visible) return
    for (let parent = object.parent; parent; parent = parent.parent) if (!parent.visible) return
    const material = materialOf(object)
    if (!material || !material.visible || material.transparent || Object.keys(object.geometry.morphAttributes).length) return
    if (object.matrixWorld.determinant() * inverse.determinant() <= 0) return
    bounds.setFromObject(object).applyMatrix4(inverse).getCenter(center)
    const kind = category(object)
    object.userData.schoolCategory = kind
    const key = [object.geometry.uuid, material.uuid, object.castShadow, object.receiveShadow, object.layers.mask,
      object.renderOrder, kind, Math.floor(center.y / 3.6)].join(':')
    const group = groups.get(key) ?? { material, meshes: [], kind }
    group.meshes.push(object); groups.set(key, group)
  })
  let replaced = 0, batches = 0
  const local = new Matrix4(), base = new Matrix4()
  for (const { material, meshes, kind } of groups.values()) {
    if (meshes.length < 2) continue
    const source = meshes[0]!, count = meshes.reduce((n, mesh) => n + mesh.count, 0)
    const geometry = source.geometry.clone()
    geometry.clearGroups(); geometry.addGroup(0, geometry.index?.count ?? geometry.attributes.position!.count, 0)
    const batch = new InstancedMesh(geometry, [material], count)
    let index = 0
    for (const mesh of meshes) {
      base.copy(inverse).multiply(mesh.matrixWorld)
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, local); local.premultiply(base)
        batch.setMatrixAt(index++, local)
      }
    }
    batch.name = `School ${kind} shared furniture`; batch.userData.schoolCategory = kind
    batch.castShadow = source.castShadow; batch.receiveShadow = source.receiveShadow
    batch.layers.mask = source.layers.mask; batch.renderOrder = source.renderOrder
    // The canonical group above covers the complete imported primitive.
    // Keep material arrays so ModelSync does not consume native instances.
    batch.computeBoundingBox(); batch.computeBoundingSphere(); root.add(batch)
    for (const mesh of meshes) mesh.removeFromParent()
    replaced += meshes.length; batches++
  }
  return { replaced, batches }
}

/** Preserve authored geometry and materials; consolidate compatible opaque
 * shapes in spatial cells. Repeated geometry keeps GPU instancing; transparent sorting units stay separate. */
export function batchSchoolStatics(root: Object3D) {
  root.updateWorldMatrix(true, true)
  const inverse = root.matrixWorld.clone().invert()
  type Placement = { geometry: BufferGeometry; matrix: Matrix4 }
  const groups = new Map<string, { source: Mesh; material: Material; category: string; placements: Placement[]; objects: Set<Mesh> }>()
  root.traverse(object => {
    if (!(object instanceof Mesh) || object instanceof InstancedMesh || !object.visible || (object as Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh) return
    for (let p = object.parent; p && p !== root.parent; p = p.parent) if (!p.visible) return
    const material = materialOf(object)
    if (!material || material.transparent || Object.keys(object.geometry.morphAttributes).length) return
    const base = inverse.clone().multiply(object.matrixWorld)
    // Imported instances are already consolidated. Splitting those groups
    // into cells multiplies submissions and duplicates their shared geometry.
    if (base.determinant() <= 0) return
    const kind = category(object)
    const attributes = object.geometry.attributes as Record<string, BufferAttribute | InterleavedBufferAttribute>
    const schema = Object.entries(attributes).sort(([a], [b]) => a.localeCompare(b))
      .map(([name, attribute]) => `${name}/${attribute.itemSize}/${attribute.normalized}/${attribute.array.constructor.name}`).join(',')
    {
      const matrix = base
      const e = matrix.elements
      const key = [material.uuid, schema, !!object.geometry.index, object.castShadow, object.receiveShadow,
        object.layers.mask, object.renderOrder, kind, Math.floor(e[12]! / CELL), Math.floor(e[13]! / 3.6), Math.floor(e[14]! / CELL)].join(':')
      let group = groups.get(key)
      if (!group) { group = { source: object, material, category: kind, placements: [], objects: new Set() }; groups.set(key, group) }
      group.placements.push({ geometry: object.geometry, matrix }); group.objects.add(object)
    }
  })
  let replaced = 0, batches = 0
  const removed = new Set<Mesh>()
  for (const group of groups.values()) {
    // WebGPU currently submits each BatchedMesh member separately. Real
    // instancing for repeats and merged geometry for unique pieces avoid that
    // per-member submission while keeping each room-sized cell cullable.
    const byGeometry = new Map<BufferGeometry, Placement[]>()
    for (const p of group.placements) {
      const list = byGeometry.get(p.geometry) ?? []
      list.push(p); byGeometry.set(p.geometry, list)
    }
    const singles: Placement[] = []
    const attach = (mesh: Mesh) => {
      mesh.geometry.clearGroups()
      mesh.geometry.addGroup(0, mesh.geometry.index?.count ?? mesh.geometry.attributes.position!.count, 0)
      mesh.material = [group.material] // preserve native instances in ModelSync
      mesh.name = `School ${group.category} cell batch`
      mesh.userData.schoolCategory = group.category
      mesh.castShadow = group.source.castShadow; mesh.receiveShadow = group.source.receiveShadow
      mesh.layers.mask = group.source.layers.mask; mesh.renderOrder = group.source.renderOrder
      root.add(mesh); batches++
    }
    for (const [geometry, placements] of byGeometry) {
      if (placements.length === 1) { singles.push(placements[0]!); continue }
      const mesh = new InstancedMesh(geometry.clone(), group.material, placements.length)
      placements.forEach((p, i) => { mesh.setMatrixAt(i, p.matrix) })
      mesh.computeBoundingBox(); mesh.computeBoundingSphere(); attach(mesh)
    }
    if (singles.length) {
      const copies = singles.map(p => p.geometry.clone().applyMatrix4(p.matrix))
      const geometry = mergeGeometries(copies, false)
      copies.forEach(g => g.dispose())
      if (!geometry) throw new Error('Compatible School geometry failed to merge')
      geometry.computeBoundingBox(); geometry.computeBoundingSphere()
      attach(new Mesh(geometry, group.material))
    }
    for (const object of group.objects) removed.add(object)
  }
  for (const object of removed) object.removeFromParent()
  replaced = removed.size
  return { replaced, batches }
}

interface Part { object: Mesh; local: Matrix4; batch: WindowBatch; index: number }
interface Leaf { root: Object3D; last: Matrix4; parts: Part[]; visible: boolean }
interface WindowBatch { source: Mesh; material: Material; parts: Part[]; mesh: InstancedMesh | null }

/** Moving windows share opaque draw calls across sashes. Only changed sash
 * transforms upload matrices. Transparent glass stays in its original tree.
 * Discovery visits newly bound model roots, never the whole campus per frame. */
export function makeSchoolWindowBatches(scene: Scene, renderer?: WebGPURenderer) {
  // Capture the normal drawing functions before the engine temporarily wraps
  // them for asynchronous preparation; cached cells must re-record that work.
  const backend = renderer?.backend as unknown as { createRenderPipeline: unknown } | undefined
  const draw = renderer?.renderObject, compile = backend?.createRenderPipeline
  const preparing = () => !!renderer && (renderer.renderObject !== draw || backend?.createRenderPipeline !== compile)
  const seen = new WeakSet<Object3D>(), leaves: Leaf[] = [], groups = new Map<string, WindowBatch>()
  const zero = new Matrix4().makeScale(0, 0, 0), world = new Matrix4()
  function update() {
    let rebuild = false
    const detach: Mesh[] = []
    for (const top of scene.children) {
      if (seen.has(top)) continue
      seen.add(top)
      top.traverse(root => {
        if (root.userData.schoolStaticRoot) {
          // This map is fixed. Freeze after the engine has placed its clone,
          // so all world matrices include School's real world offset.
          root.updateWorldMatrix(true, true)
          root.traverse(o => { o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false })
          if (typeof location !== 'undefined' && schoolBundlesWanted(location.search)) {
            installSchoolBundles(scene, root, preparing)
          }
        }
        if (!root.userData.schoolWindowLeaf) return
        root.updateWorldMatrix(true, true)
        const inverse = root.matrixWorld.clone().invert()
        const leaf: Leaf = { root, last: zero.clone(), parts: [], visible: false }
        root.traverse(object => {
          if (!(object instanceof Mesh) || object instanceof InstancedMesh || !object.visible) return
          const material = materialOf(object)
          if (!material || material.transparent) return
          const local = inverse.clone().multiply(object.matrixWorld)
          if (local.determinant() <= 0) return
          const key = [object.geometry.uuid, material.uuid, object.castShadow, object.receiveShadow, object.layers.mask, object.renderOrder].join(':')
          let batch = groups.get(key)
          if (!batch) { batch = { source: object, material, parts: [], mesh: null }; groups.set(key, batch) }
          const part = { object, local, batch, index: batch.parts.length }
          leaf.parts.push(part); batch.parts.push(part)
          object.visible = false; detach.push(object)
        })
        if (leaf.parts.length) { leaves.push(leaf); rebuild = true }
      })
    }
    // Remove redundant drawables after traversal: startup preparation must
    // not compile the replaced pieces by temporarily forcing visibility.
    for (const object of detach) object.removeFromParent()
    if (rebuild) {
      console.info('[school] shared windows:', leaves.length, 'leaves in', groups.size, 'draw groups')
      for (const batch of groups.values()) {
        if (batch.mesh?.count === batch.parts.length) continue
        batch.mesh?.removeFromParent(); batch.mesh?.dispose()
        const mesh = new InstancedMesh(batch.source.geometry, batch.material, batch.parts.length)
        mesh.name = 'School window frames shared instances'; mesh.userData.schoolCategory = 'window'
        mesh.instanceMatrix.setUsage(DynamicDrawUsage)
        mesh.castShadow = batch.source.castShadow; mesh.receiveShadow = batch.source.receiveShadow
        mesh.layers.mask = batch.source.layers.mask; mesh.renderOrder = batch.source.renderOrder
        // Just a few shared draws, with at most 116k window triangles in total.
        // Keep them available while a sash moves beyond its closed bounds.
        mesh.frustumCulled = false
        batch.mesh = mesh; scene.add(mesh); seen.add(mesh)
      }
    }
    const dirty = new Set<WindowBatch>()
    for (const leaf of leaves) {
      leaf.root.updateWorldMatrix(true, false)
      let visible = true, ancestor: Object3D | null = leaf.root
      for (; ancestor && ancestor !== scene && visible; ancestor = ancestor.parent) visible = ancestor.visible
      visible = visible && ancestor === scene
      if (!rebuild && leaf.visible === visible && leaf.last.equals(leaf.root.matrixWorld)) continue
      leaf.last.copy(leaf.root.matrixWorld); leaf.visible = visible
      for (const part of leaf.parts) {
        world.multiplyMatrices(leaf.last, part.local)
        part.batch.mesh!.setMatrixAt(part.index, visible ? world : zero)
        dirty.add(part.batch)
      }
    }
    for (const batch of dirty) batch.mesh!.instanceMatrix.needsUpdate = true
  }
  return { update }
}
