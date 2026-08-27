import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { DT, LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { AvatarSync, GRIP_TRIM, PrimPools, RigRenderer, type VrmLike } from '@schizo/client'
import { pawnView } from '@schizo/body'
import { STOCK_MOVES } from '../../packages/client/src/render/rig/stock-moves'
import { registerAll } from './fixtures'

/**
 * A HANGING AVATAR HOLDS THE LEDGE (ADR 0065).
 *
 * The retarget copies bone ANGLES, never hand positions. So the prim's arm IK
 * puts its hand exactly on the lip, the VRM copies the angles, and a VRM whose
 * arms are shorter than the prim's reaches less far with those same angles —
 * its hands stop short and the whole body reads as hanging below the ledge
 * rather than off it. Measured on the shipped `body.vrm`: it reaches 0.883 m
 * above its hips where the prim reaches 1.112, against a lip that sits 0.970 up.
 * It cannot touch the ledge with its arms straight.
 *
 * `hipOffsetY` is the same problem at the other end and was already solved —
 * it drops the hips so a short-legged avatar's FEET meet the floor. Its own
 * docblock states the rule these tests extend: the correction assumes the
 * pelvis is a leg's length above the floor, so wherever the pelvis is placed by
 * something OTHER than legs it must sit out. Seated and ragdoll were carved
 * out. Hanging — placed by the ARMS — was not.
 */

const FAKE_H = 1.6

/**
 * Deliberately SHORT-ARMED: 0.16 + 0.16 = 0.32 m from shoulder to wrist where
 * the prim runs 0.585. That is a more extreme version of every shipped VRM (all
 * six measure short) and it is the case with an unmistakable signature — a
 * fixture proportioned like the prim would pass these assertions with the
 * correction deleted.
 */
const ARM = 0.16
const FAKE_OFFSETS: Record<string, [number, number, number]> = {
  hips: [0, 0.6, 0],
  spine: [0, 0.085, 0], chest: [0, 0.101, 0], neck: [0, 0.243, 0], head: [0, 0.097, 0],
  leftShoulder: [-0.05, 0.199, 0.015], leftUpperArm: [-0.125, 0, 0],
  leftLowerArm: [-ARM, 0, 0], leftHand: [-ARM, 0, 0],
  rightShoulder: [0.05, 0.199, 0.015], rightUpperArm: [0.125, 0, 0],
  rightLowerArm: [ARM, 0, 0], rightHand: [ARM, 0, 0],
  leftUpperLeg: [-0.09, -0.06, 0], leftLowerLeg: [0, -0.39, 0], leftFoot: [0, -0.39, 0.02],
  rightUpperLeg: [0.09, -0.06, 0], rightLowerLeg: [0, -0.39, 0], rightFoot: [0, -0.39, 0.02],
}

const makeFakeVrm = (): VrmLike => {
  const root = new THREE.Group()
  const skin = new THREE.Mesh(new THREE.BoxGeometry(0.4, FAKE_H, 0.25))
  skin.position.y = FAKE_H / 2
  root.add(skin) // geometry, or the fit measures an empty box and no-ops
  const bones = new Map<string, THREE.Object3D>()
  const chain: Array<[string, string | null]> = [
    ['hips', null], ['spine', 'hips'], ['chest', 'spine'], ['neck', 'chest'], ['head', 'neck'],
    ['leftShoulder', 'chest'], ['leftUpperArm', 'leftShoulder'], ['leftLowerArm', 'leftUpperArm'], ['leftHand', 'leftLowerArm'],
    ['rightShoulder', 'chest'], ['rightUpperArm', 'rightShoulder'], ['rightLowerArm', 'rightUpperArm'], ['rightHand', 'rightLowerArm'],
    ['leftUpperLeg', 'hips'], ['leftLowerLeg', 'leftUpperLeg'], ['leftFoot', 'leftLowerLeg'],
    ['rightUpperLeg', 'hips'], ['rightLowerLeg', 'rightUpperLeg'], ['rightFoot', 'rightLowerLeg'],
  ]
  for (const [name, parent] of chain) {
    const node = new THREE.Object3D()
    node.name = name
    node.position.fromArray(FAKE_OFFSETS[name] ?? [0, 0, 0])
    ;(parent ? bones.get(parent)! : root).add(node)
    bones.set(name, node)
  }
  return {
    scene: root,
    humanoid: {
      getNormalizedBoneNode: (n: string) => bones.get(n) ?? null,
      getRawBoneNode: (n: string) => bones.get(n) ?? null,
    },
    update: () => {},
  } as unknown as VrmLike
}

/** A world with one possessed pawn wearing the short-armed fake. */
const stage = async () => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const scene = new THREE.Scene()
  const pools = new PrimPools(scene)
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  // `pawnView()` ships NO moves — traversal is content's line to declare
  // (ADR 0005) — and without them nothing ever owns the body, so `climbBlend`
  // stays 0 and the gate under test never opens.
  const base = pawnView()
  const views = { pawn: { ...base, rig: { ...base.rig!, moves: STOCK_MOVES }, avatar: { src: 'fake.vrm' } } }
  const rig = new RigRenderer(pools, views)
  const fake = makeFakeVrm()
  const avatars = new AvatarSync(scene, views, rig, async () => fake)

  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const pawn = seq.spawn('pawn', [0, 1, 0], qIdent(), 1)
  seq.submit({ t: 'possess', id: pawn, client: 1, seat: '' } as never)
  world.step(seq.drain() as never)

  const step = (n: number): void => {
    for (let i = 0; i < n; i++) {
      world.step()
      rig.frame(world, 1, DT)
      avatars.frame(world, DT, null)
    }
  }
  step(30)
  await new Promise((r) => setTimeout(r, 0)) // let the fake "load" resolve
  step(2)
  return { world, rig, avatars, fake, pawn, step }
}

/** Both skeletons' world position for the same named hand bone. */
const handAt = (rig: RigRenderer, fake: VrmLike, pawn: number, side: 'L' | 'R') => {
  const m = rig.boneWorldOf(pawn)!.get(`hand${side}`)!
  const node = fake.humanoid.getNormalizedBoneNode(side === 'L' ? 'leftHand' : 'rightHand')!
  node.updateWorldMatrix(true, false)
  const prim = new THREE.Vector3().setFromMatrixPosition(m)
  const avatar = node.getWorldPosition(new THREE.Vector3())
  return {
    prim, avatar,
    gap: prim.distanceTo(avatar),
    dropY: prim.y - avatar.y,
    gapZ: prim.z - avatar.z,
    spreadX: prim.x - avatar.x,
    // What a hip offset CAN fix: the two axes both hands share. The third is
    // along the ledge, where the hands' errors are equal and opposite (a
    // short-armed body's hands sit closer together), so they cancel in the mean
    // and no rigid offset can close them — see the spread test below.
    //
    // The target is the prim's grip PLUS the palm trim, not the prim's grip:
    // aligning wrists still buried the knuckles, so the loop converges on
    // `primHand + trim` (ADR 0065). The pawn hangs facing +z here, so the trim
    // is +up and +z (into the wall).
    onLip: Math.hypot(prim.y + GRIP_TRIM.up - avatar.y, prim.z + GRIP_TRIM.in - avatar.z),
  }
}

/** Put the pawn on a ledge the way `driveLedgeCatch` does. */
const hangOn = (world: SimWorld, pawn: number, lipY: number): void => {
  const st = world.entities.get(pawn)!.state as { hang: unknown; hangHold: number }
  st.hang = { point: [0, lipY, 0.5], normal: [0, 0, -1] }
  st.hangHold = 30
}

describe('a hanging avatar holds the ledge', () => {
  it('lands the short-armed avatar\'s hands on the prim\'s, not below them', async () => {
    const { world, rig, fake, pawn, step } = await stage()
    hangOn(world, pawn, 3)
    step(1)
    // The FIRST hanging frame still carries the standing law: the correction is
    // measured from the pose drawn, so there is one frame of shortfall to read.
    // That is the bug's own magnitude, and it is what the rest of this closes.
    const first = handAt(rig, fake, pawn, 'L')
    expect(first.gap, 'the fixture must actually reproduce the bug').toBeGreaterThan(0.1)

    step(30) // hold the ledge
    for (const side of ['L', 'R'] as const) {
      const h = handAt(rig, fake, pawn, side)
      expect(h.onLip, `hand${side} must sit on the prim's grip`).toBeLessThan(0.005)
    }
  })

  it('nudges the palm ONTO the hold — toward the wall and up, never away', async () => {
    const { world, rig, fake, pawn, step } = await stage()
    hangOn(world, pawn, 3)
    step(40)
    // The knuckle trim, and its SIGN. Wrists aligned exactly still drew the
    // bent part of the hand inside the face, so the loop aims a knuckle past
    // the prim's wrist — into the wall the body faces, and up off the edge it
    // rests on. A distance check cannot see this: put either sign backwards and
    // the hand is the same 23 mm out, on the wrong side of the ledge.
    for (const side of ['L', 'R'] as const) {
      const h = handAt(rig, fake, pawn, side)
      // Facing +z, so "toward the wall" is +z and the avatar hand leads the prim's.
      expect(h.avatar.z - h.prim.z, `hand${side} toward the wall`).toBeGreaterThan(0.01)
      expect(h.avatar.y - h.prim.y, `hand${side} up off the lip`).toBeGreaterThan(0.005)
      expect(h.avatar.z - h.prim.z).toBeCloseTo(GRIP_TRIM.in, 2)
      expect(h.avatar.y - h.prim.y).toBeCloseTo(GRIP_TRIM.up, 2)
    }
  })

  it('does NOT chase the along-ledge spread, which no hip offset can close', async () => {
    const { world, rig, fake, pawn, step } = await stage()
    hangOn(world, pawn, 3)
    step(40)
    const l = handAt(rig, fake, pawn, 'L')
    const r = handAt(rig, fake, pawn, 'R')
    // Equal and opposite: a short-armed body's hands land closer together than
    // the prim's. That is a SPREAD, not a translation — the mean of the two is
    // zero, so the shared hip offset neither can nor should move it, and both
    // hands are still on the lip because a lip is an edge, not a point.
    expect(Math.sign(l.spreadX)).toBe(-Math.sign(r.spreadX))
    expect(Math.abs(Math.abs(l.spreadX) - Math.abs(r.spreadX)),
      'the two sides must be symmetric, or the offset is absorbing a bias').toBeLessThan(0.005)
  })

  it('closes the HORIZONTAL half too — fingertips on the wall was the other axis', async () => {
    const { world, rig, fake, pawn, step } = await stage()
    hangOn(world, pawn, 3)
    step(1)
    const before = handAt(rig, fake, pawn, 'L')
    // An arm at the grip points 0.62 out and 0.78 up, so the shortfall lands in
    // BOTH. A vertical-only correction leaves the horizontal part standing, and
    // that residual is the report: right height, a hand's length off the wall.
    expect(Math.abs(before.gapZ), 'the shortfall must have a horizontal part').toBeGreaterThan(0.02)

    step(30)
    const after = handAt(rig, fake, pawn, 'L')
    expect(Math.abs(after.dropY + GRIP_TRIM.up), 'vertical closed').toBeLessThan(0.005)
    expect(Math.abs(after.gapZ + GRIP_TRIM.in), 'horizontal closed').toBeLessThan(0.005)
    expect(Math.abs(after.gapZ)).toBeLessThan(Math.abs(before.gapZ))
  })

  it('leaves the standing body alone — the feet law still owns a body on its legs', async () => {
    const { fake, step } = await stage()
    step(30)
    // Not hanging: the hands are wherever the arms put them and the FEET are
    // what must land. A grip correction leaking into a standing body would show
    // up here as the soles leaving the floor.
    const soleBefore = fake.humanoid.getNormalizedBoneNode('leftFoot')!.getWorldPosition(new THREE.Vector3()).y
    step(30)
    const soleAfter = fake.humanoid.getNormalizedBoneNode('leftFoot')!.getWorldPosition(new THREE.Vector3()).y
    expect(Math.abs(soleAfter - soleBefore), 'a standing avatar must not drift').toBeLessThan(0.01)
  })

  it('releases the lift when the hang ends, and does not strand the body', async () => {
    const { world, rig, fake, pawn, step } = await stage()
    const restingSole = () => fake.humanoid.getNormalizedBoneNode('leftFoot')!.getWorldPosition(new THREE.Vector3()).y
    step(20)
    const before = restingSole()

    hangOn(world, pawn, 3)
    step(40)
    expect(handAt(rig, fake, pawn, 'L').onLip).toBeLessThan(0.005)

    // Let go: the lift has to fade with the same eased weight the arms ride, or
    // the avatar walks around permanently hoisted out of its own feet.
    const st = world.entities.get(pawn)!.state as { hang: unknown }
    st.hang = null
    step(90)
    expect(Math.abs(restingSole() - before), 'the body returns to standing height').toBeLessThan(0.02)
  })

  it('is a lift, not a teleport — it converges and then holds still', async () => {
    const { world, rig, fake, pawn, step } = await stage()
    hangOn(world, pawn, 3)
    step(40)
    const a = handAt(rig, fake, pawn, 'L')
    step(1)
    const b = handAt(rig, fake, pawn, 'L')
    step(1)
    const c = handAt(rig, fake, pawn, 'L')
    // A correction with the wrong gain oscillates: the residual would flip sign
    // and grow. Settled, consecutive frames agree to well under a millimetre.
    expect(b.avatar.distanceTo(a.avatar)).toBeLessThan(0.001)
    expect(c.avatar.distanceTo(b.avatar)).toBeLessThan(0.001)
  })
})
