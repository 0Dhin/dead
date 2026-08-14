import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, qIdent, type Op, type OpEnvelope, type PrefabData } from '../src/index'

/**
 * Save-as-prefab: a weld island serializes into a runtime def (defineDef op),
 * spawns like any content def, replicates deterministically, and survives
 * export/import (saves + late-join baseline).
 */

const mkWorld = async (localClient: number): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  return SimWorld.create({ registry, seed: 3, localClient })
}

/** Ground + three crates in a row, welded A–B and B–C. Returns crate ids. */
const weldRow = (submit: (op: Op) => void): [number, number, number] => {
  submit({ t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 })
  submit({ t: 'spawn', id: 2, def: 'crate', pos: [0, 0.36, 0], rot: qIdent(), params: { size: 0.7 }, owner: 0 })
  submit({ t: 'spawn', id: 3, def: 'crate', pos: [0.71, 0.36, 0], rot: qIdent(), params: { size: 0.7 }, owner: 0 })
  submit({ t: 'spawn', id: 4, def: 'crate', pos: [1.42, 0.36, 0], rot: qIdent(), params: { size: 0.7 }, owner: 0 })
  submit({
    t: 'joint', jointId: 1, kind: 'fixed',
    a: { ent: 2, part: 'body' }, b: { ent: 3, part: 'body' },
    anchorA: [0.355, 0, 0], anchorB: [-0.355, 0, 0],
  })
  submit({
    t: 'joint', jointId: 2, kind: 'fixed',
    a: { ent: 3, part: 'body' }, b: { ent: 4, part: 'body' },
    anchorA: [0.355, 0, 0], anchorB: [-0.355, 0, 0],
  })
  return [2, 3, 4]
}

describe('save-as-prefab', () => {
  it('serializes a weld island: parts at relative poses + joints inlined', async () => {
    const world = await mkWorld(1)
    let seq = 0
    let pending: OpEnvelope[] = []
    const submit = (op: Op): void => {
      pending.push({ seq: ++seq, op })
    }
    const step = (): void => {
      const env = pending
      pending = []
      world.step(env)
    }
    const [a] = weldRow(submit)
    step()
    for (let t = 0; t < 90; t++) step() // settle

    const res = world.buildPrefab(a)
    expect('error' in res).toBe(false)
    const data = (res as { data: PrefabData }).data
    expect(Object.keys(data.parts)).toHaveLength(3)
    expect(Object.keys(data.joints!)).toHaveLength(2)
    // Root part is the origin; its neighbor sits ~0.71 along +X, same height.
    const root = data.parts.e0_body
    const next = data.parts.e1_body
    expect(Math.hypot(...root.pos!)).toBeLessThan(0.01)
    expect(next.pos![0]).toBeCloseTo(0.71, 1)
    expect(Math.abs(next.pos![1])).toBeLessThan(0.05)
    // Colors are baked as plain numbers (what the player saw).
    for (const p of Object.values(data.parts)) expect(typeof p.color).toBe('number')
    for (const j of Object.values(data.joints!)) expect(j.kind).toBe('fixed')

    // Rejections: scripted members and fixed parts are not pure structure.
    submit({ t: 'spawn', id: 9, def: 'truck', pos: [8, 0.7, 0], rot: qIdent(), owner: 0 })
    step()
    const scriptedRes = world.buildPrefab(9)
    expect((scriptedRes as { error: string }).error).toContain('scripted')
    const groundRes = world.buildPrefab(1)
    expect((groundRes as { error: string }).error).toContain('fixed')
  }, 30_000)

  it('defineDef + spawn replicate deterministically across two worlds', async () => {
    const wA = await mkWorld(1)
    const wB = await mkWorld(2)
    let seq = 0
    let pending: OpEnvelope[] = []
    const submit = (op: Op): void => {
      pending.push({ seq: ++seq, op })
    }
    const stepBoth = (): void => {
      const env = pending
      pending = []
      wA.step(env)
      wB.step(env)
    }
    const [a] = weldRow(submit)
    stepBoth()
    for (let t = 0; t < 90; t++) stepBoth()

    // Serialize on one replica; the DATA travels in the op — both register it.
    const res = wA.buildPrefab(a)
    const data = (res as { data: PrefabData }).data
    let added = ''
    wB.reconfigure({ onDefAdded: (name) => { added = name } })
    submit({ t: 'defineDef', name: 'prefab_1', data })
    stepBoth()
    expect(added).toBe('prefab_1') // palette hook fired on the replica

    // Stamp two copies and let them tumble — bit-identical everywhere.
    submit({ t: 'spawn', id: 20, def: 'prefab_1', pos: [5, 2, 0], rot: qIdent(), owner: 0 })
    submit({ t: 'spawn', id: 21, def: 'prefab_1', pos: [-5, 3, 2], rot: qIdent(), owner: 0 })
    stepBoth()
    for (let t = 0; t < 300; t++) {
      stepBoth()
      if (t % 50 === 0) expect(wB.hash()).toBe(wA.hash())
    }
    expect(wB.hash()).toBe(wA.hash())
    // The instances really exist and rest on the ground like crates would.
    const inst = wA.entities.get(20)!
    expect(inst.partIds.size).toBe(3)
  }, 60_000)

  it('runtime defs survive export/import (saves + late join)', async () => {
    const world = await mkWorld(1)
    let seq = 0
    let pending: OpEnvelope[] = []
    const submit = (op: Op): void => {
      pending.push({ seq: ++seq, op })
    }
    const step = (): void => {
      const env = pending
      pending = []
      world.step(env)
    }
    const [a] = weldRow(submit)
    step()
    for (let t = 0; t < 90; t++) step()
    const data = (world.buildPrefab(a) as { data: PrefabData }).data
    submit({ t: 'defineDef', name: 'prefab_1', data })
    step()
    submit({ t: 'spawn', id: 20, def: 'prefab_1', pos: [5, 2, 0], rot: qIdent(), owner: 0 })
    step()
    for (let t = 0; t < 60; t++) step()

    // Import into a FRESH world with a fresh registry: the def must arrive
    // via the state (that's the late-join / save-load path), then both
    // worlds continue bit-identically.
    const state = world.exportState()
    const imported = await mkWorld(1)
    const names: string[] = []
    imported.reconfigure({ onDefAdded: (n) => names.push(n) })
    imported.importState(JSON.parse(JSON.stringify(state)))
    expect(names).toEqual(['prefab_1'])
    expect(imported.entities.get(20)!.defName).toBe('prefab_1')
    for (let t = 0; t < 120; t++) {
      world.step()
      imported.step()
    }
    expect(imported.hash()).toBe(world.hash())
  }, 60_000)
})
