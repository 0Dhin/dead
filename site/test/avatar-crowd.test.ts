import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { AVATARS_SETTING_KEY, AvatarSync, PrimPools, RigRenderer, type VrmLike } from '@schizo/client'
import { AvatarCrowd } from '../../packages/client/src/render/avatar-crowd'
import { LocalSequencer, Registry, SimWorld, qIdent } from '@schizo/engine'
import { registerAll } from './fixtures'
import { pawnView } from '@schizo/body'

/**
 * THE CROWD TIER (ADR 0046), headless. What can be pinned without a GPU: the
 * membership (who gets dressed, who is excluded, who hands over), the palette
 * (a body's hips row holds its pelvis world position — the transform the
 * shader will actually skin with), and ROW STABILITY (a strided body must
 * keep its palette row when the membership churns, or it wears another
 * body's pose). The WGSL compile and the look are the live half.
 */

const FAKE_H = 1.6

/** A crowd-capable fake: normalized + raw bones, and a skinned mesh bound to
 *  the RAW skeleton — the crowd reads its palette from that, as it would a
 *  real VRM's. Kept local: the hero suite's fake carries retarget-test
 *  machinery this one does not need. */
const makeCrowdFake = (): VrmLike => {
  const root = new THREE.Group()
  const bones = new Map<string, THREE.Object3D>()
  const raw = new Map<string, THREE.Object3D>()
  const chain: Array<[string, string | null, [number, number, number]]> = [
    ['hips', null, [0, FAKE_H * 0.55, 0]],
    ['spine', 'hips', [0, 0.15, 0]],
    ['chest', 'spine', [0, 0.15, 0]],
    ['neck', 'chest', [0, 0.12, 0]],
    ['head', 'neck', [0, 0.08, 0]],
    ['leftUpperArm', 'chest', [0.18, 0.08, 0]],
    ['leftLowerArm', 'leftUpperArm', [0.25, 0, 0]],
    ['leftHand', 'leftLowerArm', [0.22, 0, 0]],
    ['rightUpperArm', 'chest', [-0.18, 0.08, 0]],
    ['rightLowerArm', 'rightUpperArm', [-0.25, 0, 0]],
    ['rightHand', 'rightLowerArm', [-0.22, 0, 0]],
    ['leftUpperLeg', 'hips', [0.09, -0.05, 0]],
    ['leftLowerLeg', 'leftUpperLeg', [0, -0.4, 0]],
    ['leftFoot', 'leftLowerLeg', [0, -0.38, 0]],
    ['rightUpperLeg', 'hips', [-0.09, -0.05, 0]],
    ['rightLowerLeg', 'rightUpperLeg', [0, -0.4, 0]],
    ['rightFoot', 'rightLowerLeg', [0, -0.38, 0]],
  ]
  for (const [name, parent, off] of chain) {
    const n = new THREE.Object3D()
    n.name = name
    n.position.fromArray(off)
    ;(parent ? bones.get(parent)! : root).add(n)
    bones.set(name, n)
    const r = new THREE.Bone()
    r.name = `raw_${name}`
    r.position.fromArray(off)
    ;(parent ? raw.get(parent)! : root).add(r)
    raw.set(name, r)
  }
  // A raw-ONLY joint — no normalized counterpart, nothing drives it. The K_j
  // program's unmapped follow path and the reference path must agree it rides
  // its parent at its rest offset; the rest ROTATION makes the follow math
  // load-bearing rather than an identity pass-through.
  {
    const tail = new THREE.Bone()
    tail.name = 'raw_tail'
    tail.position.set(0, 0.1, -0.06)
    tail.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4)
    raw.get('chest')!.add(tail)
    raw.set('tail', tail)
  }
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0]), 3))
  geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9).fill(0), 3))
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(12), 4))
  geom.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 4))
  const rawList = [...raw.values()] as THREE.Bone[]
  const mesh = new THREE.SkinnedMesh(geom, new THREE.MeshBasicMaterial())
  mesh.bind(new THREE.Skeleton(rawList, rawList.map(() => new THREE.Matrix4())), new THREE.Matrix4())
  root.add(mesh)
  const humanoidUpdate = (): void => {
    for (const [name, n] of bones) {
      const r = raw.get(name)
      if (!r) continue
      r.quaternion.copy(n.quaternion)
      r.position.copy(n.position)
    }
    root.updateMatrixWorld(true)
  }
  return {
    scene: root,
    humanoid: {
      getNormalizedBoneNode: (n: string) => bones.get(n) ?? null,
      getRawBoneNode: (n: string) => raw.get(n) ?? null,
      autoUpdateHumanBones: true,
      update: humanoidUpdate,
    },
    update: (_dt: number) => humanoidUpdate(),
  }
}

const DT = 1 / 60

/**
 * The views both harnesses hand the renderers. The `fade` driver is the point:
 * the crowd's exit is keyed on `rig.isFading`, because one instanced skin
 * cannot dissolve one of its instances. `solid` is the case that regressed —
 * a driver returning numbers that are all 1 (a corpse lying out its 45 s
 * linger, `content/creatures/corpse.ts`) must NOT read as fading, or a whole
 * pile is drawn as prim boxes.
 */
const makeViews = () => ({
  pawn: {
    ...pawnView(),
    avatar: { src: 'fake.vrm' },
    fade: (ent: unknown): number | null => {
      const st = (ent as { state?: { faded?: number; solid?: number } }).state
      if (st?.faded === 1) return 0.5
      return st?.solid === 1 ? 1 : null
    },
  },
})

const setup = async (xs: number[], cap?: number) => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
  const scene = new THREE.Scene()
  const pools = new PrimPools(scene)
  world.onBodyAdded = (rec) => pools.add(rec)
  world.onBodyRemoved = (rec) => pools.remove(rec)
  const views = makeViews()
  const rig = new RigRenderer(pools, views)
  const crowd = new AvatarCrowd(scene, views, rig, async () => makeCrowdFake(), cap)
  const seq = new LocalSequencer()
  seq.spawn('ground', [0, 0, 0], qIdent(), 0)
  const ids = xs.map((x) => seq.spawn('pawn', [x, 1.2, 0], qIdent(), 0))
  world.step(seq.drain())
  const run = async (frames: number, isHero: (id: number) => boolean = () => false) => {
    for (let t = 0; t < frames; t++) {
      world.step()
      rig.frame(world, 1, DT, [0, 1, 0])
      crowd.frame(world, isHero)
      if (t % 2 === 0) await new Promise((r) => setTimeout(r, 0)) // let the build land
    }
  }
  const crowdMesh = (): THREE.InstancedMesh => {
    let found: THREE.InstancedMesh | null = null
    scene.traverse((o) => {
      if ((o as THREE.InstancedMesh).isInstancedMesh && o !== null && (o as THREE.InstancedMesh).geometry.getAttribute('crowdRow')) {
        found = o as THREE.InstancedMesh
      }
    })
    expect(found, 'the crowd instanced mesh exists').not.toBeNull()
    return found!
  }
  return { world, scene, rig, crowd, seq, ids, run, crowdMesh }
}

describe('the crowd tier', () => {
  it('dresses every non-hero body in one instanced mesh, prims hidden', async () => {
    const { rig, crowd, ids, run, crowdMesh } = await setup([2, 4, 6, 8])
    await run(20)
    expect(crowd.dressed.size, 'all four dressed').toBe(4)
    const mesh = crowdMesh()
    expect(mesh.count, 'four instances drawn').toBe(4)
    for (const id of ids) expect(rig.replacedEntities.has(id), `prim hidden for ${id}`).toBe(true)
  })

  it("a body's palette row carries its pelvis world position", async () => {
    // The transform the shader will skin with: the hips bone (skeleton row 0)
    // must land at the PRIM pelvis — the same world position the hero tier
    // drives its hips node to. This is the parity gate's headless half.
    const { world, crowd, ids, run, crowdMesh } = await setup([3, 7])
    await run(24)
    const mesh = crowdMesh()
    const rows = mesh.geometry.getAttribute('crowdRow') as THREE.InstancedBufferAttribute
    // Find the texture through the material's own reference chain.
    const group = (crowd as unknown as { groups: Map<string, { palette: Float32Array; bones: unknown[]; rowOf: Map<number, number> }> })
      .groups.values().next().value!
    for (const id of ids) {
      const row = group.rowOf.get(id)!
      const base = row * group.bones.length * 16
      const hx = group.palette[base + 12]!
      const hy = group.palette[base + 13]!
      const hz = group.palette[base + 14]!
      const ent = world.entities.get(id)!
      const rec = world.bodies.get(ent.partIds.get('body')!)!
      // invBind is identity here, so the palette's hips column IS the world
      // transform. The pelvis rides ~0.2 m above the body centre.
      expect(Math.hypot(hx - rec.currPos[0], hz - rec.currPos[2]), `row of ${id} at its body (xz)`).toBeLessThan(0.35)
      expect(Math.abs(hy - rec.currPos[1]), `row of ${id} near its body (y)`).toBeLessThan(0.8)
      expect(rows.array[0] !== undefined).toBe(true)
    }
  })

  it('keeps a row for a body when the membership churns', async () => {
    const { world, crowd, ids, run, seq } = await setup([2, 4, 6])
    await run(20)
    const group = (crowd as unknown as { groups: Map<string, { rowOf: Map<number, number> }> })
      .groups.values().next().value!
    const keeper = ids[1]!
    const rowBefore = group.rowOf.get(keeper)
    expect(rowBefore).not.toBeUndefined()
    seq.submit({ t: 'despawn', id: ids[0]! })
    world.step(seq.drain())
    await run(10)
    expect(group.rowOf.get(keeper), 'the survivor keeps its palette row').toBe(rowBefore)
    expect(crowd.dressed.size).toBe(2)
  })

  it('excludes hero bodies, and takes them the frame the hero lets go', async () => {
    const { rig, crowd, ids, run } = await setup([2, 4])
    const hero = ids[0]!
    await run(20, (id) => id === hero)
    expect(crowd.dressed.has(hero), 'the hero body is not crowd-dressed').toBe(false)
    expect(crowd.dressed.has(ids[1]!)).toBe(true)
    await run(2) // the "eviction": isHero now false
    expect(crowd.dressed.has(hero), 'handed over to the crowd').toBe(true)
    expect(rig.replacedEntities.has(hero), 'no prim flash across the handoff').toBe(true)
  })

  it('NOBODY-DRAWS-IT can never happen across the hero bind — the reported flash', async () => {
    // The bug as reported: approach a crowd-dressed zombie, and at the hero
    // radius it blinks out for the frames the async bind takes, then returns.
    // The mechanism: the crowd excluded PENDING hero ids, while the un-dress
    // sweep kept their prims hidden because "the hero has it" — so nobody
    // drew the body. The invariant pinned here: on EVERY frame, an id whose
    // prims are hidden is either crowd-dressed or hero-BOUND. The hero's fake
    // loader is deliberately slowed so the pending window spans real frames.
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 3, localClient: 1 })
    const scene = new THREE.Scene()
    const pools = new PrimPools(scene)
    world.onBodyAdded = (rec) => pools.add(rec)
    world.onBodyRemoved = (rec) => pools.remove(rec)
    const views = makeViews()
    const rig = new RigRenderer(pools, views)
    const heroFake = makeCrowdFake()
    const avatars = new AvatarSync(scene, views, rig, async () => {
      // A slow bind, and deliberately SLOWER than a few loop frames: under a
      // loaded machine one loop iteration can exceed the timer, and a 4 ms
      // bind then completed before the crowd's (instant) build got its first
      // dress pass — the `sawCrowdOnly` precondition flaked while the
      // uncovered-frames invariant held. 25 ms guarantees the crowd is
      // carrying the body when the hero arrives, which is the scenario this
      // test exists to walk through.
      await new Promise((r) => setTimeout(r, 25))
      return heroFake
    })
    const crowd = new AvatarCrowd(scene, views, rig, async () => makeCrowdFake())
    const seq = new LocalSequencer()
    seq.spawn('ground', [0, 0, 0], qIdent(), 0)
    const z = seq.spawn('pawn', [5, 1.2, 0], qIdent(), 0)
    world.step(seq.drain())

    let uncovered = 0
    let sawHeroBound = false
    let sawCrowdOnly = false
    for (let t = 0; t < 120; t++) {
      world.step()
      rig.frame(world, 1, DT, [0, 1, 0])
      avatars.frame(world, DT, null)
      crowd.frame(world, (id) => avatars.isBound(id))
      const hero = avatars.isBound(z)
      const dressed = crowd.dressed.has(z)
      if (hero) sawHeroBound = true
      if (dressed && !hero) sawCrowdOnly = true
      if (rig.replacedEntities.has(z) && !hero && !dressed) uncovered++
      await new Promise((r) => setTimeout(r, 1))
    }
    expect(sawCrowdOnly, 'the crowd carried it before the hero bound').toBe(true)
    expect(sawHeroBound, 'the hero eventually bound it').toBe(true)
    expect(uncovered, 'frames where hidden prims had no skin').toBe(0)
  })

  it('a DISSOLVING body falls back to the prims, which dissolve', async () => {
    const { world, rig, crowd, ids, run } = await setup([2, 4])
    await run(20)
    expect(crowd.dressed.has(ids[0]!)).toBe(true)
    ;(world.entities.get(ids[0]!)!.state as { faded?: number }).faded = 1
    await run(2)
    expect(crowd.dressed.has(ids[0]!), 'fading leaves the crowd').toBe(false)
    expect(rig.replacedEntities.has(ids[0]!), 'and the prim comes back to fade').toBe(false)
  })

  it('a corpse that is merely LYING there keeps its skin', async () => {
    // The regression this gate was rewritten for. The test used to be
    // `gone > 0`, which goes true the tick a body LANDS — harmless while a
    // corpse lasted 1.5 s, and a field of prim boxes now that
    // `content/creatures/corpse.ts` holds one for 45 s. A driver returning
    // solid numbers is not a driver that is fading.
    const { world, rig, crowd, ids, run } = await setup([2, 4])
    await run(20)
    ;(world.entities.get(ids[0]!)!.state as { solid?: number }).solid = 1
    await run(4)
    expect(crowd.dressed.has(ids[0]!), 'a lying corpse was thrown out of the crowd').toBe(true)
    expect(rig.replacedEntities.has(ids[0]!), 'and its prims stay hidden').toBe(true)
  })

  it('an exit OVERLAPS: the departing frame draws the skin while the prims return', async () => {
    // The second reported blink. `rig.frame` runs before the crowd pass, so a
    // same-frame `replacedEntities.delete` only shows prims NEXT frame — a
    // body dropped from the draw list immediately would be drawn by nobody
    // for one frame. The departing body must draw one last crowd frame.
    const { world, rig, crowd, ids, run } = await setup([2, 4])
    await run(20)
    const leaver = ids[0]!
    ;(world.entities.get(leaver)!.state as { faded?: number }).faded = 1
    // ONE frame exactly: the departure frame.
    await run(1)
    expect(rig.replacedEntities.has(leaver), 'prims already on their way back').toBe(false)
    expect(crowd.dressed.has(leaver), 'but the skin still drew this frame — overlap, not gap').toBe(true)
    await run(1)
    expect(crowd.dressed.has(leaver), 'gone next frame, prims visible by now').toBe(false)
  })

  it('K_j parity: the pure-math palette matches the reference clone (ADR 0046 gate)', async () => {
    // The headless half of the parity gate: every dressed body, posed through
    // the shipping K_j program AND the reference clone, must produce the same
    // palette row to float noise. A null probe would mean the program never
    // built — assert the number, not just the bound.
    const { world, crowd, ids, run } = await setup([2, 5, 9])
    await run(24)
    for (const id of ids) {
      const worst = crowd.parityProbe(world, id)
      expect(worst, `probe ran for ${id} (program built, body dressed)`).not.toBeNull()
      expect(worst!, `palette Δ for ${id}`).toBeLessThan(1e-5)
    }
    // Poses change as the sim settles — parity must hold across frames, not
    // at one lucky sample.
    await run(17)
    for (const id of ids) expect(crowd.parityProbe(world, id)!, `palette Δ for ${id}, later pose`).toBeLessThan(1e-5)
  })

  it('K_j carries an unmapped raw joint along with its posed parent', async () => {
    // The fake's raw-only tail bone: nothing drives it, so it must ride the
    // chest at its rest offset — through the pure-math path, not just the
    // scene graph. If both paths agreed on a WRONG answer (say, stuck at its
    // rest world), parity alone would not catch it; this pins the position.
    const { crowd, ids, run } = await setup([3])
    await run(24)
    const group = (crowd as unknown as { groups: Map<string, { palette: Float32Array; bones: { name: string }[]; rowOf: Map<number, number> }> })
      .groups.values().next().value!
    const tailIx = group.bones.findIndex((b) => b.name === 'raw_tail')
    expect(tailIx, 'the raw-only tail is in the palette').toBeGreaterThanOrEqual(0)
    const chestIx = group.bones.findIndex((b) => b.name === 'raw_chest')
    const rowBase = group.rowOf.get(ids[0]!)! * group.bones.length * 16
    // invBind is identity here, so a palette column IS a world matrix. The
    // exact pin: the undriven tail's world POSITION is its posed parent's
    // matrix applied to its rest offset — it rode the chest, wherever the
    // pose put the chest.
    const chestM = new THREE.Matrix4().fromArray(group.palette, rowBase + chestIx * 16)
    const want = new THREE.Vector3(0, 0.1, -0.06).applyMatrix4(chestM)
    const got = new THREE.Vector3(
      group.palette[rowBase + tailIx * 16 + 12]!,
      group.palette[rowBase + tailIx * 16 + 13]!,
      group.palette[rowBase + tailIx * 16 + 14]!,
    )
    expect(got.distanceTo(want), 'tail = chest ∘ rest offset').toBeLessThan(1e-5)
    // …and the chest itself is genuinely posed (not at the world origin).
    expect(want.length()).toBeGreaterThan(0.5)
  })

  it("the gfx.avatars 'Prims' setting un-dresses the crowd, with the exit overlap", async () => {
    // The crowd is default-ON now (ADR 0046), so it must honour the same
    // per-frame settings poll the hero tier does — 'Prims' means PRIMS, not
    // "prims except the crowd". The teardown is the ordinary departure path:
    // one overlap frame (skin still drawn, prims already returning), never a
    // gap. Same localStorage stub as avatar.test.ts's bodies-switch suite.
    const store = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    })
    try {
      const { rig, crowd, ids, run } = await setup([2, 4])
      await run(20)
      expect(crowd.dressed.size, 'dressed while the setting is absent').toBe(2)
      store.set(`schizo.setting.${AVATARS_SETTING_KEY}`, '1')
      await run(1) // the departure frame: overlap, not gap
      expect(crowd.dressed.size, 'the skins draw one last frame').toBe(2)
      expect(rig.replacedEntities.has(ids[0]!), 'prims already on their way back').toBe(false)
      await run(1)
      expect(crowd.dressed.size, 'fully handed back to prims').toBe(0)
      store.set(`schizo.setting.${AVATARS_SETTING_KEY}`, '0')
      await run(4)
      expect(crowd.dressed.size, 'and re-dresses when avatars come back').toBe(2)
    } finally {
      Reflect.deleteProperty(globalThis as object, 'localStorage')
    }
  })

  it('over the cap, the NEAREST bodies keep the skins', async () => {
    // Selection by entity-map order churned membership as ids crossed the
    // ring, scattering one-frame exits everywhere. Distance order is stable
    // and puts the prims where they are least visible — the far edge.
    const { rig, crowd, ids, run } = await setup([3, 6, 20], 2)
    await run(20)
    expect(crowd.dressed.has(ids[0]!), 'nearest dressed').toBe(true)
    expect(crowd.dressed.has(ids[1]!), 'second dressed').toBe(true)
    expect(crowd.dressed.has(ids[2]!), 'farthest over the cap keeps prims').toBe(false)
    expect(rig.replacedEntities.has(ids[2]!)).toBe(false)
  })
})

describe('the crowd glides (ADR 0088)', () => {
  it('a row the stride skipped carries the body by its glide; a folded row resets to identity', async () => {
    // 35 m: the rig's band 1, so the crowd folds this row every other frame.
    const { world, rig, crowd, ids, run } = await setup([35])
    await run(24)
    const id = ids[0]!
    const group = (crowd as unknown as { groups: Map<string, { delta: Float32Array; rowOf: Map<number, number> }> })
      .groups.values().next().value!
    const row = group.rowOf.get(id)!
    const rec = world.bodies.get(world.entities.get(id)!.partIds.get('body')!)!
    let identity = 0
    let carried = 0
    for (let t = 0; t < 8; t++) {
      // Walk it 2 cm a tick along +x by placement.
      const c = rec.rb.translation()
      rec.rb.setTranslation({ x: c.x + 0.02, y: c.y, z: c.z }, true)
      world.step()
      rig.frame(world, 1, DT, [0, 1, 0])
      crowd.frame(world, () => false)
      const tx = group.delta[row * 16 + 12]!
      if (tx === 0) identity++
      else {
        carried++
        // Exactly one skipped frame between folds at stride 2: one step's carry.
        expect(tx, `frame ${t}`).toBeGreaterThan(0.01)
        expect(tx, `frame ${t}`).toBeLessThan(0.03)
      }
    }
    expect(identity, 'folded frames').toBe(4)
    expect(carried, 'glided frames').toBe(4)
  })
})
