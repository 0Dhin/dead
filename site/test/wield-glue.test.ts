import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { DT, LocalSequencer, Registry, SimWorld, box, neutralInput, qIdent } from '@schizo/engine'
import { registerAll } from './fixtures'
import { AvatarSync, PrimPools, RigRenderer, type VrmLike } from '@schizo/client'
import { pawnView } from '@schizo/body'

const FAKE_H = 1.6 // total mesh height (m), spanning y ∈ [0, 1.6]
const FAKE_HIP_Y = 0.6 // hips above the sole in the fake's own bind pose

/**
 * Local rest offsets (m) for the chain below — a real minimal humanoid's shape:
 * spine up, arms out along ±X in a T-pose, legs down. The numbers are the
 * shipped `body.vrm`'s own measurements.
 *
 * This used to be nothing at all: every node sat at (0, 0, 0) except the hips,
 * so the fake had no bone AXES — and a skeleton with no axes has none to get
 * wrong. That is exactly why it could not catch the wrist bug (the retarget's
 * missing-child branch): the whole class of "these two skeletons point their
 * bones different ways" is invisible to a fixture whose bones are points.
 *
 * FINGER-LESS on purpose, like the real thing: `body.vrm` is a 21-bone Mixamo
 * rig that stops at the wrist, which is the case that broke.
 */
const FAKE_OFFSETS: Record<string, [number, number, number]> = {
  hips: [0, FAKE_HIP_Y, 0],
  spine: [0, 0.085, 0],
  chest: [0, 0.101, 0],
  neck: [0, 0.243, 0],
  head: [0, 0.097, 0],
  leftShoulder: [-0.05, 0.199, 0.015],
  leftUpperArm: [-0.125, 0, 0],
  leftLowerArm: [-0.232, 0, 0],
  leftHand: [-0.261, 0, 0],
  rightShoulder: [0.05, 0.199, 0.015],
  rightUpperArm: [0.125, 0, 0],
  rightLowerArm: [0.232, 0, 0],
  rightHand: [0.261, 0, 0],
  leftUpperLeg: [-0.09, -0.06, 0],
  leftLowerLeg: [0, -0.39, 0],
  leftFoot: [0, -0.39, 0.02],
  rightUpperLeg: [0.09, -0.06, 0],
  rightLowerLeg: [0, -0.39, 0],
  rightFoot: [0, -0.39, 0.02],
}

/**
 * The stock avatar's OWN finger offsets (metres), left side; the right mirrors
 * in x. Fifteen bones a hand — the shape the retarget's finger pass exists for,
 * and the shape `body.vrm` gained when it was swapped for the rig with hands.
 *
 * Opt-in, because the finger-LESS fake is load-bearing too: it is the 21-bone
 * Mixamo shape the wrist test needs, where `leftMiddleProximal` resolves to
 * nothing.
 */
const FAKE_FINGERS: Record<string, [number, number, number]> = {
  ThumbProximal: [-0.0372, -0.022, -0.0335],
  ThumbIntermediate: [-0.0258, 0, -0.0258],
  ThumbDistal: [-0.0248, 0, -0.0248],
  IndexProximal: [-0.0873, -0.0023, -0.0356],
  IndexIntermediate: [-0.0332, 0, 0],
  IndexDistal: [-0.0321, 0, 0],
  MiddleProximal: [-0.1054, 0.003, -0.0118],
  MiddleIntermediate: [-0.0433, 0, 0],
  MiddleDistal: [-0.0376, 0, 0],
  RingProximal: [-0.1127, 0.0006, 0.0144],
  RingIntermediate: [-0.0366, 0, 0],
  RingDistal: [-0.0256, 0, 0],
  LittleProximal: [-0.1037, -0.0013, 0.0352],
  LittleIntermediate: [-0.0275, 0, 0],
  LittleDistal: [-0.023, 0, 0],
}

/** Normalized-humanoid stand-in: parent-chained nodes, rest = identity. */
const makeFakeVrm = (opts?: { fingers?: boolean }): VrmLike & { updates: number } => {
  const root = new THREE.Group()
  const skin = new THREE.Mesh(new THREE.BoxGeometry(0.4, FAKE_H, 0.25))
  skin.position.y = FAKE_H / 2
  root.add(skin)
  const bones = new Map<string, THREE.Object3D>()
  const offsets: Record<string, [number, number, number]> = { ...FAKE_OFFSETS }
  const chain: Array<[string, string | null]> = [
    ['hips', null], ['spine', 'hips'], ['chest', 'spine'], ['neck', 'chest'], ['head', 'neck'],
    ['leftShoulder', 'chest'], ['leftUpperArm', 'leftShoulder'], ['leftLowerArm', 'leftUpperArm'], ['leftHand', 'leftLowerArm'],
    ['rightShoulder', 'chest'], ['rightUpperArm', 'rightShoulder'], ['rightLowerArm', 'rightUpperArm'], ['rightHand', 'rightLowerArm'],
    ['leftUpperLeg', 'hips'], ['leftLowerLeg', 'leftUpperLeg'], ['leftFoot', 'leftLowerLeg'],
    ['rightUpperLeg', 'hips'], ['rightLowerLeg', 'rightUpperLeg'], ['rightFoot', 'rightLowerLeg'],
  ]
  if (opts?.fingers) {
    for (const side of ['left', 'right'] as const) {
      for (const [joint, off] of Object.entries(FAKE_FINGERS)) {
        const name = `${side}${joint}`
        const parent = joint.endsWith('Proximal')
          ? `${side}Hand`
          : side + joint.replace('Intermediate', 'Proximal').replace('Distal', 'Intermediate')
        chain.push([name, parent])
        offsets[name] = side === 'left' ? off : [-off[0], off[1], off[2]]
      }
    }
  }
  for (const [name, parent] of chain) {
    const node = new THREE.Object3D()
    node.name = name
    node.position.fromArray(offsets[name] ?? [0, 0, 0])
    ;(parent ? bones.get(parent)! : root).add(node)
    bones.set(name, node)
  }
  // A RAW skeleton beside the normalized one, because that is the shape the
  // real thing has and the difference is load-bearing (see the block comment
  // on `the retarget's writes have to reach the skinned skeleton`). The mesh
  // is skinned to RAW; `retarget` writes NORMALIZED; `update()` is the only
  // thing that carries one to the other.
  const rawBones = new Map<string, THREE.Object3D>()
  for (const [name, parent] of chain) {
    const node = new THREE.Object3D()
    node.name = `raw_${name}`
    node.position.fromArray(offsets[name] ?? [0, 0, 0])
    ;(parent ? rawBones.get(parent)! : root).add(node)
    rawBones.set(name, node)
  }
  // A minimal SKINNED mesh over the raw bones — the crowd tier reads its
  // skeleton for the palette, exactly as it would a real VRM's.
  const skinnedGeom = new THREE.BufferGeometry()
  skinnedGeom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0]), 3))
  skinnedGeom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9).fill(0), 3))
  skinnedGeom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(12), 4))
  skinnedGeom.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array([1,0,0,0, 1,0,0,0, 1,0,0,0]), 4))
  const rawList = [...rawBones.values()] as THREE.Bone[]
  const skinnedMesh = new THREE.SkinnedMesh(skinnedGeom, new THREE.MeshBasicMaterial())
  skinnedMesh.bind(new THREE.Skeleton(rawList, rawList.map(() => new THREE.Matrix4())), new THREE.Matrix4())
  root.add(skinnedMesh)

  const humanoidUpdate = (): void => {
    fake.updates++
    for (const [name, node] of bones) {
      const raw = rawBones.get(name)
      if (!raw) continue
      raw.quaternion.copy(node.quaternion)
      raw.position.copy(node.position)
    }
    root.updateMatrixWorld(true)
  }
  const fake = {
    scene: root,
    humanoid: {
      getNormalizedBoneNode: (n: string) => bones.get(n) ?? null,
      getRawBoneNode: (n: string) => rawBones.get(n) ?? null,
      autoUpdateHumanBones: true,
      update: humanoidUpdate,
    },
    updates: 0,
    update(_dt: number) {
      // Routed through the humanoid's own transfer, as the real VRM wrapper
      // does — the crowd tier calls `humanoid.update()` directly (no springs).
      if (!fake.humanoid.autoUpdateHumanBones) return
      humanoidUpdate()
    },
  }
  return fake
}

/**
 * THE WIELDED GUN IS GLUED TO THE DRAWN HAND — at every render sample, not
 * just at tick boundaries (2026-08-24, "the guns lag behind us a bit").
 *
 * The live loop renders BETWEEN ticks (alpha < 1), and three things had to
 * be true for the glue to hold there:
 *
 *  1. The attach frame must be INTERNALLY consistent: `af.pos` and
 *     `af.primPos` sampled from the same instant. It wasn't — the pose
 *     loop's maintained-matrix walk skipped unmapped intermediates (the
 *     VRM's shoulders), so every hand frame carried the PREVIOUS render
 *     frame's translation while `primPos` was current. The delta then
 *     double-counted a frame of travel: measured, the drawn gun oscillated
 *     ±6 cm fore-aft against the hand every frame at a 7 m/s run — which at
 *     30 fps reads exactly as "the gun is not attached". `AvatarTarget.gap`
 *     is the fix.
 *  2. The rig's prim-gun glue re-runs AFTER the retarget publishes this
 *     frame's attach frames (`rig.reglueWielded`, called by AvatarSync).
 *  3. GLB weapon skins place after `avatars.frame` (createApp order), for
 *     the same freshness.
 *
 * The suite stages the live-loop shape headlessly: interleaved half-alpha
 * render frames during a full-speed run.
 */

const setup = async (useAvatar: boolean) => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const scene = new THREE.Scene()
  const pools = new PrimPools(scene)
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const views = {
    pawn: useAvatar ? { ...pawnView(), avatar: { src: 'fake.vrm' } } : pawnView(),
    deagle: { rig: { pose: 'static' as const, hideParts: ['body'], bones: {
      barrel: { geom: box(0.05, 0.05, 0.3), pivot: [0, 0, 0] as [number, number, number], offset: [0, 0, 0] as [number, number, number] },
    } } },
  }
  const rig = new RigRenderer(pools, views)
  const fake = makeFakeVrm()
  const avatars = new AvatarSync(scene, views, rig, async () => fake)

  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
  const gun = seq.spawn('deagle', [0.2, 1.2, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
  world.step(seq.drain())

  const step = (move: number): void => {
    const f = neutralInput()
    f.move = [0, 0, -move]
    world.setInput(1, f)
    world.step()
    rig.frame(world, 1, DT)
    avatars.frame(world, DT, null)
  }
  for (let t = 0; t < 150; t++) step(0)
  await new Promise((r) => setTimeout(r, 0))
  for (let t = 0; t < 30; t++) step(0)
  let wielded = false
  for (const pair of world.wieldPairs().values()) if (pair.weapon.id === gun) wielded = true
  expect(wielded, 'auto-pickup wielded the gun').toBe(true)
  return { world, rig, avatars, fake, pawn, gun }
}

const gunPos = (rig: RigRenderer, gun: number): THREE.Vector3 =>
  new THREE.Vector3().setFromMatrixPosition([...rig.boneWorldOf(gun)!.values()][0]!)

describe('the wielded gun is glued to the drawn hand', () => {
  it('prims: no fore-aft trail at a full run', async () => {
    const { world, rig, avatars, pawn, gun } = await setup(false)
    void avatars
    const inPelvisFrame = (): THREE.Vector3 => {
      const p = gunPos(rig, gun)
      const m = rig.boneWorldOf(pawn)!.get('pelvis')!
      const sp = new THREE.Vector3().setFromMatrixPosition(m)
      const sq = new THREE.Quaternion().setFromRotationMatrix(m).invert()
      return p.sub(sp).applyQuaternion(sq)
    }
    const step = (move: number): void => {
      const f = neutralInput()
      f.move = [0, 0, -move]
      world.setInput(1, f)
      world.step()
      rig.frame(world, 1, DT)
    }
    const still = inPelvisFrame()
    for (let t = 0; t < 120; t++) step(1)
    const running = inPelvisFrame()
    expect(running.z, 'no travel trail on the prim path').toBeCloseTo(still.z, 2)
  })

  it('avatars: the gun-to-hand offset is CONSTANT across interleaved render alphas', async () => {
    const { world, rig, avatars, fake, gun } = await setup(true)
    // The live-loop shape: two render samples per two ticks, alpha 0.5 then 1.
    const offsets: THREE.Vector3[] = []
    for (let t = 0; t < 8; t++) {
      const f = neutralInput()
      f.move = [0, 0, -1]
      world.setInput(1, f)
      world.step()
      world.step()
      for (const alpha of [0.5, 1]) {
        rig.frame(world, alpha, DT * 2)
        avatars.frame(world, DT * 2, null)
        const g = gunPos(rig, gun)
        const hand = new THREE.Vector3()
        fake.humanoid.getRawBoneNode!('rightHand')!.getWorldPosition(hand)
        offsets.push(g.sub(hand))
      }
    }
    // Skip the first pair (still accelerating); the rest must agree to
    // millimetres — the pre-fix oscillation was ±6 cm, every frame.
    const settled = offsets.slice(2)
    const first = settled[0]!
    for (const o of settled) {
      expect(o.distanceTo(first), 'the gun does not wobble against the hand').toBeLessThan(0.01)
    }
  })

  it('avatars: the published hand frame is internally consistent (pos from THIS frame)', async () => {
    const { world, rig, avatars, fake, pawn } = await setup(true)
    const f = neutralInput()
    f.move = [0, 0, -1]
    world.setInput(1, f)
    for (let t = 0; t < 30; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }
    world.step()
    rig.frame(world, 0.5, DT)
    avatars.frame(world, DT, null)
    const af = (rig as unknown as { avatarBones: Map<number, Map<string, { pos: THREE.Vector3; primPos: THREE.Vector3 }>> })
      .avatarBones.get(pawn)!.get('handR')!
    const raw = new THREE.Vector3()
    fake.humanoid.getRawBoneNode!('rightHand')!.getWorldPosition(raw)
    // Pre-fix these differed by a full render frame of travel (~0.12 m at
    // this cadence) — the maintained matrix walk skipped the shoulder.
    expect(af.pos.distanceTo(raw), 'af.pos is the hand the mesh draws').toBeLessThan(1e-6)
  })
})
