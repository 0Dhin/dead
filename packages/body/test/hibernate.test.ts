import { describe, expect, it } from 'vitest'
import { registerAll } from './fixtures'
import { Registry, SimWorld, neutralInput, qIdent, type OpEnvelope } from '@schizo/engine'
import type { PlayerState } from '../src'

/**
 * HIBERNATE — the doll LOD's framework half (ADR 0009).
 *
 * `st.doll.hibernate` is a REQUEST content writes; `st.doll.hibernating` is
 * the GRANT driveDoll owns. This suite pins the grant's terms, because they
 * are what let content be aggressive safely: a creature may ask to sleep on
 * any policy it likes, and the doll still refuses while it is possessed,
 * seated, staggering, clutching, bracing, or carrying a hit's tone dip.
 *
 * It lives HERE, not beside the zombie: the zombie is one consumer of a
 * `@schizo/body` contract, and the contract has to outlive it. (Until this
 * file existed the only coverage of any of it was `site/test/zombie.test.ts`
 * — delete that creature and the mechanism went dark.)
 */

const PAWN = 2

const mk = async (possess: boolean): Promise<SimWorld> => {
  const registry = new Registry()
  registerAll(registry)
  const world = await SimWorld.create({ registry, seed: 11, localClient: 1 })
  world.setInput(1, neutralInput())
  const ops: OpEnvelope[] = [
    { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
    { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 0.9, 0], rot: qIdent(), owner: 1 } },
  ]
  if (possess) ops.push({ seq: 3, op: { t: 'possess', id: PAWN, client: 1, seat: 'pilot' } })
  world.step(ops)
  for (let t = 0; t < 90; t++) world.step()
  return world
}

const stOf = (world: SimWorld): PlayerState => world.entities.get(PAWN)!.state as unknown as PlayerState
const pelvisAsleep = (world: SimWorld): boolean => {
  const ent = world.entities.get(PAWN)!
  return world.bodies.get(ent.partIds.get('pelvis')!)!.rb.isSleeping()
}

describe('doll hibernate (the LOD grant)', () => {
  it('is OFF until content asks — no request, no grant', async () => {
    const world = await mk(false)
    const st = stOf(world)
    expect(st.doll.hibernate, 'nobody asked').toBe(false)
    for (let t = 0; t < 60; t++) world.step()
    expect(st.doll.hibernating, 'and nothing was granted').toBe(false)
  }, 30_000)

  it('grants for an unpossessed body, parks the parts asleep, and wakes on release', async () => {
    const world = await mk(false)
    const st = stOf(world)
    st.doll.hibernate = true
    for (let t = 0; t < 30; t++) world.step()
    expect(st.doll.hibernating, 'granted').toBe(true)
    expect(pelvisAsleep(world), 'parts parked asleep').toBe(true)

    // Releasing the request wakes the doll again — the exit edge has to wake
    // the parts explicitly, because an island does not wake through joints.
    st.doll.hibernate = false
    world.step()
    expect(st.doll.hibernating, 'released').toBe(false)
    for (let t = 0; t < 20; t++) world.step()
    expect(pelvisAsleep(world), 'parts woken by the exit edge').toBe(false)
  }, 30_000)

  it('REFUSES while the body is possessed, however hard content asks', async () => {
    const world = await mk(true)
    const st = stOf(world)
    st.doll.hibernate = true
    for (let t = 0; t < 60; t++) world.step()
    expect(st.doll.hibernating, 'a player is never hibernated').toBe(false)
    expect(pelvisAsleep(world), 'and its doll stays live').toBe(false)
  }, 30_000)

  it('REFUSES mid-stagger and while a hit still holds tone down', async () => {
    const world = await mk(false)
    const st = stOf(world)

    // A stagger window is doll-worthy: it must play out.
    st.doll.hibernate = true
    st.doll.stagger = 40
    st.doll.staggerMax = 40
    for (let t = 0; t < 10; t++) world.step()
    expect(st.doll.hibernating, 'not while staggering').toBe(false)

    // …and a knocked-down tone lane blocks it too: the flinch finishes first.
    // `settle` goes with the dip because tone only RECOVERS on a doll that is
    // still being driven — a long-parked, motionless body is dormant before
    // the recovery step (the sleep-to-zero-cost path), so a bare tone dip on
    // one would sit there forever. A body that was just hit is awake.
    st.doll.stagger = 0
    st.doll.staggerMax = 0
    st.doll.tone.armL = 0.3
    st.doll.settle = 90
    world.step()
    expect(st.doll.hibernating, 'not while a region is slack').toBe(false)

    // Tone recovers toward 1, and only then does the grant land.
    for (let t = 0; t < 120; t++) world.step()
    expect(st.doll.tone.armL).toBe(1)
    expect(st.doll.hibernating, 'granted once the body is quiet again').toBe(true)
  }, 30_000)

  it('costs one streamed part instead of fourteen while asleep', async () => {
    // The HUB's shape, because the hub is who streams: authoritative, and
    // holding what it spawned. (`mk` builds a client whose neutral pawn has
    // no holder, so nothing of it rides the wire at all.)
    const registry = new Registry()
    registerAll(registry)
    const world = await SimWorld.create({ registry, seed: 11, localClient: 0, authoritative: true })
    world.step([
      { seq: 1, op: { t: 'spawn', id: 1, def: 'ground', pos: [0, 0, 0], rot: qIdent(), owner: 0 } },
      { seq: 2, op: { t: 'spawn', id: PAWN, def: 'player', pos: [0, 0.9, 0], rot: qIdent(), owner: 0 } },
    ])
    for (let t = 0; t < 90; t++) world.step()
    const st = stOf(world)
    const ent = world.entities.get(PAWN)!
    const streamed = (): number =>
      world.collectOwnedStates().find((e) => e.entityId === PAWN)?.parts.length ?? 0
    expect(streamed(), 'streaming at all').toBeGreaterThan(0)

    st.doll.hibernate = true
    // WALKING, which is the case that matters: a hibernating creature's
    // capsule is awake and moving while its doll is parked. (A creature
    // standing perfectly still sleeps outright and is not streamed either.)
    const capsule = world.bodies.get(ent.partIds.get('body')!)!.rb
    for (let t = 0; t < 60; t++) {
      capsule.setLinvel({ x: 0.9, y: 0, z: 0 }, true)
      world.step()
    }
    expect(st.doll.hibernating).toBe(true)
    // The engine drops trailing parts that have been still long enough for a
    // replica to have received their settled pose (`STREAM_STILL_HOLD`), and
    // a hibernating doll is exactly that: thirteen parked parts behind one
    // walking capsule. THE reason a horde is affordable on the wire: at 200
    // zombies a full body is 742 B/entity and this is 67 — and since v8 the
    // lone capsule may ride quantized (ADR 0028), which takes it to ~32.
    expect(streamed(), 'just the capsule').toBe(1)
    expect(ent.partIds.size, 'out of a whole body').toBeGreaterThan(10)
  }, 30_000)

  it('publishes the all-1 tone word while asleep, so the rig owns the pose', async () => {
    const world = await mk(false)
    const st = stOf(world)
    st.doll.hibernate = true
    for (let t = 0; t < 30; t++) world.step()
    expect(st.doll.hibernating).toBe(true)
    // Every lane at 1 = "the drawn pose is 100 % rig" (ADR 0006). A sleeping
    // doll must never show through the blend, since it is not being driven.
    const t = st.doll.tone
    expect([t.head, t.spine, t.armL, t.armR, t.legL, t.legR]).toEqual([1, 1, 1, 1, 1, 1])
  }, 30_000)
})
