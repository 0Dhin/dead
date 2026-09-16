import type { ViewDef } from '@schizo/client/def'
import { isHandheld } from '@schizo/client'
import { Mesh, MeshBasicMaterial, Group, Matrix4 } from 'three'
import { OPENINGS } from './opening-data'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { installSchoolRoomLighting } from './room-lighting.view'
import { schoolMapWanted } from '../../world/map-choice'
import { schoolMobileWanted } from '../../world/school-profile.view'
import { batchSchoolStatics, batchSchoolInstances, schoolBatchingWanted } from '../school-batching.view'
import { shareSchoolMaterials } from '../school-import.view'

// The current scenery batcher accepts InstancedMesh as plain Mesh, losing its
// instance transforms. A material array is its supported non-batched path.
// Keep this imported map on that path; no engine or avatar code is changed.
// Headless pose tools import the manifest too; asset I/O belongs to the browser.
const schoolRequested = typeof location !== 'undefined' && schoolMapWanted(location.search)
const mobileSchool = schoolRequested && schoolMobileWanted(location.search, isHandheld())
const school = schoolRequested ? await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  .register(parser => ({ name: 'SchoolSharedMaterials', async beforeRoot() {
    if (new URLSearchParams(location.search).get('schoolSubmit') === 'off') return
    console.info('[school] duplicate materials shared:', shareSchoolMaterials(parser.json))
  } }))
  .loadAsync(mobileSchool ? '/school/school-mobile.gltf' : '/school/school.gltf') : null
if (school) installSchoolRoomLighting(school.scene)
school?.scene.updateMatrixWorld(true)
const leaves = school ? OPENINGS.map(d => {
  const node = school.scene.getObjectByName(d.node) ?? school.scene.getObjectByName(d.node.replaceAll(' ', '_'))
  if (!node) throw new Error('Missing interactive school node: ' + d.node)
  const root = new Group(), leaf = node.clone(true)
  leaf.applyMatrix4(node.parent?.matrixWorld ?? new Matrix4())
  const offset = new Group(), b = d.bounds
  offset.position.set(-(b[0]! + b[3]!) / 2, -(b[1]! + b[4]!) / 2, -(b[2]! + b[5]!) / 2)
  offset.add(leaf); root.add(offset); node.removeFromParent()
  root.userData.schoolWindowLeaf = d.kind === 'window'
  return { scene: root, animations: [] }
}) : []
if (school && schoolBatchingWanted(location.search)) {
  if (new URLSearchParams(location.search).get('schoolSubmit') !== 'off') {
    console.info('[school] imported instance batches:', JSON.stringify(batchSchoolInstances(school.scene)))
  }
  const batching = batchSchoolStatics(school.scene)
  school.scene.userData.schoolStaticRoot = true
  console.info('[school] static batches:', JSON.stringify(batching))
}
school?.scene.traverse(object => {
  if (!(object instanceof Mesh) || Array.isArray(object.material)) return
  const geometry = object.geometry
  if (!geometry.groups.length) geometry.addGroup(0, geometry.index?.count ?? geometry.attributes.position!.count, 0)
  object.material = [object.material]
})

export const collisionView = { material: () => new MeshBasicMaterial({ visible: false }) } satisfies ViewDef
export const openingView = {
  ...collisionView,
  model: { make: params => {
    const leaf = leaves[Number(params.index)]
    if (!leaf) throw new Error('School opening model requires browser asset loading')
    return leaf
  }, root: 'leaf', hideParts: 'all' },
} satisfies ViewDef

export default {
  ...collisionView,
  model: { make: () => {
    if (!school) throw new Error('School model requires browser asset loading')
    return school
  }, root: 'anchor', hideParts: 'all' },
} satisfies ViewDef
