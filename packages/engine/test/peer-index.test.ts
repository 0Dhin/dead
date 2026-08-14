import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import {
  Registry,
  SimWorld,
  capsule,
  defineEntity,
  qIdent,
  type OpEnvelope,
} from '@schizo/engine'

/**
 * `ctx.peers` — the CROWD INDEX (docs/horde.md phase 1). One spatial hash per
 * tick over the root bodies of `repelPeers` entities, standing in for what a
 * crowd used to ask the physics broadphase N times a tick.
 *
 * It replaced a `ctx.nearby` query that content filtered down to exactly this
 * set, so the contract worth pinning is EQUIVALENCE: same members, same order,
 * same reach — because separation sums floats, and a replica that sums them in
 * another order drifts apart one bit at a time.
 *
 * The defs are local rather than from ./fixtures: those are frozen fy content
 * ("do not improve or dedupe"), and none of them repels peers.
 */

// A walker: the pawn's shape, without the pawn.
const peerDef = defineEntity({
  repelPeers: true,
  parts: {
    body: { geometry: capsule(1.75, 0.32), density: 30, lockRotations: true, color: 0x88aa88 },
    tail: { geometry: capsule(0.4, 0.1), pos: [0, 0, 0.5], density: 10, color: 0x333333 },
  },
})

// The same shape that does NOT declare itself a peer — the index must ignore it.
const loneDef = defineEntity({
  parts: {
    body: { geometry: capsule(1.75, 0.32), density: 30, lockRotations: true, color: 0xaa8888 },
  },
})

const boot = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  registry.register('peer', peerDef)
  registry.register('lone', loneDef)
  const world = await SimWorld.create({ registry, seed: 5, localClient: 1 })
  world.step([{ seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } }])
  return world
}

const spawn = (world: SimWorld, id: number, def: string, pos: [number, number, number]): void => {
  const ops: OpEnvelope[] = [{ seq: id, op: { t: 'spawn', id, def, pos, rot: qIdent(), owner: 0 } }]
  world.step(ops)
}

/** What the old code did: `nearby`, filtered to peer root bodies. The set
 *  `peers` must reproduce. */
const nearbyPeers = (world: SimWorld, center: [number, number, number], r: number, self: number): number[] =>
  world
    .nearby(center, r, self)
    .filter((n) => n.ref.part === 'body' && n.body.repelsPeers())
    .map((n) => n.ref.entityId)

describe('the peer index', () => {
  it('finds peers, excludes self, and sorts by entity id', async () => {
    const world = await boot()
    // Spawned out of id order on purpose: the index iterates entities in
    // INSERTION order, and the contract is that results come back sorted.
    spawn(world, 30, 'peer', [0.5, 0.9, 0])
    spawn(world, 10, 'peer', [-0.5, 0.9, 0])
    spawn(world, 20, 'peer', [0, 0.9, 0.5])
    const ids = world.peers([0, 0.9, 0], 1.5, 10).map((p) => p.entityId)
    expect(ids, 'self excluded, ascending').toEqual([20, 30])
  })

  it('ignores entities that do not repel peers, and non-root parts', async () => {
    const world = await boot()
    spawn(world, 10, 'peer', [0, 0.9, 0])
    spawn(world, 11, 'lone', [0.6, 0.9, 0]) // right next door, but not a peer
    const ids = world.peers([0, 0.9, 0], 2, 10).map((p) => p.entityId)
    expect(ids).toEqual([])
    // …and a peer's own second part ('tail') is never a separate result: a
    // crowd force pushes bodies, not the things hanging off them.
    spawn(world, 12, 'peer', [0.6, 0.9, 0])
    expect(world.peers([0, 0.9, 0], 2, 10).map((p) => p.entityId)).toEqual([12])
  })

  it('reports the root body position, live each tick', async () => {
    const world = await boot()
    spawn(world, 10, 'peer', [3, 0.9, 0])
    spawn(world, 11, 'peer', [0, 0.9, 0])
    const before = world.peers([0, 0.9, 0], 4, 11)[0]!
    expect(before.x).toBeCloseTo(3, 2)
    const rec = world.bodies.get(world.entities.get(10)!.partIds.get('body')!)!
    rec.rb.setTranslation({ x: 2, y: 0.9, z: 0 }, true)
    world.step()
    expect(world.peers([0, 0.9, 0], 4, 11)[0]!.x, 'moved bodies move in the index').toBeCloseTo(2, 1)
  })

  it('does not reach a peer standing a storey overhead', async () => {
    // The reason the range test is per-axis and not one bounding sphere: a
    // body is ~2.7x taller than it is wide, so a sphere test would have a
    // crowd on the warehouse floor shoving someone up on the rafters.
    const world = await boot()
    spawn(world, 10, 'peer', [0, 0.9, 0])
    spawn(world, 11, 'peer', [0, 4.5, 0]) // directly above, out of reach
    expect(world.peers([0, 0.9, 0], 0.9, 10).map((p) => p.entityId)).toEqual([])
    expect(nearbyPeers(world, [0, 0.9, 0], 0.9, 10), 'and nearby agrees').toEqual([])
  })

  it('agrees with the nearby query it replaced, across a crowd', async () => {
    const world = await boot()
    // A ring plus a huddle: neighbours at every distance around the radius,
    // which is where a sloppier range test would disagree.
    let id = 10
    for (let i = 0; i < 24; i++) {
      const a = i * 2.399963229728653
      const r = 0.35 * Math.sqrt(i + 1)
      spawn(world, id++, 'peer', [Math.cos(a) * r, 0.9, Math.sin(a) * r])
    }
    for (let t = 0; t < 30; t++) world.step()

    for (const self of [10, 15, 22, 30]) {
      const rec = world.bodies.get(world.entities.get(self)!.partIds.get('body')!)!
      const p = rec.rb.translation()
      const c: [number, number, number] = [p.x, p.y, p.z]
      for (const r of [0.9, 1.4]) {
        const viaPeers = world.peers(c, r, self).map((x) => x.entityId)
        const viaNearby = nearbyPeers(world, c, r, self)
        // `peers` may admit a neighbour the exact capsule test rejects — its
        // range test is the collider's BOX. Every such extra is beyond the
        // caller's own falloff radius, where the separation force is zero, so
        // what must hold is: nothing nearby found is missing, and nothing
        // extra is inside the radius that matters.
        expect(viaPeers, `peers ⊇ nearby (self ${self}, r ${r})`).toEqual(
          expect.arrayContaining(viaNearby),
        )
        const within = viaPeers.filter((other) => {
          const q = world.bodies.get(world.entities.get(other)!.partIds.get('body')!)!.rb.translation()
          return Math.hypot(q.x - p.x, q.z - p.z) < r
        })
        expect(within.slice().sort((a, b) => a - b), 'and the ones that count match').toEqual(
          viaNearby.filter((o) => within.includes(o)).sort((a, b) => a - b),
        )
        expect(viaPeers.slice().sort((a, b) => a - b), 'sorted by entity id').toEqual(viaPeers)
      }
    }
  })

  it('survives a despawn without reporting a dead entity', async () => {
    const world = await boot()
    spawn(world, 10, 'peer', [0, 0.9, 0])
    spawn(world, 11, 'peer', [0.6, 0.9, 0])
    expect(world.peers([0, 0.9, 0], 2, 10).map((p) => p.entityId)).toEqual([11])
    world.step([{ seq: 99, op: { t: 'despawn', id: 11 } }])
    expect(world.peers([0, 0.9, 0], 2, 10).map((p) => p.entityId)).toEqual([])
  })
})
