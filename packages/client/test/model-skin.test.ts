import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { alignBones, ModelSync } from '../src/render/models'
import type { PrimPools } from '../src/render/pools'

/**
 * ViewDef.model's first consumer is a skinned pistol. Object3D.clone leaves
 * the clone bound to the template skeleton (world origin). This pins the
 * SkeletonUtils path: after the body moves, a bone's world position follows.
 * First person must use the viewmodel offset or a 20 cm gun sits on the eye.
 */

const skinnedGun = (): THREE.Group => {
  const scene = new THREE.Group()
  const bone = new THREE.Bone()
  const geom = new THREE.BoxGeometry(0.1, 0.1, 0.3)
  const n = geom.attributes.position.count
  const skinIndices = new Uint16Array(n * 4)
  const skinWeights = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) skinWeights[i * 4] = 1
  geom.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndices, 4))
  geom.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeights, 4))
  const mesh = new THREE.SkinnedMesh(geom, new THREE.MeshBasicMaterial())
  mesh.add(bone)
  mesh.bind(new THREE.Skeleton([bone]))
  scene.add(mesh)
  return scene
}

const stubBody = (pos: [number, number, number]) => ({
  prevPos: [...pos],
  currPos: [...pos],
  errPos: [0, 0, 0],
  prevRot: [0, 0, 0, 1],
  currRot: [0, 0, 0, 1],
  errRot: [0, 0, 0, 1],
})

const stubPools = { hide: () => {}, unhide: () => {}, renderRotOf: () => undefined } as unknown as PrimPools

const bindGun = async (
  scene: THREE.Scene,
  template: THREE.Group,
  extraEnt: Record<string, unknown> = {},
  extraWorld: Record<string, unknown> = {},
) => {
  const models = new ModelSync(
    scene,
    { gun: { model: { src: 'gun.glb', hideParts: 'all' } } },
    stubPools,
    { loadAsync: async () => ({ scene: template }) },
  )
  const body = stubBody([0, 0, 0])
  const gun = { id: 1, defName: 'gun', partIds: new Map([['body', 7]]), ...extraEnt }
  const world = {
    entities: new Map([[1, gun]]),
    bodies: new Map([[7, body]]),
    ...extraWorld,
  }
  models.frame(world as never, 1)
  await new Promise((r) => setTimeout(r, 100))
  models.frame(world as never, 1)
  return { models, body, world, gun }
}

const skinnedWorldPos = (scene: THREE.Scene): THREE.Vector3 => {
  let mesh: THREE.SkinnedMesh | undefined
  scene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) mesh = o as THREE.SkinnedMesh
  })
  expect(mesh, 'cloned skinned mesh is in the scene').toBeDefined()
  scene.updateMatrixWorld(true)
  const worldPos = new THREE.Vector3()
  mesh!.skeleton.bones[0].getWorldPosition(worldPos)
  return worldPos
}

describe('ModelSync skinned clone', () => {
  it('a skinned bone follows the part after the body moves', async () => {
    const template = skinnedGun()
    const scene = new THREE.Scene()
    const { models, body, world } = await bindGun(scene, template)
    expect(
      (scene.children[0].children[0].children[0].children[0] as THREE.SkinnedMesh).skeleton,
      'clone owns its skeleton',
    ).not.toBe((template.children[0] as THREE.SkinnedMesh).skeleton)
    body.prevPos = [4, 2, 0]
    body.currPos = [4, 2, 0]
    models.frame(world as never, 1)
    const worldPos = skinnedWorldPos(scene)
    expect(worldPos.x, 'bone rides the moved part, not world origin').toBeCloseTo(4, 4)
    expect(worldPos.y).toBeCloseTo(2, 4)
  })

  it('a wielded gun sits on the posed palm, not the viewmodel target', async () => {
    const template = skinnedGun()
    const scene = new THREE.Scene()
    const { models, body, world, gun } = await bindGun(scene, template, {
      def: { wieldable: { grip: [0, 0, 0], gripRot: [0, 0, 0, 1] } },
    })
    body.prevPos = [0, 0, 0]
    body.currPos = [0, 0, 0]
    models.frame(world as never, 1, 0, {
      avatarBones: new Map(),
      glueToHand: (_w, pos) => {
        pos.set(3, 1, 2)
        return true
      },
      // Not exercised here — this case is about the palm, not the ADS blend —
      // but the rig contract asks for it, and a stub that lies about its
      // shape is how a test stops testing the thing it names.
      aimBlendOf: () => 0,
    })
    const worldPos = skinnedWorldPos(scene)
    expect(worldPos.x, 'glued to the palm, not the sim pin').toBeCloseTo(3, 3)
    expect(worldPos.y).toBeCloseTo(1, 3)
    expect(worldPos.z).toBeCloseTo(2, 3)
    void gun
  })

  it('a holstered gun sits on the visual hip socket, not the physics pin', async () => {
    const template = skinnedGun()
    const scene = new THREE.Scene()
    const pawnBody = stubBody([0, 1, 0])
    const pawn = {
      id: 9,
      defName: 'pawn',
      partIds: new Map([['body', 8]]),
      gear: { hipR: 1 },
      def: { slots: { hipR: { bone: 'pelvis', boneOffset: [0.21, -0.02, 0.13] } } },
    }
    const { models, body, world } = await bindGun(scene, template, { def: {} }, {})
    body.prevPos = [5, 5, 5]
    body.currPos = [5, 5, 5]
    ;(world as { entities: Map<number, unknown>; bodies: Map<number, unknown> }).entities.set(9, pawn)
    ;(world as { bodies: Map<number, unknown> }).bodies.set(8, pawnBody)
    models.frame(world as never, 1)
    const worldPos = skinnedWorldPos(scene)
    expect(worldPos.x, 'socket x, not the physics pin at 5').toBeCloseTo(0.21, 3)
    expect(worldPos.y).toBeCloseTo(0.98, 3)
    expect(worldPos.z).toBeCloseTo(0.13, 3)
  })

  it('aligns the muzzle bone axis to −Z, not the handle-to-slide diagonal', () => {
    const root = new THREE.Group()
    const grip = new THREE.Bone()
    grip.name = 'grip'
    const muzzle = new THREE.Bone()
    muzzle.name = 'muzzle'
    // Slide sits above the bore: position is forward+up, bone −Z is the bore.
    muzzle.position.set(0, 0.05, -0.2)
    root.add(grip)
    root.add(muzzle)
    root.updateMatrixWorld(true)
    const hit = alignBones(root, { grip: 'grip', muzzle: 'muzzle' }, {
      defName: 'gun',
      def: { wieldable: { grip: [0, 0, 0] } },
    } as never)
    expect(hit, 'align resolved').toBeTruthy()
    const q = new THREE.Quaternion(hit!.rot[0], hit!.rot[1], hit!.rot[2], hit!.rot[3])
    const bore = new THREE.Vector3(0, 0, -1).applyQuaternion(q)
    expect(bore.z, 'bone −Z becomes body −Z').toBeCloseTo(-1, 3)
    expect(Math.abs(bore.y), 'no leftover pitch from the slide height').toBeLessThan(0.05)
  })
})
