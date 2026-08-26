import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { AnimFlags, DEFAULT_MORPH, DT, LocalSequencer, Registry, SimWorld, box, deriveBodyDims, neutralInput, qIdent } from '@schizo/engine'
import { AVATARS_SETTING_KEY, AVATAR_BUDGET, AvatarSync, PrimPools, RigRenderer, avatarsEnabled, fitGearOffset, type VrmLike } from '@schizo/client'
import { pawnView } from '@schizo/body'
import { registerAll } from './fixtures'

/**
 * The VRM retarget contract, headless with a FAKE humanoid (three-vrm's
 * loader is upstream's to test): the avatar binds over the posed prim rig,
 * the prim rig hides, the hips node lands on the pelvis bone's world
 * position, and mapped bones get finite, non-degenerate rotations.
 */

beforeAll(() => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
})

// --- The fake avatar's proportions. Deliberately SHORT-LEGGED relative to the
// prim (hips at 0.375 of height, where the prim's sit at 0.905/1.75 ≈ 0.517),
// because that is the case the hip correction exists for and the case whose
// sign is easy to get backwards. A fake with no mesh measures as an EMPTY box
// (min.y = +Infinity), which trips the degenerate guard and silently exercises
// nothing — so this one carries geometry.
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

describe('VRM avatar retarget', () => {
  it('binds over the prim rig, tracks the pelvis, poses mapped bones', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm()
    const avatars = new AvatarSync(scene, views, rig, async () => fake)

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())

    for (let t = 0; t < 130; t++) {
      world.step()
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0)) // let the fake "load" resolve
    world.step()
    rig.frame(world, 1, DT)
    avatars.frame(world, DT, null)

    // Bound: the prim body is REPLACED, spring-bone update ticking.
    //
    // `replacedEntities`, not `hiddenEntities` — the distinction is the whole
    // point. `hiddenEntities` means "first person", and the rig's write-out
    // carves two exceptions out of it FOR first person: the gun arm stays as a
    // viewmodel, and a ragdoll shows your own crumpling body. While the avatar
    // used that set, both exceptions fired in THIRD person too, so a wielding
    // character drew a prim arm holding the gun beside its avatar and a
    // ragdolling one drew the whole prim body inside the VRM.
    expect(rig.replacedEntities.has(pawn)).toBe(true)
    expect(rig.hiddenEntities.has(pawn), 'avatar must not claim the fp set').toBe(false)
    expect(fake.updates).toBeGreaterThan(0)

    // Hips ride the pelvis bone's world position — horizontally exactly, and
    // vertically offset by this avatar's own leg-proportion difference so its
    // FEET land where the prim's do rather than hovering (hipOffsetY).
    const pelvis = rig.boneWorldOf(pawn)!.get('pelvis')!
    const want = new THREE.Vector3().setFromMatrixPosition(pelvis)
    const hips = fake.humanoid.getNormalizedBoneNode('hips')!
    const got = hips.getWorldPosition(new THREE.Vector3())
    expect(Math.hypot(got.x - want.x, got.z - want.z), 'hips track the pelvis in plan').toBeLessThan(0.01)

    // …and vertically the SOLES coincide, which is the invariant that matters
    // and the one whose sign reads backwards. Derived here from the fake's
    // declared proportions rather than from the implementation, so this is an
    // independent check and not a restatement:
    //   fit scale s   = capsuleHeight / FAKE_H          (avatar fitted by height)
    //   avatar sole   = hipsWorldY − FAKE_HIP_Y·s
    //   prim sole     = pelvisWorldY − (capsuleHalf + pelvis pivot.y)
    // A short-legged avatar must therefore hang its hips BELOW the prim pelvis.
    // Pinned the other way it stands in the air — which is exactly what shipped:
    // the avatar floated by twice the proportion gap, poked out the top of the
    // selection box, and held its wielded gun a hand's width below the muzzle.
    const dims = deriveBodyDims(DEFAULT_MORPH)
    const s = dims.capsuleHeight / FAKE_H
    const avatarSole = got.y - FAKE_HIP_Y * s
    const primSole = want.y - (dims.capsuleHalf + (pawnView().rig!.bones.pelvis?.pivot[1] ?? 0))
    expect(avatarSole, 'avatar soles land on the prim sole plane').toBeCloseTo(primSole, 6)
    expect(got.y, 'short legs hang BELOW the prim pelvis, never above').toBeLessThan(want.y)

    // Mapped limbs got finite, normalized rotations (no NaN, no zeros).
    for (const name of ['leftUpperArm', 'rightUpperLeg', 'head']) {
      const q = fake.humanoid.getNormalizedBoneNode(name)!.quaternion
      expect(Number.isFinite(q.x + q.y + q.z + q.w)).toBe(true)
      expect(Math.abs(q.length() - 1)).toBeLessThan(1e-3)
    }

    // No firstPerson layers: hide named heads, keep the posed body.
    avatars.frame(world, DT, pawn)
    expect(fake.scene.visible).toBe(true)
    avatars.frame(world, DT, null)
    expect(fake.scene.visible).toBe(true)
  })

  it('points the WRISTS where the prim points them, on a rig that stops at the wrist', async () => {
    // THE BUG. The stock `body.vrm` is a 21-bone Mixamo rig with no finger
    // bones at all, so the hand's mapped child (`leftMiddleProximal`) resolves
    // to nothing and the correction pass had no child direction to read. It
    // fell back to IDENTITY — which asserts the two skeletons' bone axes
    // already agree, and they never do: a prim hand runs down its own −Y, a VRM
    // hand runs outward along the arm. Measured on the stock avatar at idle,
    // both hands sat 90.0° out, pointing straight forward from the wrist while
    // the arm hung down. That was "the hands are bent outwards", and it showed
    // only on avatars because only avatars are retargeted.
    //
    // The FOREARM was exact in the same frame — its child (`leftHand`) exists —
    // which is why this measures the pair. A hand is only as right as the
    // forearm above it, and asserting the hand alone would not say which of the
    // two the retarget had lost.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm()
    const avatars = new AvatarSync(scene, views, rig, async () => fake)

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 200; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }
    await new Promise((r) => setTimeout(r, 0))
    for (let t = 0; t < 30; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }

    const primBones = rig.boneWorldOf(pawn)!
    const q = new THREE.Quaternion()
    const p = new THREE.Vector3()
    const s = new THREE.Vector3()
    /** Where a PRIM bone points: its own `offset` axis, carried to world. */
    const primDir = (name: string): THREE.Vector3 => {
      primBones.get(name)!.decompose(p, q, s)
      const off = pawnView().rig!.bones[name].offset
      return new THREE.Vector3(off[0], off[1], off[2]).normalize().applyQuaternion(q)
    }
    /** Where an AVATAR bone points: the axis it arrives on from its parent
     *  (a normalized bone's own `position`, rest rotations being identity),
     *  carried by the rotation the retarget just gave it. A hand continues its
     *  forearm, which is the whole reason that axis is the right reference when
     *  there is no finger to read. */
    const avatarDir = (name: string): THREE.Vector3 => {
      const node = fake.humanoid.getNormalizedBoneNode(name)!
      const rest = node.position.clone().normalize()
      return rest.applyQuaternion(node.getWorldQuaternion(q))
    }
    const deg = (a: THREE.Vector3, b: THREE.Vector3): number => (a.angleTo(b) * 180) / Math.PI

    for (const [side, hand, lowerArm] of [
      ['L', 'leftHand', 'leftLowerArm'],
      ['R', 'rightHand', 'rightLowerArm'],
    ] as const) {
      const forearm = deg(primDir(`foreArm${side}`), avatarDir(lowerArm))
      const wrist = deg(primDir(`hand${side}`), avatarDir(hand))
      expect(forearm, `foreArm${side} tracks the prim`).toBeLessThan(2)
      // The budget is the forearm's, not a looser one: the hand is retargeted
      // by the same machinery and has no excuse to be worse. Pre-fix this read
      // 90.0° while the forearm read 0.0°.
      expect(wrist, `hand${side} tracks the prim as closely as its forearm does`).toBeLessThan(2)
    }
  })

  it('curls the finger joints the bone map cannot reach — the paddle hand, pinned', async () => {
    // The map drives one joint per finger and a VRM has three, so ten joints a
    // hand had no driver and sat at their rest: two bent knuckles and three
    // dead-straight fingers. `FINGER_MID` in avatar.ts carries the measurements
    // and the ratios; this pins the shape of the result.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm({ fingers: true })
    const avatars = new AvatarSync(scene, views, rig, async () => fake)

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 200; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }
    await new Promise((r) => setTimeout(r, 0))
    for (let t = 0; t < 30; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }

    /** How far a joint has bent from ITS rest. Sound for the followers and only
     *  for them: a normalized bone rests at identity, while a driven knuckle
     *  carries the skeletons' axis correction and does not. */
    const bend = (name: string): number => {
      const n = fake.humanoid.getNormalizedBoneNode(name)
      expect(n, `${name} is in this avatar`).not.toBeNull()
      return (2 * Math.acos(Math.min(1, Math.abs(n!.quaternion.w))) * 180) / Math.PI
    }

    for (const finger of ['Index', 'Middle', 'Ring', 'Little', 'Thumb'] as const) {
      for (const joint of ['Intermediate', 'Distal'] as const) {
        expect(bend(`left${finger}${joint}`), `left${finger}${joint} bends`).toBeGreaterThan(3)
        expect(bend(`right${finger}${joint}`), `right${finger}${joint} bends`).toBeGreaterThan(3)
      }
    }
    // The two fingers the prim has no bone for take the middle's bend whole —
    // on the prim they ARE the middle, so anything else would be invention.
    expect(bend('leftRingProximal'), 'ring follows the middle').toBeCloseTo(bend('leftMiddleIntermediate'), 4)
    expect(bend('leftLittleProximal'), 'little follows the middle').toBeCloseTo(bend('leftMiddleIntermediate'), 4)
    // …and the curl tapers toward the fingertip rather than hinging flat.
    expect(bend('leftMiddleDistal')).toBeLessThan(bend('leftMiddleIntermediate'))
    // The thumb opposes rather than curls: it lends less of its bend on than a
    // finger does, or it reads as a claw.
    expect(bend('leftThumbIntermediate')).toBeLessThan(bend('leftMiddleIntermediate'))
  })

  it('first person hides named head meshes, not the whole avatar', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm()
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.4, 1, 0.25))
    body.name = 'Body'
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2))
    head.name = 'Head'
    fake.scene.add(body, head)
    const avatars = new AvatarSync(scene, views, rig, async () => fake)

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 130; t++) {
      world.step()
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0))
    world.step()
    rig.frame(world, 1, DT)
    avatars.frame(world, DT, null)

    expect(fake.scene.visible).toBe(true)
    expect(body.visible, 'third person shows the body').toBe(true)
    expect(head.visible, 'third person shows the head').toBe(true)

    avatars.frame(world, DT, pawn)
    expect(fake.scene.visible, 'the avatar stays in the world').toBe(true)
    expect(body.visible, 'first person keeps the posed body').toBe(true)
    expect(head.visible, 'first person hides the head').toBe(false)
    expect(fake.humanoid.getNormalizedBoneNode('head')!.scale.x, 'head bone collapsed').toBe(0)
    avatars.frame(world, DT, null)
    expect(fake.humanoid.getNormalizedBoneNode('head')!.scale.x, 'third person restores the head').toBe(1)
  })

  it('drops the leg-length correction while ragdolling, so the avatar stays out of the floor', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm()
    const avatars = new AvatarSync(scene, views, rig, async () => fake)

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 200; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }
    await new Promise((r) => setTimeout(r, 0))
    for (let t = 0; t < 3; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }

    const bone = (n: string) => fake.humanoid.getNormalizedBoneNode(n)!.getWorldPosition(new THREE.Vector3())
    const primPelvis = () => new THREE.Vector3().setFromMatrixPosition(rig.boneWorldOf(pawn)!.get('pelvis')!)

    // Standing, the correction is ON and pulls the short-legged fake's hips
    // well below the prim pelvis — that is the whole point of it.
    const standing = primPelvis().y - bone('hips').y
    expect(standing, 'standing: the correction applies').toBeGreaterThan(0.1)

    // Knock it flat. High impulse, low damage: a knockdown, not a kill, so the
    // release side gets exercised too.
    const ent = world.entities.get(pawn)!
    const c = world.bodies.get(ent.partIds.get('body')!)!.currPos
    world.step([{ seq: 900, op: {
      t: 'hit', target: pawn, part: 'body',
      point: [c[0], c[1] + 0.35, c[2] + 0.3], dir: [0, 0, -1],
      amount: 5, impulse: 2600, kind: 'bullet', source: 99,
    } }])

    // Sampled every tick rather than at one chosen moment, so the assert does
    // not depend on guessing when the body settles.
    let sawRagdoll = 0
    let worstResidual = 0
    let deepest = Infinity
    let deepestRag = Infinity
    for (let t = 0; t < 400; t++) {
      world.step()
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
      const rag = rig.ragdollBlendOf(pawn)
      sawRagdoll = Math.max(sawRagdoll, rag)
      const low = Math.min(bone('leftFoot').y, bone('rightFoot').y, bone('hips').y, bone('head').y)
      deepest = Math.min(deepest, low)
      // The correction must fade in exact proportion to how much the pose has
      // become physics — asserted as the LAW, every tick, rather than as a
      // threshold at one chosen moment. At rag = 1 the pelvis is a physical
      // position and the hips sit exactly on it; in between they interpolate.
      worstResidual = Math.max(
        worstResidual,
        Math.abs(Math.abs(bone('hips').y - primPelvis().y) - standing * (1 - rag)),
      )
      if (rag > 0.99) deepestRag = Math.min(deepestRag, low)
    }
    expect(sawRagdoll, 'the pawn really did ragdoll').toBeGreaterThan(0.99)
    expect(worstResidual, 'the correction fades exactly with the doll blend').toBeLessThan(1e-6)

    // …and the whole point: no drawn bone ends up under the world. Left as a
    // separate assert from the one above because it is the SYMPTOM — a body
    // half through the floor — and it should keep failing even if someone
    // reintroduces the sink by a different route than the hip offset.
    expect(deepestRag, 'no avatar bone below the ground while limp').toBeGreaterThan(-0.02)
    expect(deepest, 'nor at any point in the knockdown').toBeGreaterThan(-0.02)
  })

  it('drops the same correction when SEATED, so a rider sits on the seat', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm()
    const avatars = new AvatarSync(scene, views, rig, async () => fake)

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const veh = seq.spawn('truck', [0, 0.4, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [5, 2, 5], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 200; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }
    await new Promise((r) => setTimeout(r, 0))
    for (let t = 0; t < 3; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }

    const hips = () => fake.humanoid.getNormalizedBoneNode('hips')!.getWorldPosition(new THREE.Vector3())
    const primPelvis = () => new THREE.Vector3().setFromMatrixPosition(rig.boneWorldOf(pawn)!.get('pelvis')!)
    expect(primPelvis().y - hips().y, 'standing: the correction applies').toBeGreaterThan(0.1)

    // The server's enter-seat op triple.
    seq.submit({ t: 'possess', id: pawn, client: null, seat: '' })
    seq.submit({ t: 'ghost', id: pawn, on: true })
    seq.submit({ t: 'possess', id: veh, client: 1, seat: 'driver' })
    world.step(seq.drain())
    for (let t = 0; t < 120; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }

    expect(world.ownerSeatOf(world.entities.get(pawn)!), 'the pawn really is seated').not.toBeNull()
    // A seated pelvis is pinned to the SEAT MOUNT, not held up by legs, so the
    // leg-length correction means nothing there and only buries the rider in
    // the cushion — the truck seats a hip at ~1.01 and the stock avatar sat
    // 0.19 m under it.
    expect(Math.abs(hips().y - primPelvis().y), 'seated: hips sit ON the pelvis').toBeLessThan(1e-6)
  })

  it('rebuilds a slot offset for BODY SIZE too, on both sides of the wire', async () => {
    // A slot offset is a length on a body (ADR 0007) and nothing was scaling
    // it — on either side. Measured before the fix: a 1.8x wearer holstered
    // its pistol 0.096 m INSIDE its own hip, a 0.65x one wore it floating
    // 0.099 m clear, and the sim pinned both at the canonical spot regardless
    // of a capsule ranging from 0.57 to 1.57 half-height.
    const pelvis = pawnView().rig!.bones.pelvis
    const HALF_W = 0.17 // the pelvis box's authored half-width
    const CLEARANCE = 0.21 - HALF_W // …and the gun's own thin half, per PLAYER_SLOTS
    const out = new THREE.Vector3()

    for (const s of [0.65, 1, 1.8]) {
      // A morphed bone is the authored one with its geometry scaled; that ratio
      // IS the body's size, so the fit needs no separate table to consult.
      const grown = { ...pelvis, geom: box(0.34 * s, 0.17 * s, 0.22 * s), offset: [0, 0.055 * s, 0] as [number, number, number] }
      fitGearOffset([0.21, -0.02, 0.13], pelvis, grown, null, out)
      expect(out.x, `holster hugs a ${s}x hip, keeping its own clearance`).toBeCloseTo(HALF_W * s + CLEARANCE, 6)
    }
    // Identity is exactly the authored number, untouched — the property the
    // whole morph rides on, and the reason the goldens do not move.
    fitGearOffset([0.21, -0.02, 0.13], pelvis, pelvis, null, out)
    expect(out.toArray()).toEqual([0.21, -0.02, 0.13])

    // …and the SIM pin scales with the body too, so the physics body is not
    // left inside the torso it hangs off.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1, { morph: { height: 1.8, girth: 1.8 } })
    const gun = seq.spawn('deagle', [0.4, 1, 0.3], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: gun })
    world.step(seq.drain())
    for (let t = 0; t < 200; t++) world.step()

    const ent = world.entities.get(pawn)!
    const dims = deriveBodyDims(ent.morph)
    const body = world.bodies.get(ent.partIds.get('body')!)!
    const gunBody = world.bodies.get(world.entities.get(gun)!.partIds.values().next().value!)!
    const lateral = gunBody.currPos[0] - body.currPos[0]
    expect(dims.radiusFactor, 'the giant really is 1.8x').toBeCloseTo(1.8, 6)
    expect(lateral, 'the pinned holster rides out with the hip').toBeCloseTo(0.26 * dims.radiusFactor, 4)
  })

  it('rebuilds a slot offset for an avatar: the body moves, the clearance does not', () => {
    // The hat slot, spelled out. The prim head box reaches 0.2375 above its
    // own pivot (offset 0.12 + half-height 0.1175) and the authored y is 0.28,
    // so 0.0425 of that is HAT, not head.
    const head = pawnView().rig!.bones.head
    const out = new THREE.Vector3()
    const SURFACE = 0.12 + 0.1175
    const CLEARANCE = 0.28 - SURFACE

    // An avatar proportioned like the prim changes nothing at all — the same
    // identity property the morph rides on (ADR 0007).
    fitGearOffset([0, 0.28, -0.03], head, head, new THREE.Vector3(1, 1, 1), out)
    expect(out.toArray()).toEqual([0, 0.28, -0.03])

    // A big-headed avatar (the stock VRM measures 1.95× here) lifts the hat by
    // the whole growth of the HEAD and not a millimetre more. Scaling the
    // authored 0.28 instead would give 0.547 and float it 4 cm clear.
    fitGearOffset([0, 0.28, -0.03], head, head, new THREE.Vector3(1.9533, 1.9533, 1.9533), out)
    expect(out.y).toBeCloseTo(SURFACE * 1.9533 + CLEARANCE, 6)
    expect(out.y - SURFACE * 1.9533, 'the hat keeps its own thickness').toBeCloseTo(CLEARANCE, 6)
    expect(out.y).toBeLessThan(0.28 * 1.9533)

    // …and z is NOT a clearance: 0.03 is a nudge inside a head 0.13 deep, so
    // it takes the plain proportion. Shifting it by a surface it never touched
    // would fling the hat off the back of the head.
    expect(out.z).toBeCloseTo(-0.03 * 1.9533, 6)

    // Mirrored slots stay mirrored (hipL is hipR negated).
    const pelvis = pawnView().rig!.bones.pelvis
    const r = new THREE.Vector3()
    const l = new THREE.Vector3()
    const ratio = new THREE.Vector3(0.7126, 0.8568, 0.7126)
    fitGearOffset([0.21, -0.02, 0.13], pelvis, pelvis, ratio, r)
    fitGearOffset([-0.21, -0.02, 0.13], pelvis, pelvis, ratio, l)
    expect(l.x).toBeCloseTo(-r.x, 9)
    expect(r.x, 'holster hugs a narrower hip, keeping its 0.04 of gun').toBeCloseTo(0.17 * 0.7126 + 0.04, 6)
  })

  it('hangs worn gear off the AVATAR bone, not the prim one', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = {
      pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } },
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
    const gun = seq.spawn('deagle', [0.3, 1, 0.2], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    // HOLSTER it — the replicated gear op, the same one the pawn's Q does.
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: gun })
    world.step(seq.drain())

    for (let t = 0; t < 140; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }
    await new Promise((r) => setTimeout(r, 0))
    for (let t = 0; t < 3; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }
    expect(world.entities.get(pawn)!.gear.hipR, 'the gun is holstered').toBe(gun)

    // The holster socket rides the avatar's pelvis. Same measurement as the
    // wield test: re-run the write-out with the avatar's frame withdrawn, at
    // dt = 0 so nothing else can move, and the difference is the remap alone.
    const af = rig.avatarBones.get(pawn)?.get('pelvis')
    expect(af, 'the avatar publishes its gear bones').toBeDefined()
    rig.frame(world, 1, 0)
    const withAvatar = new THREE.Vector3().setFromMatrixPosition(rig.boneWorldOf(gun)!.get('barrel')!)
    rig.avatarBones.delete(pawn)
    rig.frame(world, 1, 0)
    const withPrim = new THREE.Vector3().setFromMatrixPosition(rig.boneWorldOf(gun)!.get('barrel')!)

    // It moved, and it moved TOWARD the avatar's pelvis: the short-legged fake
    // carries its hips well below the prim's, and a holster that stayed on the
    // prim bone would hang in the air above the character's hip.
    expect(withAvatar.distanceTo(withPrim), 'the holster actually moved').toBeGreaterThan(0.02)
    expect(withAvatar.distanceTo(af!.pos)).toBeLessThan(withPrim.distanceTo(af!.pos))
  })

  it('keeps a HIP holster on the hip at speed — the socket is not a frame stale', async () => {
    // THE BUG. The hips are the one bone whose POSITION the retarget overrides
    // (the leg-proportion correction), and the attach frame was published
    // BEFORE that — so a hip socket carried `node.position` from the previous
    // frame and was a frame older than the prim bone `applyAttach` pairs it
    // against. The delta could not close the gap, so the gear sat one frame of
    // TRAVEL behind: measured at 7 m/s, 11.5 cm astern of the hip, which reads
    // as a holstered pistol floating along behind the body.
    //
    // Gear on the CHEST was always fine — nothing overrides that node's
    // position — which is exactly how it was reported: "the rifle seems to stay
    // attached to our back just fine".
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = {
      pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } },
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
    const gun = seq.spawn('deagle', [0.3, 1, 0.2], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    seq.submit({ t: 'gear', id: pawn, slot: 'hipR', item: gun })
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
    for (let t = 0; t < 10; t++) step(0)
    expect(world.entities.get(pawn)!.gear.hipR, 'the gun is holstered').toBe(gun)

    /** Where the gun sits in the wearer's PELVIS frame — the frame the slot's
     *  `boneOffset` is authored in, so it is the number that must not move. */
    const inPelvisFrame = (): THREE.Vector3 => {
      const g = rig.boneWorldOf(gun)
      const w = rig.boneWorldOf(pawn)!
      expect(g, 'the gun is drawn').toBeTruthy()
      const p = new THREE.Vector3().setFromMatrixPosition([...g!.values()][0]!)
      const m = w.get('pelvis')!
      const sp = new THREE.Vector3().setFromMatrixPosition(m)
      const sq = new THREE.Quaternion().setFromRotationMatrix(m).invert()
      return p.sub(sp).applyQuaternion(sq)
    }

    const still = inPelvisFrame()
    for (let t = 0; t < 120; t++) step(1) // up to a full run
    const running = inPelvisFrame()

    // Fore-aft is the axis a travel lag shows on, and it must not move at all.
    expect(running.z, 'the holster does not trail').toBeCloseTo(still.z, 3)
    // The whole offset stays put bar the pelvis's own gait yaw, which is real
    // motion the gun should share rather than a socket coming adrift.
    expect(running.distanceTo(still), 'the holster stays on the hip').toBeLessThan(0.03)
  })

  it('draws a wielded weapon on the AVATAR hand, not the prim one', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    // A minimal static skin for the gun — enough that the rig DRAWS it, which
    // is the path the remap lives on (a wielded weapon is a rigged entity
    // posed from its own body, not a pooled prim).
    const views = {
      pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } },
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
    const gun = seq.spawn('deagle', [0.3, 1, 0.2], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())

    // Wield, straight from the replicated facts the rig derives on: the pawn
    // carries the WIELD flag, the weapon's authority holder is that client.
    // `world.wieldPairs()` — the one shared pairing rule — does the rest.
    const pawnEnt = world.entities.get(pawn)!
    const gunEnt = world.entities.get(gun)!
    for (let t = 0; t < 140; t++) {
      world.step()
      pawnEnt.animFlags |= AnimFlags.WIELD // the pawn script rewrites these
      gunEnt.authHolder = 1                // every tick — set them after it
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0))
    for (let t = 0; t < 3; t++) {
      world.step()
      pawnEnt.animFlags |= AnimFlags.WIELD // the pawn script rewrites these
      gunEnt.authHolder = 1                // every tick — set them after it
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }
    expect(world.wieldPairs().get(1)?.weapon.id, 'the pawn is wielding the gun').toBe(gun)

    // The avatar published a hand delta, and it is the real proportion gap —
    // not a rounding artefact. (Fake: hips 0.375 of height against the prim's
    // 0.517, so its whole arm hangs lower.)
    const af = rig.avatarBones.get(pawn)?.get('handR')
    expect(af, 'the avatar publishes its wield hand').toBeDefined()
    const delta = af!.pos.clone().sub(af!.primPos)
    expect(delta.length(), 'a real gap, not float noise').toBeGreaterThan(0.02)

    // The drawn gun moved by exactly that delta. Measured by re-running the
    // write-out with the avatar's published frame withdrawn — same sim state,
    // same tick, the ONLY difference being whether the remap had anything to
    // apply. Anything else (comparing against the sim body, say) would also
    // fold in the bone's own pivot and prove less.
    // One more write-out FIRST, so the remap consumes the delta just asserted
    // rather than the previous frame's. (The rig draws before the retarget, so
    // in the live loop it is always one frame behind — see `AttachFrame`. Here
    // that would show up as ~3e-5 of slop and muddy an otherwise exact claim.)
    rig.frame(world, 1, 0)
    const drawnWith = new THREE.Vector3().setFromMatrixPosition(rig.boneWorldOf(gun)!.get('barrel')!)
    rig.avatarBones.delete(pawn)
    rig.frame(world, 1, 0) // dt = 0: no clock advances, so the ONLY difference
                           // between the two write-outs is the remap itself
    const drawnWithout = new THREE.Vector3().setFromMatrixPosition(rig.boneWorldOf(gun)!.get('barrel')!)
    const moved = drawnWith.clone().sub(drawnWithout)
    expect(moved.length(), 'the gun actually moved, and by the hand gap').toBeGreaterThan(0.02)
    expect(moved.x, 'gun follows the avatar hand in x').toBeCloseTo(delta.x, 6)
    expect(moved.y, 'gun follows the avatar hand in y').toBeCloseTo(delta.y, 6)
    expect(moved.z, 'gun follows the avatar hand in z').toBeCloseTo(delta.z, 6)
  })
})

/**
 * The MIXER path's tests went with it (2026-08-23).
 *
 * `clipOwnsPose`, `retargetLibClip`, `libToHumanoid`, `rotationOnlyClip`,
 * `clipFootPlant` and `ZOMBIE_WALK_HYSTERESIS` all served a
 * `THREE.AnimationMixer` that owned the drawn pose for a clip's duration. It
 * was unreachable from the day it shipped (its gate required a state only it
 * set) and is superseded rather than merely deleted: authored motion reaches a
 * body through the MUSCLES now, where physics can interrupt it, and through
 * `RigDef.gaitClip`, which blends over the pose instead of seizing it.
 *
 * The deletion was attempted once before and reverted after it broke the game.
 * What made the second attempt safe is directly above this comment: the fake
 * VRM grew a raw skeleton and the `autoUpdateHumanBones` bridge, so the suite
 * can finally see the thing that broke.
 */

/**
 * THE BODIES SWITCH — skinned avatars, or the prim rig underneath them.
 *
 * The prim rig is drawn ALWAYS; an avatar's only structural act is to add its
 * entity to `rig.replacedEntities`, which zero-scales the prims it is standing
 * in for. So "prim mode" is not a second render path — it is the absence of
 * that suppression, and these tests assert exactly that rather than counting
 * meshes.
 *
 * It is read from localStorage every frame (the way `render/audio.ts` reads
 * its volumes) because a setting is a plain key with no change event, and
 * polling is what makes the menu toggle land on the next frame instead of the
 * next reload. That is worth a live test in both directions: the bug this
 * shape prevents is a switch that only works one way, which reads as "the
 * toggle is broken" the second time anybody touches it.
 */
/**
 * THE RETARGET'S WRITES HAVE TO REACH THE SKINNED SKELETON.
 *
 * This is the coverage hole that let a broken build past 1,110 green tests.
 *
 * A VRM carries TWO skeletons. `retarget` poses the NORMALIZED bones — that is
 * what `bind` collects into `inst.targets`
 * (`vrm.humanoid.getNormalizedBoneNode`). The mesh is skinned to the RAW ones.
 * The only thing joining them is `autoUpdateHumanBones`, which three-vrm
 * documents as "copies pose from normalizedHumanBones to rawHumanBones on
 * update". Turn it off and every write still happens, every assertion about
 * normalized bones still passes, and the character freezes in its bind pose at
 * the world origin while `replacedEntities` hides the prim body underneath it.
 *
 * That is exactly what shipped, and the suite could not see it: the fake VRM
 * had no raw bones and no flag, so `!== undefined` was false and the branch
 * never ran headlessly. Verified against the live game before writing this —
 * raw `hips` and `Normalized_hips` are distinct nodes, the flag is `true`, and
 * all 23 targets are normalized.
 */
describe('the retarget\'s writes have to reach the skinned skeleton', () => {
  /** Boot a world with one bound avatar, using this file's own idiom. */
  const bound = async (): Promise<{
    world: SimWorld; rig: RigRenderer; avatars: AvatarSync
    fake: ReturnType<typeof makeFakeVrm>; pawn: number
  }> => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm()
    const avatars = new AvatarSync(scene, views, rig, async () => fake)
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    // OFF THE ORIGIN, deliberately. A VRM whose bones are never driven sits at
    // the world origin in its bind pose, so a pawn spawned at 0,0 makes
    // "tracking the body" and "frozen at bind" the same answer in plan — the
    // assertion below would pass either way, which is how a vacuous test looks.
    const pawn = seq.spawn('pawn', [2.5, 3, -1.5], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 60; t++) {
      world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0)) // let the fake "load" resolve
    world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null)
    return { world, rig, avatars, fake, pawn }
  }

  it('drives the RAW bones, not just the normalized ones it writes', async () => {
    const { rig, fake, pawn } = await bound()
    expect(rig.replacedEntities.has(pawn), 'the avatar is actually bound').toBe(true)

    // The same invariant the normalized test above asserts, read off the RAW
    // skeleton instead — because raw is what the mesh is skinned to, and raw is
    // what stayed in its bind pose when the bridge went down.
    const pelvis = rig.boneWorldOf(pawn)!.get('pelvis')!
    const want = new THREE.Vector3().setFromMatrixPosition(pelvis)
    const got = fake.humanoid.getRawBoneNode!('hips')!.getWorldPosition(new THREE.Vector3())
    expect(Math.hypot(got.x - want.x, got.z - want.z), 'raw hips track the pelvis in plan')
      .toBeLessThan(0.01)
  })

  it('leaves autoUpdateHumanBones ON, because it is the only bridge', async () => {
    // The single assertion that would have caught the shipped bug outright:
    // `retarget` writes normalized, and nothing else copies normalized to raw.
    const { fake } = await bound()
    expect(fake.humanoid.autoUpdateHumanBones, 'the bridge must be up').toBe(true)
  })

  it('…and with the bridge down the mesh freezes — the failure itself, pinned', async () => {
    // Proves the two above are not vacuous. Holding the flag off every frame
    // stands in for the code that set it wrong, and reproduces exactly what a
    // player saw: a body frozen in its bind pose while the prim underneath it
    // stays hidden.
    const { world, rig, avatars, fake, pawn } = await bound()
    // Hold the flag off every frame, standing in for the code that set it wrong.
    // Move the body well away from where it was bound so "frozen" and "tracking"
    // cannot be confused.
    for (let t = 0; t < 60; t++) {
      world.step(); rig.frame(world, 1, DT)
      fake.humanoid.autoUpdateHumanBones = false
      avatars.frame(world, DT, null)
      fake.humanoid.autoUpdateHumanBones = false
    }
    const pelvis = rig.boneWorldOf(pawn)!.get('pelvis')!
    const want = new THREE.Vector3().setFromMatrixPosition(pelvis)
    const got = fake.humanoid.getRawBoneNode!('hips')!.getWorldPosition(new THREE.Vector3())
    // The normalized bones ARE being written — the retarget ran all along.
    const norm = fake.humanoid.getNormalizedBoneNode('hips')!.getWorldPosition(new THREE.Vector3())
    expect(Math.hypot(norm.x - want.x, norm.z - want.z), 'the retarget still ran')
      .toBeLessThan(0.01)
    // …and none of it reached the skeleton the mesh actually uses.
    expect(Math.abs(got.y - want.y), 'bridge down ⇒ the skinned skeleton is frozen')
      .toBeGreaterThan(0.05)
  })
})

describe('the bodies switch', () => {
  const KEY = `schizo.setting.${AVATARS_SETTING_KEY}`
  let store: Map<string, string>
  const stubStorage = (): void => {
    store = new Map()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    })
  }

  afterEach(() => {
    Reflect.deleteProperty(globalThis as object, 'localStorage')
  })

  it('reads the key, and treats anything but a stored Prims as on', () => {
    stubStorage()
    // ABSENT IS ON. A fresh profile has never opened the menu, and defaulting
    // a cosmetic switch to the cheap-but-wrong-looking option would ship the
    // game looking like its own debug view.
    expect(avatarsEnabled(), 'absent should read as on').toBe(true)
    store.set(KEY, '0')
    expect(avatarsEnabled(), "index 0 is 'Avatars'").toBe(true)
    store.set(KEY, '1')
    expect(avatarsEnabled(), "index 1 is 'Prims'").toBe(false)
  })

  it('survives having no storage at all', () => {
    // A sandboxed iframe THROWS on access rather than returning null, and the
    // headless test runner has no localStorage either — so the unguarded
    // version would take the whole renderer down on the first frame.
    Reflect.deleteProperty(globalThis as object, 'localStorage')
    expect(avatarsEnabled(), 'no storage should read as on').toBe(true)
  })

  it('binds nothing while it is off, and the prims are left drawing', async () => {
    stubStorage()
    store.set(KEY, '1')
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    let loads = 0
    const avatars = new AvatarSync(scene, views, rig, async () => {
      loads++
      return makeFakeVrm()
    })

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 20; t++) {
      world.step()
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0))
    avatars.frame(world, DT, null)

    // Not merely hidden — never FETCHED. The point of prim mode is that the
    // skinned meshes and their draw calls do not exist, so a version that
    // loaded them and set `visible = false` would measure almost the same and
    // be useless for the thing this switch is for.
    expect(loads, 'a VRM must not even load while bodies are prims').toBe(0)
    expect(rig.replacedEntities.has(pawn), 'the prim body must keep drawing').toBe(false)
  })

  it('binds anyway for a dev tool that set forceAvatars', async () => {
    // THE STUDIO'S BUG, pinned. The studio and the game share an origin, so
    // they share localStorage — switching the GAME to prims (a reasonable
    // thing to do while studying prim models) silently turned the studio's
    // `skin` button into a no-op, in another tab, with the button still lit.
    // A quality preference may veto the game; it may not veto a direct
    // instruction from a dev tool.
    stubStorage()
    store.set(KEY, '1')
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    let loads = 0
    const avatars = new AvatarSync(scene, views, rig, async () => {
      loads++
      return makeFakeVrm()
    })
    avatars.forceAvatars = true

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 20; t++) {
      world.step()
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0))
    avatars.frame(world, DT, null)

    expect(loads, 'the VRM must load despite the Prims setting').toBeGreaterThan(0)
    expect(avatars.isBound(pawn), 'and it must actually be bound').toBe(true)
  })

  it('leaves the setting in charge by default', () => {
    // The override is opt-in. Nothing in the game sets it, so a shipped path
    // still answers to the player's choice — which is the whole reason the
    // studio needed a flag rather than a change to `avatarsEnabled`.
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const avatars = new AvatarSync(scene, views, new RigRenderer(pools, views))
    expect(avatars.forceAvatars).toBe(false)
  })

  it('tears down live when switched off, and rebinds when switched back on', async () => {
    stubStorage()
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const avatars = new AvatarSync(scene, views, rig, async () => makeFakeVrm())

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    const settle = async (): Promise<void> => {
      for (let t = 0; t < 20; t++) {
        world.step()
        rig.frame(world, 1, DT)
        avatars.frame(world, DT, null)
      }
      await new Promise((r) => setTimeout(r, 0))
      world.step()
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }

    await settle()
    expect(rig.replacedEntities.has(pawn), 'should have bound with the switch on').toBe(true)
    const bound = scene.children.length

    // OFF — the same teardown a despawn takes, on the very next frame.
    store.set(KEY, '1')
    avatars.frame(world, DT, null)
    expect(rig.replacedEntities.has(pawn), 'the prim body must come back').toBe(false)
    expect(scene.children.length, 'the skinned mesh must leave the scene').toBeLessThan(bound)
    // `avatarBones` is load-bearing and would fail silently: an `AttachFrame`
    // holds an ABSOLUTE world position, so a stale one left behind here parks a
    // wielded gun at the world point the avatar's hand occupied at teardown,
    // and it stays there while the body walks off.
    expect(rig.avatarBones.has(pawn), 'stale bone frames would strand a wielded gun').toBe(false)

    // ON again — the direction that would break if the reserve wedged. It
    // cannot: `instances` and `pending` are disjoint by construction (the bind
    // loop only reserves an id it has no instance for, and `bind` clears the
    // reserve before adding the instance, with no await between), so a torn-down
    // entity is never still pending. The load-bearing line for this direction is
    // instead the post-await guard in `bind`, which drops a load that finished
    // after the switch went off — without it the instance would land back in the
    // map while prims were selected.
    store.set(KEY, '0')
    await settle()
    expect(rig.replacedEntities.has(pawn), 'it must bind again after coming back on').toBe(true)
    expect(rig.avatarBones.has(pawn), 'the rebound avatar must republish its bone frames').toBe(true)
  })
})

/**
 * THE GUN ARMS, and which backend draws them.
 *
 * `replacedEntities` is absolute — an avatar owns the body, so no first-person
 * exception may bring a prim back — and that rule had a hole. `AvatarSync`
 * collapses the VRM's shoulders/arms/hands in first person while wielding (a
 * short VRM's paws sit in the lens), and the prim viewmodel arms were being
 * suppressed at the same moment. Neither backend drew a hand: a first-person
 * gun floating with nothing holding it.
 *
 * It was invisible for as long as the pawn shipped with no avatar, and became
 * the default the moment it got one. So the avatar now DECLARES the frames it
 * has vacated and the rig re-enables its viewmodel exceptions for exactly
 * those. This pins that handshake; the rig reads the set in its write-out.
 */
describe('the first-person gun arms', () => {
  const bind = async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const avatars = new AvatarSync(scene, views, rig, async () => makeFakeVrm())
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 20; t++) {
      world.step()
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0))
    world.step()
    rig.frame(world, 1, DT)
    avatars.frame(world, DT, null)
    return { world, rig, avatars, pawn }
  }

  it('are yielded to the prims only in first person WITH a weapon up', async () => {
    const { world, rig, avatars, pawn } = await bind()
    const ent = world.entities.get(pawn)! as { animFlags: number }
    const flags = ent.animFlags

    // Third person, no weapon: the avatar draws its own arms, so it must not
    // ask the prims to. A yield here would put prim boxes inside the VRM.
    ent.animFlags = flags & ~AnimFlags.WIELD
    avatars.frame(world, DT, null)
    expect(rig.avatarYieldedArms.has(pawn), 'third person must not yield').toBe(false)

    // First person, no weapon: still the avatar's. The collapse is a WIELD
    // behaviour — a free hand belongs to a body the camera stands inside.
    avatars.frame(world, DT, pawn)
    expect(rig.avatarYieldedArms.has(pawn), 'first person alone must not yield').toBe(false)

    // First person WITH the weapon up: the avatar has scaled those bones to 0,
    // so it must say so or the gun is held by nothing.
    ent.animFlags = flags | AnimFlags.WIELD
    avatars.frame(world, DT, pawn)
    expect(rig.avatarYieldedArms.has(pawn), 'a collapsed arm must be yielded').toBe(true)

    // …and taken back the moment the camera leaves the head, or the prims
    // would draw arms inside a VRM that is drawing its own again.
    avatars.frame(world, DT, null)
    expect(rig.avatarYieldedArms.has(pawn), 'leaving first person must reclaim').toBe(false)
  })

  it('is released when the avatar goes away', async () => {
    const { world, rig, avatars, pawn } = await bind()
    const ent = world.entities.get(pawn)! as { animFlags: number }
    ent.animFlags |= AnimFlags.WIELD
    avatars.frame(world, DT, pawn)
    expect(rig.avatarYieldedArms.has(pawn), 'set up the yield').toBe(true)

    // A stale yield outlives nothing gracefully: with no avatar the prims are
    // the only backend, and an entry left here would keep granting a
    // first-person exception against a body that no longer has an override.
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: () => '1', setItem: () => {} },
    })
    avatars.frame(world, DT, pawn)
    Reflect.deleteProperty(globalThis as object, 'localStorage')
    expect(rig.avatarYieldedArms.has(pawn), 'teardown must release the arms').toBe(false)
  })
})

/**
 * THE AVATAR'S DISTANCE LOD.
 *
 * The rig has had three distance bands since the horde work — every frame
 * under 25 m, every 2nd to 50, every 4th beyond — and `AvatarSync` had none,
 * so it undid them one layer up: a body at 60 m whose rig re-posed once in
 * four still paid a 23-bone retarget, a humanoid transfer and a spring solve
 * every frame. That is the layer that scales with horde size, so it is the
 * layer that had to stride.
 *
 * The band is READ from the rig rather than measured again — the rig has
 * already done the distance test to pick its own stride, and two measurements
 * of one distance is how they end up disagreeing.
 */
describe('the avatar distance LOD', () => {
  const run = async (pawnAt: [number, number, number], lodCenter: [number, number, number] | undefined, frames: number) => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm()
    const avatars = new AvatarSync(scene, views, rig, async () => fake)
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', pawnAt, qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 20; t++) {
      world.step()
      rig.frame(world, 1, DT, lodCenter)
      avatars.frame(world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0))
    const before = fake.updates
    for (let t = 0; t < frames; t++) {
      world.step()
      rig.frame(world, 1, DT, lodCenter)
      avatars.frame(world, DT, null)
    }
    return { updates: fake.updates - before, rig, pawn, avatars, world }
  }

  it('updates every frame up close and strides with distance', async () => {
    const F = 40
    const near = await run([0, 3, 0], [0, 3, 0], F)
    expect(near.rig.lodBandOf(near.pawn), 'a body at the camera is band 0').toBe(0)
    expect(near.updates, 'a near avatar must update every frame').toBe(F)

    // Band 1 — past 25 m, inside the keep radius. Every 2nd frame.
    //
    // Band TWO is deliberately not tested with an avatar, because it cannot
    // have one: the distance LOD drops skins at 50 m and band 2 begins at 50 m,
    // so the two boundaries coincide and `AVATAR_STRIDE_FAR` is reachable only
    // in the frame between crossing out and being torn down. The stride
    // constants and the drop radius are COUPLED — raise the drop radius and
    // the far stride starts carrying bodies again.
    const mid = await run([0, 3, 0], [35, 3, 0], F)
    expect(mid.rig.lodBandOf(mid.pawn), 'a body 35 m away is band 1').toBe(1)
    expect(mid.updates, `a mid avatar should update ~F/2, got ${mid.updates}`).toBeLessThanOrEqual(F / 2 + 1)
    expect(mid.updates, 'but it must still update').toBeGreaterThan(0)
  })

  it('banks the dt it skipped, so springs do not run slow', async () => {
    // Spring bones integrate time. Handing a strided avatar one frame of dt
    // for four frames of travel makes hair and coats swing at quarter speed
    // under a body moving at full speed — the same bug `RigInst.lodDt` exists
    // to avoid, one layer up. So the dt handed to a strided update must be
    // the WHOLE span it covers, not one frame of it.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const fake = makeFakeVrm()
    const seen: number[] = []
    const spy = { ...fake, update(dt: number) { seen.push(dt); fake.updates++ } } as unknown as VrmLike
    const avatars = new AvatarSync(scene, views, rig, async () => spy)
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    const far: [number, number, number] = [35, 3, 0]
    for (let t = 0; t < 20; t++) { world.step(); rig.frame(world, 1, DT, far); avatars.frame(world, DT, null) }
    await new Promise((r) => setTimeout(r, 0))
    seen.length = 0
    const F = 40
    for (let t = 0; t < F; t++) { world.step(); rig.frame(world, 1, DT, far); avatars.frame(world, DT, null) }

    expect(seen.length, 'should have strided').toBeLessThanOrEqual(F / 2 + 1)
    const total = seen.reduce((a, b) => a + b, 0)
    // Every frame's dt is accounted for: the sum of what the strided updates
    // were handed equals the real time that passed — minus whatever is still
    // IN the bank when the window closes, which is up to one full stride. That
    // residue is the mechanism working, not a leak: it is handed over on the
    // next update rather than dropped, which is the whole difference between
    // banking and skipping.
    expect(total, `banked dt must cover the elapsed span, got ${total.toFixed(4)} of ${(F * DT).toFixed(4)}`)
      .toBeGreaterThan(F * DT - DT * 2)
    for (const d of seen) expect(d, 'a banked dt should span its whole stride').toBeGreaterThan(DT)
  })
})

/**
 * THE AVATAR DISTANCE LOD — VRM near, the prim rig far.
 *
 * This is the lever that stops draw calls scaling with horde size. A skinned
 * mesh cannot be instanced: its pose lives in a bone palette, which is a bound
 * resource, so N characters in N poses need N draws. MEASURED at horde 800,
 * 870 draw calls with avatars against 57 without. The prim rig has no palette
 * at all — every bone is an instance of a box in one shared `InstancedMesh` —
 * so the far field costs no additional draws however many bodies are in it.
 *
 * The tests that matter here are the TRANSITION ones. Binding clones a scene
 * graph and rebuilds a spring-bone manager, so a body loitering on the
 * boundary must not do it twice.
 */
describe('the avatar distance LOD', () => {
  const build = async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    let binds = 0
    const avatars = new AvatarSync(scene, views, rig, async () => { binds++; return makeFakeVrm() })
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 3, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    const tick = async (center: [number, number, number], n = 3) => {
      for (let t = 0; t < n; t++) {
        world.step()
        rig.frame(world, 1, DT, center)
        avatars.frame(world, DT, null)
      }
      await new Promise((r) => setTimeout(r, 0))
      world.step()
      rig.frame(world, 1, DT, center)
      avatars.frame(world, DT, null)
    }
    return { rig, avatars, pawn, tick, world, binds: () => binds }
  }

  it('wears a skin up close and drops to prims far away', async () => {
    const a = await build()
    await a.tick([0, 3, 0], 20)
    expect(a.rig.replacedEntities.has(a.pawn), 'a body at the camera should wear its VRM').toBe(true)

    // Past the drop radius the skin goes and the prim rig — which has been
    // posed the whole time — is simply no longer suppressed.
    await a.tick([300, 3, 0])
    expect(a.rig.replacedEntities.has(a.pawn), 'a body 300 m out should be prims').toBe(false)
    expect(a.rig.avatarBones.has(a.pawn), 'and must not leave stale bone frames behind').toBe(false)
  })

  it('never binds a body that starts far away', async () => {
    // The horde case: at `?horde=800` most of the field is beyond the drop
    // radius from the moment it spawns. Binding them and tearing them down on
    // the next frame would pay the whole cost for nothing.
    const a = await build()
    await a.tick([300, 3, 0], 20)
    expect(a.binds(), 'a distant body must never load a VRM at all').toBe(0)
    expect(a.rig.replacedEntities.has(a.pawn)).toBe(false)
  })

  it('does not thrash on the boundary', async () => {
    // The reason for hysteresis. A body sitting between the keep radius (42 m)
    // and the drop radius (50 m) is in neither camp: already skinned, it keeps
    // its skin; unskinned, it does not take one. Without the gap, one body
    // walking that line clones a scene graph and rebuilds a spring manager
    // every frame.
    const a = await build()
    await a.tick([0, 3, 0], 20)
    expect(a.binds(), 'bound once up close').toBe(1)

    // 46 m — inside the gap. It keeps what it has.
    for (let i = 0; i < 10; i++) await a.tick([46, 3, 0], 1)
    expect(a.rig.replacedEntities.has(a.pawn), 'inside the gap it keeps its skin').toBe(true)
    expect(a.binds(), 'and does not re-bind').toBe(1)

    // Out past the drop, then back to the gap: it must NOT come back until it
    // is properly inside the keep radius, or the gap does nothing.
    await a.tick([300, 3, 0])
    expect(a.rig.replacedEntities.has(a.pawn)).toBe(false)
    for (let i = 0; i < 10; i++) await a.tick([46, 3, 0], 1)
    expect(a.rig.replacedEntities.has(a.pawn), 'the gap must hold on the way back in too').toBe(false)
    expect(a.binds(), 'no re-bind while in the gap').toBe(1)

    // Properly close again — now it may take a skin.
    await a.tick([0, 3, 0], 4)
    expect(a.rig.replacedEntities.has(a.pawn), 'inside the keep radius it re-binds').toBe(true)
    expect(a.binds()).toBe(2)
  })

  it('keeps every skin when there is no LOD center — the goldens path', async () => {
    // `lodDist2Of` reports 0 without a center, so every body reads as at the
    // camera and nothing is ever dropped. The golden suites never pass one, so
    // this whole feature is invisible to them by construction rather than by a
    // flag somebody has to remember to set.
    const a = await build()
    for (let t = 0; t < 24; t++) {
      a.world.step()
      a.rig.frame(a.world, 1, DT)
      a.avatars.frame(a.world, DT, null)
    }
    await new Promise((r) => setTimeout(r, 0))
    a.world.step()
    a.rig.frame(a.world, 1, DT)
    a.avatars.frame(a.world, DT, null)
    expect(a.rig.lodDist2Of(a.pawn), 'no center means no distance').toBe(0)
    expect(a.rig.replacedEntities.has(a.pawn), 'and so the skin is kept').toBe(true)
  })
})

/**
 * FRUSTUM CULLING — the sphere has to follow the body.
 *
 * Culling was disabled outright on every avatar object, and for a real reason:
 * three culls a skinned mesh from `object.boundingSphere` transformed by
 * `object.matrixWorld`, the mesh's bounds are its static BIND POSE, and this
 * renderer leaves the VRM's scene root at the world origin and drives the body
 * by posing bones. The sphere sat at the origin while the character walked away
 * from it, so the avatar vanished whenever the camera looked away from
 * world-origin. The old comment ends "it's one character, always worth
 * drawing" — true when the pawn was the only avatar, expired the moment the
 * horde got skins.
 *
 * So the assertion that matters is not "is culling on" but "does the volume
 * land where the body is, in WORLD space, after three applies matrixWorld".
 * Getting that wrong culls bodies that are on screen, which reads as zombies
 * blinking out — far worse than the wasted draw it replaces.
 */
describe('avatar frustum culling', () => {
  it('puts the cull sphere on the body, in world space, after matrixWorld', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const avatars = new AvatarSync(scene, views, rig, async () => makeFakeVrm())
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    // Deliberately NOT at the origin — the whole bug is that a sphere left at
    // the origin looks correct for a character standing on it.
    const pawn = seq.spawn('pawn', [37, 3, -21], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    for (let t = 0; t < 20; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }
    await new Promise((r) => setTimeout(r, 0))
    for (let t = 0; t < 30; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) }

    const vrm = avatars.debugVrm(pawn)!
    const skins: THREE.SkinnedMesh[] = []
    vrm.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) skins.push(o as THREE.SkinnedMesh) })
    expect(skins.length, 'the fake avatar should have a mesh to cull').toBeGreaterThan(0)

    const ent = world.entities.get(pawn)!
    const rec = world.bodies.get(ent.partIds.get('body')!)!
    const body = new THREE.Vector3(rec.currPos[0], rec.currPos[1], rec.currPos[2])

    vrm.scene.updateMatrixWorld(true)
    for (const m of skins) {
      expect(m.frustumCulled, 'culling must actually be on, or none of this matters').toBe(true)
      expect(m.boundingSphere, 'the mesh needs its own sphere for three to prefer').toBeTruthy()
      // Exactly what `Frustum.intersectsObject` does: the mesh's own sphere,
      // through its world matrix. This is the assertion, not the local values.
      const world_ = m.boundingSphere!.clone().applyMatrix4(m.matrixWorld)
      expect(world_.center.distanceTo(body), 'the cull sphere must sit on the body').toBeLessThan(0.5)
      // Generous on purpose: a ragdoll sprawls outside the standing silhouette
      // the bind pose measures, and a wrongly culled body vanishes.
      expect(world_.radius, 'and must comfortably contain it').toBeGreaterThan(1)
      expect(world_.radius, 'without being so large it culls nothing').toBeLessThan(12)
    }
  })

  it('keeps the sphere with the body when it moves far from the origin', async () => {
    // The regression the old code had: correct at spawn, wrong as soon as the
    // character walked. Sample twice and require the sphere to have travelled
    // with it.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const avatars = new AvatarSync(scene, views, rig, async () => makeFakeVrm())
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const pawn = seq.spawn('pawn', [0, 4, 0], qIdent(), 1)
    seq.submit({ t: 'possess', id: pawn, client: 1, seat: 'pilot' })
    world.step(seq.drain())
    const step = (n: number) => { for (let t = 0; t < n; t++) { world.step(); rig.frame(world, 1, DT); avatars.frame(world, DT, null) } }
    step(20); await new Promise((r) => setTimeout(r, 0)); step(10)

    const ent = world.entities.get(pawn)!
    const rec = world.bodies.get(ent.partIds.get('body')!)!
    const sphereOn = (): THREE.Vector3 => {
      const vrm = avatars.debugVrm(pawn)!
      vrm.scene.updateMatrixWorld(true)
      let out = new THREE.Vector3()
      vrm.scene.traverse((o) => {
        const m = o as THREE.SkinnedMesh
        if ((o as THREE.Mesh).isMesh && m.boundingSphere) {
          out = m.boundingSphere.clone().applyMatrix4(m.matrixWorld).center
        }
      })
      return out
    }
    const before = sphereOn().clone()

    // Teleport the body well away and let a frame land.
    rec.rb.setTranslation({ x: 64, y: 4, z: -48 }, true)
    step(2)
    const after = sphereOn()
    expect(after.distanceTo(before), 'the sphere must have followed the body').toBeGreaterThan(20)
    expect(
      after.distanceTo(new THREE.Vector3(rec.currPos[0], rec.currPos[1], rec.currPos[2])),
      'and landed on it, not somewhere between',
    ).toBeLessThan(1)
  })
})

describe('the avatar budget (nearest-K)', () => {
  /**
   * Distance alone does not bound the skinned count — measured live, 83
   * bodies stood inside the 50 m drop radius and every world pass traversed
   * their ~10k extra Object3Ds (render CPU 15.4 ms against 3.0 with prims).
   * The budget caps the skins at the nearest AVATAR_BUDGET.max, with rank
   * hysteresis so a body oscillating around the boundary does not bind and
   * tear down per crossing, and the first-person body exempt.
   */
  const build = async (xs: number[]) => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    // A FRESH fake per bind — instances must not share a scene subtree.
    const avatars = new AvatarSync(scene, views, rig, async () => makeFakeVrm())
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const ids = xs.map((x) => seq.spawn('pawn', [x, 1.2, 0], qIdent(), 0))
    world.step(seq.drain())
    const settle = async (frames: number) => {
      for (let t = 0; t < frames; t++) {
        world.step()
        rig.frame(world, 1, DT, [0, 1, 0])
        avatars.frame(world, DT, null)
        if (t % 2 === 0) await new Promise((r) => setTimeout(r, 0)) // let binds land
      }
    }
    return { world, rig, avatars, seq, ids, settle }
  }

  it('caps the skins at the budget, nearest first', async () => {
    // 34 bodies at 1 m spacing, all inside the keep radius: only the nearest
    // `max` may bind, however long the world runs.
    const xs = Array.from({ length: 34 }, (_, i) => 1 + i)
    const { rig, ids, settle } = await build(xs)
    await settle(80)
    expect(rig.replacedEntities.size, 'exactly the budget is skinned').toBe(AVATAR_BUDGET.max)
    for (let i = 0; i < AVATAR_BUDGET.max - 2; i++) {
      expect(rig.replacedEntities.has(ids[i]!), `rank ${i} is skinned`).toBe(true)
    }
    expect(rig.replacedEntities.has(ids[33]!), 'the far tail is not').toBe(false)
  })

  it('evicts by rank with hysteresis, not at the boundary', async () => {
    // Fill the budget from x=10, then spawn `hyst + 2` NEARER bodies: the old
    // tail is pushed past max+hyst and must hand its skins over; a body
    // sitting between max and max+hyst keeps its skin (no flapping).
    const xs = Array.from({ length: AVATAR_BUDGET.max }, (_, i) => 10 + i)
    const { world, rig, ids, seq, settle } = await build(xs)
    await settle(80)
    expect(rig.replacedEntities.size).toBe(AVATAR_BUDGET.max)

    const nearer = Array.from({ length: AVATAR_BUDGET.hyst + 2 }, (_, i) =>
      seq.spawn('pawn', [1 + i * 0.5, 1.2, 0], qIdent(), 0),
    )
    world.step(seq.drain())
    await settle(120)

    // Old ranks shifted by hyst+2: the last two of the original set now sit
    // past max+hyst and are evicted; the one at rank max+hyst−1 survives.
    const evicted = ids.slice(AVATAR_BUDGET.max - 2)
    for (const id of evicted) {
      expect(rig.replacedEntities.has(id), `pushed past max+hyst: ${id}`).toBe(false)
    }
    expect(
      rig.replacedEntities.has(ids[AVATAR_BUDGET.max - AVATAR_BUDGET.hyst]!),
      'inside the hysteresis band, keeps its skin',
    ).toBe(true)
    // …and the nearer arrivals took the freed slots.
    let nearerBound = 0
    for (const id of nearer) if (rig.replacedEntities.has(id)) nearerBound++
    expect(nearerBound, 'the arrivals got the slots').toBeGreaterThan(0)
    expect(rig.replacedEntities.size, 'still at the budget').toBeLessThanOrEqual(AVATAR_BUDGET.max)
  })

  it('never evicts the first-person body', async () => {
    // The camera's own avatar is exempt whatever its rank — it is the one the
    // player is inside, and its hands are the viewmodel.
    const xs = Array.from({ length: AVATAR_BUDGET.max + 4 }, (_, i) => 1 + i)
    const { world, rig, ids, avatars, settle } = await build(xs)
    await settle(80)
    const fp = ids[ids.length - 1]! // the FARTHEST body — rank max+3
    for (let t = 0; t < 120; t++) {
      world.step()
      rig.frame(world, 1, DT, [0, 1, 0])
      avatars.frame(world, DT, fp)
      if (t % 2 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    expect(rig.replacedEntities.has(fp), 'first person keeps its skin at any rank').toBe(true)
  })
})

describe('the avatar budget, aimed where the player looks', () => {
  it('on-screen bodies outrank nearer bodies behind the camera', async () => {
    // The budget's first live viewing: "some zombies stay as prims" in a big
    // horde — while skinned slots stood BEHIND the camera. A skin nobody can
    // see is a slot spent on nothing, so visibility outranks distance.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const avatars = new AvatarSync(scene, views, rig, async () => makeFakeVrm())
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 200)
    cam.position.set(0, 1.5, 0)
    cam.lookAt(30, 1.5, 0) // facing +x
    cam.updateMatrixWorld(true)

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    // Budget-many AHEAD at 20-25 m, budget-many BEHIND at a NEARER 10-15 m.
    // Pure distance would dress the ones behind; the frustum rank must not.
    const ahead: number[] = []
    const behind: number[] = []
    for (let i = 0; i < AVATAR_BUDGET.max; i++) {
      ahead.push(seq.spawn('pawn', [20 + (i % 8), 1.2, -6 + Math.floor(i / 8) * 4], qIdent(), 0))
      behind.push(seq.spawn('pawn', [-(10 + (i % 8)), 1.2, -6 + Math.floor(i / 8) * 4], qIdent(), 0))
    }
    world.step(seq.drain())
    for (let t = 0; t < 100; t++) {
      world.step()
      rig.frame(world, 1, DT, [0, 1.5, 0])
      avatars.frame(world, DT, null, cam)
      if (t % 2 === 0) await new Promise((r) => setTimeout(r, 0))
    }
    let aheadBound = 0
    let behindBound = 0
    for (const id of ahead) if (rig.replacedEntities.has(id)) aheadBound++
    for (const id of behind) if (rig.replacedEntities.has(id)) behindBound++
    expect(aheadBound, 'the visible crowd takes the budget').toBeGreaterThan(AVATAR_BUDGET.max * 0.8)
    expect(behindBound, 'the nearer-but-invisible crowd does not').toBeLessThan(4)
  })

  it('a camera flick does not tear skins down — the eviction grace', async () => {
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = { pawn: { ...pawnView(), avatar: { src: 'fake.vrm' } } }
    const rig = new RigRenderer(pools, views)
    const avatars = new AvatarSync(scene, views, rig, async () => makeFakeVrm())
    const cam = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 200)
    cam.position.set(0, 1.5, 0)
    cam.lookAt(30, 1.5, 0)
    cam.updateMatrixWorld(true)

    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const ahead: number[] = []
    for (let i = 0; i < AVATAR_BUDGET.max; i++) {
      ahead.push(seq.spawn('pawn', [15 + (i % 8) * 2, 1.2, -6 + Math.floor(i / 8) * 4], qIdent(), 0))
    }
    // …and a full second crowd behind, so the flick genuinely re-ranks.
    for (let i = 0; i < AVATAR_BUDGET.max; i++) {
      seq.spawn('pawn', [-(15 + (i % 8) * 2), 1.2, -6 + Math.floor(i / 8) * 4], qIdent(), 0)
    }
    world.step(seq.drain())
    const run = async (frames: number) => {
      for (let t = 0; t < frames; t++) {
        world.step()
        rig.frame(world, 1, DT, [0, 1.5, 0])
        avatars.frame(world, DT, null, cam)
        if (t % 2 === 0) await new Promise((r) => setTimeout(r, 0))
      }
    }
    await run(100)
    let boundBefore = 0
    for (const id of ahead) if (rig.replacedEntities.has(id)) boundBefore++
    expect(boundBefore).toBeGreaterThan(AVATAR_BUDGET.max * 0.8)

    // Flick 180° for HALF the grace, then back. Nothing may have been torn
    // down: the fight the player was looking at is still dressed.
    cam.lookAt(-30, 1.5, 0)
    cam.updateMatrixWorld(true)
    await run(20)
    cam.lookAt(30, 1.5, 0)
    cam.updateMatrixWorld(true)
    await run(5)
    let boundAfter = 0
    for (const id of ahead) if (rig.replacedEntities.has(id)) boundAfter++
    expect(boundAfter, 'the flick tore nothing down').toBe(boundBefore)
  })
})
