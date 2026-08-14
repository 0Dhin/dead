import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { makeSharedVrmLoader, type VrmTemplate } from '../src/render/avatar'

/**
 * The shared-VRM loader, driven with REAL three-vrm classes: parse is
 * injected (no GLTFLoader, no fetch, no GPU), but the humanoid rebuild,
 * the zip-traversal node map, and the spring-bone re-join are the same
 * code the browser runs. What is pinned:
 *
 *   - one parse serves N instances (the pop-in fix's whole claim);
 *   - instances share geometry + material (pipelines compile once) but
 *     own their scenes and bones (posing one cannot move another);
 *   - each instance's normalized→raw transfer works (write a rotation to
 *     a normalized proxy bone, update(), the raw bone follows);
 *   - each instance sways its own spring bones.
 */

const buildTemplate = async (parses: { n: number }): Promise<VrmTemplate> => {
  const mod = await import('@pixiv/three-vrm')
  const SkeletonUtils = await import('three/addons/utils/SkeletonUtils.js')
  parses.n++

  // A minimal skinned biped-ish rig: hips → spine → head, one skinned mesh.
  const scene = new THREE.Group()
  scene.name = 'VRMRoot'
  const hips = new THREE.Bone()
  hips.name = 'J_Hips'
  hips.position.set(0, 0.9, 0)
  const spine = new THREE.Bone()
  spine.name = 'J_Spine'
  spine.position.set(0, 0.3, 0)
  const head = new THREE.Bone()
  head.name = 'J_Head'
  head.position.set(0, 0.4, 0)
  hips.add(spine)
  spine.add(head)

  const geom = new THREE.BoxGeometry(0.3, 1.6, 0.3)
  const skinIndices = new Uint16Array(geom.attributes.position.count * 4)
  const skinWeights = new Float32Array(geom.attributes.position.count * 4)
  for (let i = 0; i < geom.attributes.position.count; i++) skinWeights[i * 4] = 1
  geom.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndices, 4))
  geom.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeights, 4))
  const material = new THREE.MeshBasicMaterial()
  const mesh = new THREE.SkinnedMesh(geom, material)
  const skeleton = new THREE.Skeleton([hips, spine, head])
  mesh.add(hips)
  mesh.bind(skeleton)
  scene.add(mesh)

  const humanoid = new mod.VRMHumanoid({
    hips: { node: hips },
    spine: { node: spine },
    head: { node: head },
  } as unknown as ConstructorParameters<typeof mod.VRMHumanoid>[0])
  scene.add(humanoid.normalizedHumanBonesRoot)

  // One spring joint hanging off the head (a strand of hair).
  const hair = new THREE.Bone()
  hair.name = 'J_Hair'
  hair.position.set(0, 0.1, -0.05)
  const hairTip = new THREE.Bone()
  hairTip.name = 'J_HairTip'
  hairTip.position.set(0, -0.15, 0)
  hair.add(hairTip)
  head.add(hair)
  const springs = new mod.VRMSpringBoneManager()
  springs.addJoint(new mod.VRMSpringBoneJoint(hair, hairTip, { stiffness: 1, dragForce: 0.4 }))
  scene.updateMatrixWorld(true) // the library's own order: matrices, THEN init state
  springs.setInitState()

  return {
    vrm: {
      scene,
      humanoid: humanoid as unknown as VrmTemplate['vrm']['humanoid'],
      springBoneManager: springs as unknown as VrmTemplate['vrm']['springBoneManager'],
    },
    mod,
    SkeletonUtils,
  }
}

describe('shared VRM loader', () => {
  it('parses once for N instances, which share materials but own their bones', async () => {
    const parses = { n: 0 }
    const loader = makeSharedVrmLoader(() => buildTemplate(parses))

    const a = await loader('body.vrm')
    const b = await loader('body.vrm')
    expect(parses.n, 'one template parse serves both instances').toBe(1)
    expect(a.scene, 'instances own distinct scenes').not.toBe(b.scene)

    const meshes: THREE.SkinnedMesh[] = []
    a.scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh) })
    b.scene.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) meshes.push(o as THREE.SkinnedMesh) })
    expect(meshes).toHaveLength(2)
    expect(meshes[0].geometry, 'geometry is shared').toBe(meshes[1].geometry)
    expect(meshes[0].material, 'material (and so its pipeline) is shared').toBe(meshes[1].material)
    expect(meshes[0].skeleton, 'skeletons are NOT shared').not.toBe(meshes[1].skeleton)
  })

  it('each instance poses independently through its own normalized rig', async () => {
    const loader = makeSharedVrmLoader(() => buildTemplate({ n: 0 }))
    const a = await loader('body.vrm')
    const b = await loader('body.vrm')

    const twist = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.7)
    a.humanoid.getNormalizedBoneNode('head')!.quaternion.copy(twist)
    a.update(1 / 60)
    b.update(1 / 60)

    const rawHead = (vrm: { scene: THREE.Object3D }): THREE.Object3D => {
      let found: THREE.Object3D | null = null
      vrm.scene.traverse((o) => { if (o.name === 'J_Head' && !found) found = o })
      return found!
    }
    const angleA = rawHead(a).quaternion.angleTo(new THREE.Quaternion())
    const angleB = rawHead(b).quaternion.angleTo(new THREE.Quaternion())
    expect(angleA, "a's raw head follows its normalized write").toBeCloseTo(0.7, 5)
    expect(angleB, "b's raw head is untouched by a's pose").toBeCloseTo(0, 5)
  })

  it('each instance sways its own spring bones', async () => {
    const loader = makeSharedVrmLoader(() => buildTemplate({ n: 0 }))
    const a = await loader('body.vrm')
    const b = await loader('body.vrm')

    // Yank a's head sideways so its hair joint develops inertia; b holds still.
    a.humanoid.getNormalizedBoneNode('hips')!.position.x += 0.5
    for (let i = 0; i < 10; i++) {
      a.update(1 / 60)
      b.update(1 / 60)
    }
    const tip = (vrm: { scene: THREE.Object3D }): THREE.Vector3 => {
      let found: THREE.Object3D | null = null
      vrm.scene.traverse((o) => { if (o.name === 'J_Hair' && !found) found = o })
      expect(found, 'the clone re-joined its spring bone').not.toBeNull()
      return new THREE.Vector3().setFromMatrixPosition((found! as THREE.Object3D).matrixWorld)
    }
    a.scene.updateMatrixWorld(true)
    b.scene.updateMatrixWorld(true)
    const restRot = new THREE.Quaternion()
    let hairA: THREE.Object3D | null = null
    let hairB: THREE.Object3D | null = null
    a.scene.traverse((o) => { if (o.name === 'J_Hair' && !hairA) hairA = o })
    b.scene.traverse((o) => { if (o.name === 'J_Hair' && !hairB) hairB = o })
    expect(hairA, 'a re-joined its spring bone').not.toBeNull()
    expect(hairB, 'b re-joined its spring bone').not.toBeNull()
    const swayA = (hairA! as THREE.Object3D).quaternion.angleTo(restRot)
    const swayB = (hairB! as THREE.Object3D).quaternion.angleTo(restRot)
    expect(swayA, "a's hair developed sway from the yank").toBeGreaterThan(1e-4)
    expect(swayB, "b's hair stayed at rest").toBeLessThan(1e-6)
    void tip
  })
})
