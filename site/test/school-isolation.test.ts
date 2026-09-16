import { expect, it } from 'vitest'
import { Scene, Fog, Group, Mesh, BoxGeometry, MeshBasicMaterial } from 'three'
import { makeSchoolIsolation } from '../../content/world/school-isolation.view'

it('isolates one feature at a time and restores fog, shadows and initial foliage visibility', () => {
  const scene = new Scene() as Parameters<typeof makeSchoolIsolation>[0]['scene']
  scene.fog = new Fog('white', 10, 100)
  const fog = scene.fog
  const fogNode = { id: 1 } as NonNullable<typeof scene.fogNode>; scene.fogNode = fogNode
  const renderer = { shadowMap: { enabled: true } } as Parameters<typeof makeSchoolIsolation>[0]['renderer']
  const geometry = new BoxGeometry(), material = new MeshBasicMaterial()
  const tree = new Mesh(geometry, material), hiddenTree = new Mesh(geometry, material), building = new Mesh(geometry, material)
  tree.userData.schoolCategory = 'foliage'; hiddenTree.visible = false
  const parent = new Group(); parent.name = 'Neighborhood_10foliageplane'; parent.add(hiddenTree)
  scene.add(tree, parent, building)
  const test = makeSchoolIsolation({ scene, renderer })
  expect(test.foliageMeshes).toBe(2)
  test.apply('fog'); expect(scene.fog).toBeNull(); expect(scene.fogNode).toBeNull()
  expect(renderer.shadowMap.enabled).toBe(true); expect(tree.visible).toBe(true)
  test.apply('shadows'); expect(scene.fog).toBe(fog); expect(scene.fogNode).toBe(fogNode)
  expect(renderer.shadowMap.enabled).toBe(false); expect(tree.visible).toBe(true)
  test.apply('foliage'); expect(renderer.shadowMap.enabled).toBe(true)
  expect(tree.visible).toBe(false); expect(building.visible).toBe(true)
  test.apply('baseline'); expect(scene.fogNode).toBe(fogNode); expect(scene.fog).toBe(fog)
  expect(tree.visible).toBe(true); expect(hiddenTree.visible).toBe(false)
})
