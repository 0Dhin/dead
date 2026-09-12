import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { pass, uniform } from 'three/tsl'
import type { Node } from 'three/webgpu'
import { LocalSequencer, Registry, SimWorld, bodyIdOf, qIdent, type SimWorld as Sim, type SpawnParams } from '@schizo/engine'
import type { View } from '@schizo/client'
import { makeSkyUniforms, resolveSky } from '../../packages/client/src/render/sky'
import { TERRAIN } from '../../content/world/terrain'
import { poolBound, poolsOf, waterLevelAt } from '../../content/terrain/kit'
import { makeTerrainView } from '../../content/world/terrain.view'
import { makePressField } from '../../content/world/press.view'
import { makeRippleField } from '../../content/world/ripple.view'
import { makeWater } from '../../content/world/water.view'
import { QUALITY } from '../../content/world/quality.view'
import { defs } from '../manifest.sim'

/**
 * WHAT A TIER BUYS THE WATER, pinned headlessly (the plan's WP3).
 *
 * Three invariants that a screenshot cannot check and a regression would hide:
 *
 *  1. There are THREE fragment graphs, built once, and the tier picks one. The
 *     cheap one must contain NO viewport-texture node — a node that is built
 *     copies the whole drawing buffer every frame a sheet is on screen whether
 *     or not anything samples it, so "the tier multiplies it by zero" was never
 *     a saving. The full one must still contain it: that is the refraction.
 *     Only the planar one may contain a reflector — a reflector that is built
 *     renders the scene again every frame, for the same reason.
 *  2. A pool is DRAWN at every tier, OFF included, and every sheet depth-writes.
 *     Water a player cannot see is water they walk into.
 *  3. The wave field steps on a fixed 1/60 clock, at most twice a frame, and
 *     carries its remainder — so a 30 fps phone and a 144 Hz desktop run the
 *     same waves — and it sleeps when nothing has stamped it.
 *
 * And one CPU invariant: the per-body `wet` memory is pruned rather than grown
 * for the length of the session.
 *
 * What this cannot cover: whether the cheap surface READS as water. That is a
 * real-screen question (RULES C2/C3).
 */

const pools = poolsOf(TERRAIN)

interface Stub {
  view: View
  computes: () => number
}

const stubView = (): Stub => {
  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(75, 16 / 9, 0.05, 2000)
  let computes = 0
  const view = {
    scene,
    camera,
    scenePass: pass(scene, camera),
    post: { outputColorTransform: true, outputNode: null, needsUpdate: false },
    renderer: {
      getDrawingBufferSize: (t: THREE.Vector2) => t.set(1920, 1080),
      compute: () => {
        computes++
      },
    },
    render: () => {},
  } as unknown as View
  return { view, computes: () => computes }
}

/**
 * The whole rig, ONCE for the file: a real world with the ground in it (the
 * terrain view binds its recipe off a spawned heightfield body, and the sheets
 * come from that), the two fields, and the water over them.
 *
 * Once, and not only for the second and a half it costs — a second
 * `makeTerrainView` in the same module builds its `If` blocks against a spent
 * TSL stack and throws.
 */
const buildRig = async () => {
  const { view } = stubView()
  const registry = new Registry()
  for (const [name, def] of Object.entries(defs)) registry.register(name, def)
  const world = await SimWorld.create({ registry, seed: 7, localClient: 1 })
  const seq = new LocalSequencer()
  seq.spawn('terrain', [0, 0, 0], qIdent(), 0, TERRAIN as unknown as SpawnParams)
  world.step(seq.drain())
  const terrain = makeTerrainView(view)
  terrain.update(world)
  const press = makePressField(view)
  const ripple = makeRippleField(view)
  const water = makeWater(view, terrain, press, ripple, makeSkyUniforms(resolveSky()), uniform(new THREE.Color(0x203040)))
  water.update(view, world, 1 / 60)
  return { view, world, water }
}
let rig: ReturnType<typeof buildRig> | null = null
const theRig = () => (rig ??= buildRig())

/** A world of nothing but root bodies at chosen places and speeds — all the
 *  three world fields ever read of one. */
const fakeWorld = (bodies: Array<{ id: number; pos: [number, number, number]; speed?: number }>): Sim => {
  const entities = new Map<number, { id: number }>()
  const recs = new Map<number, unknown>()
  for (const b of bodies) {
    entities.set(b.id, { id: b.id })
    const v = (b.speed ?? 0) / 60
    recs.set(bodyIdOf(b.id, 0), {
      id: bodyIdOf(b.id, 0),
      entityId: b.id,
      fixed: false,
      sensor: false,
      ghosted: false,
      geom: { kind: 'capsule', r: 0.3, hh: 0.5 },
      currPos: b.pos,
      prevPos: [b.pos[0] - v, b.pos[1], b.pos[2]],
    })
  }
  return { entities, bodies: recs } as unknown as Sim
}

const sheetsOf = (view: View): THREE.Mesh[] =>
  view.scene.children.filter((c) => {
    const m = c as THREE.Mesh
    return m.isMesh === true && !Array.isArray(m.material) && (m.material as THREE.Material).name.startsWith('water-')
  }) as THREE.Mesh[]

/** Does this fragment graph contain a node of the given class? `traverse`
 *  walks the whole subtree, which is the only honest way to ask "was the
 *  viewport copy BUILT" — its cost does not depend on being read. */
const graphHas = (mat: THREE.Material, type: string): boolean => {
  const root = (mat as unknown as { colorNode: Node<'vec3'> | null }).colorNode
  if (!root) return false
  let found = false
  ;(root as unknown as { traverse: (f: (n: { type: string }) => void) => void }).traverse((n) => {
    if (n.type === type) found = true
  })
  return found
}

describe('the water picks a graph per tier', () => {
  it('draws every pool at every tier, and swaps the material rather than rebuilding', async () => {
    const { view, world, water } = await theRig()
    const sheets = sheetsOf(view)
    expect(sheets.length, 'one sheet per pool').toBe(pools.length)

    const worn = () => new Set(sheetsOf(view).map((m) => (m.material as THREE.Material).name))
    // The whole ladder, in place: OFF and LOW take the cheap graph, MEDIUM and
    // HIGH the full one, and the sheets never leave the scene.
    //
    // RE-BASELINED, deliberately: HIGH wore `water-planar` until the planar
    // pass was bisected to a frame stall on a reporting machine and
    // `Quality.waterReflect` was retired (see its comment). No tier asks for
    // the reflector today — `?reflect=on` is the only way to wear it, and the
    // row below this loop is what keeps that path pinned.
    for (const [name, want] of [
      ['off', 'water-cheap'],
      ['low', 'water-cheap'],
      ['medium', 'water-full'],
      ['high', 'water-full'],
    ] as const) {
      water.setTier(QUALITY[name])
      water.update(view, world, 1 / 60)
      expect(sheetsOf(view).length, `${name}: a pool a player cannot see is one they walk into`).toBe(pools.length)
      expect([...worn()], `${name} wears`).toEqual([want])
    }
    // The planar graph is still REACHABLE — off by default is not gone, and a
    // pass nobody can wear is a pass nobody can fix. This is what `?reflect=on`
    // does: it overrules the tier's boolean, nothing else.
    water.setTier({ ...QUALITY.high, waterReflect: true })
    water.update(view, world, 1 / 60)
    expect([...worn()], 'forced on, HIGH wears the planar graph').toEqual(['water-planar'])

    // …and back to HIGH, to prove the swap is a swap: the same three material
    // objects serve every tier, so nothing was rebuilt on the way round.
    const objects = new Set<THREE.Material>()
    // The forced-on entry is in the round trip on purpose: the claim is that
    // three materials are built once and SWAPPED, and a lap that never wears
    // the planar graph could not tell a swap from a rebuild of the other two.
    const lap = [QUALITY.off, QUALITY.low, QUALITY.medium, QUALITY.high, { ...QUALITY.high, waterReflect: true }, QUALITY.off]
    for (const q of lap) {
      water.setTier(q)
      for (const m of sheetsOf(view)) objects.add(m.material as THREE.Material)
    }
    expect(objects.size, 'exactly three materials exist').toBe(3)
  }, 60_000)

  it('builds the drawing-buffer copy in the full graphs and NOT in the cheap one, and the reflector in the planar one only', async () => {
    const { view, water } = await theRig()
    const mats = new Map<string, THREE.Material>()
    for (const q of [QUALITY.off, QUALITY.medium, QUALITY.high, { ...QUALITY.high, waterReflect: true }]) {
      // The last entry is `?reflect=on`'s shape. No shipped tier wears the
      // planar graph any more, and the invariant below — that the reflector
      // lives in that graph and NOWHERE else — is exactly the one that must
      // survive it being off by default.
      water.setTier(q)
      for (const m of sheetsOf(view)) mats.set((m.material as THREE.Material).name, m.material as THREE.Material)
    }
    const cheap = mats.get('water-cheap')!
    const full = mats.get('water-full')!
    const planar = mats.get('water-planar')!
    expect(cheap, 'the cheap material exists').toBeTruthy()
    expect(graphHas(full, 'ViewportTextureNode'), 'MEDIUM keeps its refraction').toBe(true)
    expect(graphHas(planar, 'ViewportTextureNode'), 'the planar graph keeps its refraction').toBe(true)
    expect(graphHas(cheap, 'ViewportTextureNode'), 'the cheap graph must not copy the drawing buffer').toBe(false)
    expect(graphHas(planar, 'ReflectorNode'), 'the planar graph is the one that renders the reflection').toBe(true)
    expect(graphHas(full, 'ReflectorNode'), 'MEDIUM and HIGH must not render the scene twice').toBe(false)
    expect(graphHas(cheap, 'ReflectorNode'), 'nor may the cheap graph').toBe(false)
    // All three still occlude: the mist and the depth of field read the
    // surface's own distance off the depth buffer, and a wader's legs need
    // the sheet to be there in it.
    for (const m of [cheap, full, planar]) {
      expect(m.depthWrite, `${m.name} depth-writes`).toBe(true)
      expect(m.transparent).toBe(true)
      expect(m.side).toBe(THREE.DoubleSide)
    }
  }, 60_000)
})

describe('the wave field runs on a clock, not on the frame rate', () => {
  const field = () => {
    const { view, computes } = stubView()
    const ripple = makeRippleField(view)
    ripple.enabled = true
    const mere = pools[0]!
    view.camera.position.set(mere.x, mere.h + 2, mere.z)
    // One body wading in the middle of the mere, fast enough to stamp.
    const world = fakeWorld([{ id: 1, pos: [mere.x, mere.h, mere.z], speed: 2 }])
    const still = fakeWorld([{ id: 1, pos: [0, 0, 0] }])
    return { view, ripple, world, still, computes }
  }

  it('steps twice at 20 fps, once at 60, and carries the remainder at 144', () => {
    const a = field()
    a.ripple.update(a.view, a.world, TERRAIN, 0.05)
    expect(a.computes(), '0.05 s is three steps of debt, capped at two').toBe(2)

    const b = field()
    b.ripple.update(b.view, b.world, TERRAIN, 1 / 60)
    expect(b.computes()).toBe(1)

    // 144 Hz: a step is owed every 2.4 frames, so a second of frames is a
    // second of wave — 60 steps, not 144. Within one, because a second of
    // 1/144ths does not land on a second in float.
    const c = field()
    for (let i = 0; i < 144; i++) c.ripple.update(c.view, c.world, TERRAIN, 1 / 144)
    expect(Math.abs(c.computes() - 60), `one second of waves at 144 Hz, got ${c.computes()}`).toBeLessThanOrEqual(1)

    // …and the remainder is CARRIED rather than dropped: 60 frames of 17 ms
    // is 1.02 s, which owes 61 steps. Dropping it would give exactly 60.
    const d = field()
    for (let i = 0; i < 60; i++) d.ripple.update(d.view, d.world, TERRAIN, 0.017)
    expect(d.computes(), '1.02 s of waves').toBe(61)
  })

  it('never spirals: a 5 fps frame buys two steps, not thirteen', () => {
    const a = field()
    for (let i = 0; i < 10; i++) a.ripple.update(a.view, a.world, TERRAIN, 0.2)
    expect(a.computes()).toBe(20)
  })

  it('sleeps when nothing has stamped it, and wakes on the first stamp', () => {
    const a = field()
    // Nobody in the water: the field decays to nothing and then costs the
    // scan alone. It starts asleep, so this never dispatches at all.
    for (let i = 0; i < 60; i++) a.ripple.update(a.view, a.still, TERRAIN, 1 / 60)
    expect(a.computes(), 'a still pool dispatches nothing').toBe(0)
    // A body arrives: awake on the same frame.
    a.ripple.update(a.view, a.world, TERRAIN, 1 / 60)
    expect(a.computes()).toBe(1)
    // It leaves. The field keeps running while the wake dies out — about
    // `SLEEP_AFTER` seconds of steps — and then stops for good.
    const before = a.computes()
    for (let i = 0; i < 60 * 2; i++) a.ripple.update(a.view, a.still, TERRAIN, 1 / 60)
    expect(a.computes(), 'two seconds of decay still step').toBe(before + 120)
    for (let i = 0; i < 60 * 5; i++) a.ripple.update(a.view, a.still, TERRAIN, 1 / 60)
    const asleep = a.computes()
    expect(asleep, 'it stops within a step of three seconds').toBeLessThanOrEqual(before + 181)
    for (let i = 0; i < 60 * 5; i++) a.ripple.update(a.view, a.still, TERRAIN, 1 / 60)
    expect(a.computes(), 'and it stays asleep').toBe(asleep)
  })

  it('does nothing at all while disabled', () => {
    const a = field()
    a.ripple.enabled = false
    for (let i = 0; i < 60; i++) a.ripple.update(a.view, a.world, TERRAIN, 1 / 60)
    expect(a.computes()).toBe(0)
  })
})

describe("the water's per-body memory", () => {
  it('forgets a body that leaves the water, and one that leaves the range', async () => {
    const { view, water } = await theRig()
    const mere = pools[0]!
    view.camera.position.set(mere.x, mere.h + 2, mere.z)

    const wading = fakeWorld([
      { id: 1, pos: [mere.x, mere.h, mere.z], speed: 1.5 },
      { id: 2, pos: [mere.x + 2, mere.h, mere.z], speed: 1.5 },
    ])
    water.update(view, wading, 1 / 60)
    expect(water.wetCount, 'two bodies in the mere').toBe(2)

    // One walks out onto the bank, still well inside `SPRAY_RANGE` of the
    // camera — dropped on sight, no sweep needed.
    // The first dry step out past the mere's wobbled edge, still well inside
    // the camera's spray range.
    let bankX = mere.x + poolBound(mere)
    while (waterLevelAt(TERRAIN, bankX, mere.z) !== -Infinity) bankX += 0.5
    expect(bankX - mere.x, 'the bank is in range of the camera').toBeLessThan(44)
    const bank: [number, number, number] = [bankX, mere.h + 1, mere.z]
    const ashore = fakeWorld([
      { id: 1, pos: [mere.x, mere.h, mere.z], speed: 1.5 },
      { id: 2, pos: bank, speed: 1.5 },
    ])
    water.update(view, ashore, 1 / 60)
    expect(water.wetCount, 'the one on the bank is forgotten immediately').toBe(1)

    // The camera walks away instead: the body is still in the water but out of
    // `SPRAY_RANGE`, so the scan never reaches it. Only the sweep can see that.
    view.camera.position.set(mere.x + 200, 5, mere.z + 200)
    water.update(view, wading, 1 / 60)
    expect(water.wetCount, 'still remembered on the frame it goes out of range').toBe(1)
    for (let i = 0; i < 4; i++) water.update(view, wading, 1)
    expect(water.wetCount, 'the sweep drops it').toBe(0)
  }, 60_000)
})
