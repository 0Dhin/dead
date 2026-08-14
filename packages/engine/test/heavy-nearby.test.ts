import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, qIdent, type OpEnvelope } from '@schizo/engine'

/**
 * `nearby(..., { minMass })` — the mass filter the query PUSHES DOWN
 * (docs/horde.md phase 1). Heavy bodies are rare and indexed, so asking for
 * them by mass skips the physics broadphase entirely instead of walking a
 * crowd and rejecting it: the anticipation brace's scan was handing back 239
 * capsules to find zero vehicles, 31 % of a 240-zombie tick.
 *
 * Two implementations therefore answer one question, and the contract that
 * matters is that nobody can tell which one ran. Everything below is a
 * cross-check of the fast path against the broadphase it replaces.
 */

const TRUCK = 2
const boot = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: TRUCK, def: 'truck', pos: [0, 1, 0], rot: qIdent(), owner: 0 } },
  ]
  // A crowd of light things around it — the population the filter exists to
  // stop paying for.
  let seq = 3
  for (let i = 0; i < 12; i++) {
    const a = i * 2.399963229728653
    const r = 1.2 + 0.3 * i
    ops.push({
      seq: seq,
      op: {
        t: 'spawn',
        id: seq++,
        def: 'crate',
        pos: [Math.cos(a) * r, 0.5, Math.sin(a) * r],
        rot: qIdent(),
        owner: 0,
      },
    })
  }
  world.step(ops)
  for (let t = 0; t < 30; t++) world.step()
  return world
}

/** The broadphase path, filtered in JS the way callers used to filter. */
const brute = (world: SimWorld, c: [number, number, number], r: number, min: number): number[] =>
  world
    .nearby(c, r)
    .filter((n) => n.body.mass() >= min)
    .map((n) => n.ref.entityId * 1000 + (n.ref.part.charCodeAt(0) || 0))

const viaFilter = (world: SimWorld, c: [number, number, number], r: number, min: number): number[] =>
  world
    .nearby(c, r, undefined, undefined, { minMass: min })
    .map((n) => n.ref.entityId * 1000 + (n.ref.part.charCodeAt(0) || 0))

describe('the mass-filtered proximity query', () => {
  it('never misses what the broadphase would have found', async () => {
    // The fast path is CONSERVATIVE: bounding spheres, so it may admit a body
    // whose exact shape sits just outside the radius. What it may never do is
    // MISS one — a brace that failed to see the truck bearing down on it is a
    // real bug, where a brace that saw it a few centimetres early is not.
    const world = await boot()
    for (const c of [[0, 1, 0], [3, 1, 2], [-2, 0.5, -4]] as [number, number, number][]) {
      for (const r of [1.5, 4, 9]) {
        for (const min of [300, 500]) {
          const fast = viaFilter(world, c, r, min)
          expect(fast, `c ${c} r ${r} min ${min}`).toEqual(
            expect.arrayContaining(brute(world, c, r, min)),
          )
          // …and everything it DOES admit really is that heavy.
          for (const n of world.nearby(c, r, undefined, undefined, { minMass: min })) {
            expect(n.body.mass()).toBeGreaterThanOrEqual(min)
          }
        }
      }
    }
  })

  it('finds something to find, and no crate is ever in the answer', async () => {
    const world = await boot()
    const heavy = world.nearby([0, 1, 0], 6, undefined, undefined, { minMass: 300 })
    expect(heavy.some((h) => h.ref.entityId === TRUCK), 'the truck is heavy').toBe(true)
    for (const h of heavy) expect(h.body.mass()).toBeGreaterThanOrEqual(300)
    // The crates are the population this exists to stop paying for. (The
    // GROUND is heavy too and comes back on both paths — mass is the only
    // question `minMass` answers; a caller that also wants momentum tests
    // `isDynamic` itself, exactly as the brace does.)
    expect(heavy.some((h) => h.ref.entityId > TRUCK), 'no crate').toBe(false)
    expect(
      world.nearby([0, 1, 0], 6).length,
      'while the unfiltered query still walks the whole crowd',
    ).toBeGreaterThan(heavy.length)
  })

  it('still filters when the ask is BELOW the index floor', async () => {
    // A query under the floor cannot be served from the index (it would be
    // missing members) and falls back to the broadphase — but `minMass` has
    // to keep meaning the same thing, or the fallback silently returns a
    // crowd the caller asked not to see.
    const world = await boot()
    for (const min of [5, 60]) {
      expect(viaFilter(world, [0, 1, 0], 6, min).sort()).toEqual(brute(world, [0, 1, 0], 6, min).sort())
      for (const n of world.nearby([0, 1, 0], 6, undefined, undefined, { minMass: min })) {
        expect(n.body.mass()).toBeGreaterThanOrEqual(min)
      }
    }
  })

  it('drops a body the moment it despawns', async () => {
    const world = await boot()
    const truckParts = (): number =>
      world.nearby([0, 1, 0], 6, undefined, undefined, { minMass: 300 })
        .filter((n) => n.ref.entityId === TRUCK).length
    expect(truckParts()).toBeGreaterThan(0)
    world.step([{ seq: 99, op: { t: 'despawn', id: TRUCK } }])
    expect(truckParts(), 'the index is rebuilt, not remembered').toBe(0)
  })

  it('excludes the asking entity, like every proximity query here', async () => {
    const world = await boot()
    const all = world.nearby([0, 1, 0], 6, undefined, undefined, { minMass: 300 })
    const notMine = world.nearby([0, 1, 0], 6, TRUCK, undefined, { minMass: 300 })
    expect(all.some((n) => n.ref.entityId === TRUCK)).toBe(true)
    expect(notMine.some((n) => n.ref.entityId === TRUCK), 'asked as the truck').toBe(false)
  })
})
