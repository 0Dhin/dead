import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, qIdent, type OpEnvelope } from '@schizo/engine'

/**
 * TRAILING SETTLED PARTS ARE NOT STREAMED (`STREAM_STILL_HOLD`).
 *
 * The receiver applies parts positionally and leaves any it wasn't sent
 * alone, so a shorter list means "unchanged since you last saw them". That
 * is a real bandwidth lever — a hibernating standing doll is 13 parked parts
 * riding behind one walking capsule, measured at 741 B/entity before this —
 * and it is also the kind of optimisation that fails SILENTLY: drop a part
 * one snapshot too early and a replica holds a stale pose forever, with
 * nothing to show for it until somebody looks closely at a corpse.
 *
 * So the two halves get pinned HERE, generically: a MOVING part is never
 * dropped, and a settling one keeps riding the wire for several snapshots
 * after it stops. The doll case that motivated it — a hibernating body
 * streaming one part instead of fourteen — is pinned beside the doll, in
 * `packages/body/test/hibernate.test.ts`, because this package's fixture
 * pawn has no doll and the engine is not allowed to know what one is.
 */

const PAWN = 2

const boot = async (): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  // The hub's shape: authoritative, owns what it spawned.
  const world = await SimWorld.create({ registry, seed: 5, localClient: 0, authoritative: true })
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 0.9, 0], rot: qIdent(), owner: 0 } },
  ]
  world.step(ops)
  return world
}

const streamed = (world: SimWorld): number => {
  const msg = world.collectOwnedStates().find((e) => e.entityId === PAWN)
  return msg ? msg.parts.length : 0
}
const partCount = (world: SimWorld): number => world.entities.get(PAWN)!.partIds.size

describe('stream trim (settled tails)', () => {
  it('never drops a part that is still moving', async () => {
    const world = await boot()
    for (let t = 0; t < 30; t++) world.step()
    // Teleport the whole body every tick: nothing is ever bit-identical, so
    // nothing may be trimmed however long the entity has existed.
    for (let t = 0; t < 8; t++) {
      const ent = world.entities.get(PAWN)!
      for (const bodyId of ent.partIds.values()) {
        const rb = world.bodies.get(bodyId)!.rb
        const p = rb.translation()
        rb.setTranslation({ x: p.x + 0.05, y: p.y, z: p.z }, true)
      }
      world.step()
      expect(streamed(world), 'every part of a moving body rides the wire').toBe(partCount(world))
    }
  }, 30_000)

  it('holds a settling tail on the wire for several snapshots before dropping it', async () => {
    const world = await boot()
    const ent = world.entities.get(PAWN)!
    const lastId = [...ent.partIds.values()][ent.partIds.size - 1]
    const lastRec = world.bodies.get(lastId)!

    let firstStillTick = -1
    let droppedTick = -1
    for (let t = 0; t < 400 && droppedTick < 0; t++) {
      world.step()
      if (lastRec.still >= 1 && firstStillTick < 0) firstStillTick = t
      if (firstStillTick >= 0 && streamed(world) < partCount(world)) droppedTick = t
    }
    expect(firstStillTick, 'the tail did settle').toBeGreaterThanOrEqual(0)
    expect(droppedTick, 'and was eventually dropped').toBeGreaterThanOrEqual(0)
    // The whole safety property: several snapshots (3 ticks each) pass
    // between "stopped moving" and "stopped being sent", so the replica has
    // certainly received the pose it settled at.
    expect(droppedTick - firstStillTick, 'held for the full hold').toBeGreaterThanOrEqual(8)
  }, 60_000)

})
