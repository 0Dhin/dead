import { Box3, Frustum, InstancedMesh, Matrix4, Mesh, Object3D, Vector3, type Material, type Scene } from 'three'
import { BundleGroup } from 'three/webgpu'

type Member = { mesh: Mesh; visible: boolean; material: Material | Material[]; version: number }
type Cell = { group: BundleGroup; bounds: Box3; members: Member[] }

/** Cache WebGPU draw commands for fixed opaque map cells. Interactive objects,
 * glass and shadow casters retain the normal render path. Children are always
 * included when recording a cell: otherwise a camera turn could reuse a bundle
 * that omitted geometry outside the first camera frustum. Cull whole cells. */
export function makeSchoolBundles(root: Object3D): Cell[] {
  root.updateWorldMatrix(true, true)
  const groups = new Map<string, Cell>(), inverse = root.matrixWorld.clone().invert()
  const center = new Vector3(), local = new Matrix4(), candidates: Mesh[] = []
  root.traverse(o => {
    if (!(o instanceof Mesh) || (o as Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh || o.children.length || o.castShadow || !o.visible) return
    if (o.userData.schoolCategory === 'clock') return
    if (o.onBeforeRender !== Object3D.prototype.onBeforeRender || Object.keys(o.geometry.morphAttributes).length) return
    for (let parent = o.parent; parent; parent = parent.parent) if (!parent.visible) return
    const materials = Array.isArray(o.material) ? o.material : [o.material]
    if (materials.some(m => !m.visible || m.transparent || m.depthTest === false || m.depthWrite === false)) return
    candidates.push(o)
  })
  for (const mesh of candidates) {
    const bounds = new Box3().setFromObject(mesh)
    if (bounds.isEmpty()) continue
    bounds.getCenter(center)
    let kind = mesh.userData.schoolCategory as string | undefined
    if (!kind) for (let p: Object3D | null = mesh; p; p = p.parent) {
      if (/optional.school.fixtures|room.fittings|room.finishing|drinks.corner|sports.equipment.room/i.test(p.name)) { kind = 'fixture'; break }
    }
    kind ??= 'structure'
    const key = [Math.floor(center.x / 12), Math.floor(center.y / 3.6), Math.floor(center.z / 12), kind, mesh.renderOrder, mesh.layers.mask].join(':')
    let cell = groups.get(key)
    if (!cell) {
      const group = new BundleGroup(); group.name = `School ${kind} cached cell`; group.userData.schoolCategory = kind
      group.renderOrder = mesh.renderOrder; group.layers.mask = mesh.layers.mask
      cell = { group, bounds: new Box3(), members: [] }; groups.set(key, cell)
      root.add(group)
    }
    local.copy(inverse).multiply(mesh.matrixWorld)
    cell.group.add(mesh); mesh.matrix.copy(local); mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale)
    mesh.matrixAutoUpdate = false; mesh.frustumCulled = false
    // Preserve native instance buffers; moving the containing mesh must not
    // flatten or rewrite its individual instance placements.
    if (mesh instanceof InstancedMesh && !mesh.boundingBox) mesh.computeBoundingBox()
    cell.bounds.union(bounds)
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    cell.members.push({ mesh, visible: mesh.visible, material: mesh.material, version: materials.reduce((n, m) => n + m.version, 0) })
  }
  root.updateWorldMatrix(true, true)
  for (const cell of groups.values()) {
    cell.group.updateWorldMatrix(true, true)
    cell.group.matrixAutoUpdate = false; cell.group.matrixWorldAutoUpdate = false
  }
  return [...groups.values()]
}

export function installSchoolBundles(scene: Scene, root: Object3D, preparing: () => boolean = () => false) {
  const cells = makeSchoolBundles(root), frustum = new Frustum(), projection = new Matrix4()
  const previous = scene.onBeforeRender
  let environmentKey = '', wasPreparing = false
  scene.onBeforeRender = function(...args) {
    previous.apply(this, args)
    const [renderer, , camera] = args
    projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    frustum.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth)
    const nodeScene = scene as Scene & { fogNode?: { id: number }; environmentNode?: { id: number } }
    const key = [renderer.shadowMap.enabled, renderer.shadowMap.type, nodeScene.fogNode?.id, nodeScene.environmentNode?.id,
      ...scene.children.filter(o => (o as Object3D & { isLight?: boolean }).isLight).map(o => `${o.id}/${o.visible}/${o.castShadow}`)].join(':')
    const warming = preparing()
    // The engine's asynchronous warmup can intentionally skip draws while a
    // pipeline is pending. Never keep a bundle recorded from those partial
    // frames: it would permanently omit furniture/signs after loading.
    const changed = warming || warming !== wasPreparing || key !== environmentKey
    environmentKey = key; wasPreparing = warming
    for (const cell of cells) {
      let dirty = changed
      for (const member of cell.members) {
        const materials = Array.isArray(member.mesh.material) ? member.mesh.material : [member.mesh.material]
        const version = materials.reduce((n, m) => n + m.version, 0)
        if (member.visible !== member.mesh.visible || member.material !== member.mesh.material || member.version !== version) {
          member.visible = member.mesh.visible; member.material = member.mesh.material; member.version = version; dirty = true
        }
      }
      if (dirty) cell.group.needsUpdate = true
      // The existing graphics warmup explicitly disables culling on all nodes.
      // Respect it so every cell is compiled before play, including hidden ones.
      cell.group.visible = warming || !cell.group.frustumCulled || frustum.intersectsBox(cell.bounds)
    }
  }
  console.info('[school] cached WebGPU cells:', cells.length, 'meshes:', cells.reduce((n, c) => n + c.members.length, 0))
  return cells
}
