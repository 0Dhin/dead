import { afterEach, describe, expect, it } from 'vitest'
import { Registry, TICK_RATE, type V3 } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { bootstrap, defs } from '../manifest.sim'

/**
 * THE MATCH, IN THE SHIPPED WORLD — two players, the real bootstrap, the
 * three things a player checks in the first ten seconds: can I see the other
 * one move, are the creatures alive, does shooting do anything.
 *
 * This suite exists because all three broke at once and NOTHING caught it.
 * Every other online test builds a toy world (a ground plane, a pawn, one
 * zombie), and the bug lived in an entity shape only the real world has: a
 * 153-part scenery assembly, whose part count set the bit that protocol v8
 * had started using as an encoding flag. Every decoder desynced on it and
 * threw, the snapshot lane died for every client, and the op lane kept
 * working — so joining looked fine and nothing moved. The codec half is
 * pinned directly in `engine/test/state-quant.test.ts`; this is the
 * end-to-end half, and its real assertion is "the shipped world's entity
 * shapes survive a match", which no toy fixture can make.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

const hubs: Hub[] = []
afterEach(() => {
  for (const h of hubs.splice(0)) h.stop()
})

type W = {
  entities: Map<number, { defName: string; id: number; state: unknown; partIds: Map<string, number> }>
  bodies: Map<number, { rb: { translation(): { x: number; y: number; z: number } } }>
}

const posOf = (w: W, id: number): V3 => {
  const ent = w.entities.get(id)
  if (!ent) return [NaN, NaN, NaN]
  const t = w.bodies.get(ent.partIds.get('body')!)!.rb.translation()
  return [t.x, t.y, t.z]
}
const flat = (p: V3, q: V3): number => Math.hypot(p[0] - q[0], p[2] - q[2])

const match = async () => {
  const hub = await createHub({
    defs,
    // The SHIPPED world, at a size that keeps the suite quick — the entity
    // SHAPES are what matter here, and they are the same at any horde count.
    bootstrap: (s) => bootstrap(s, { horde: 30 }),
    pawnDef: 'pawn',
    worldHash: 'test',
    // The platform spawn the real hub uses (site/server.ts).
    spawnPoint: (id: number): V3 => [3.4 * Math.cos(id * 2.399963), 5, 3.4 * Math.sin(id * 2.399963) + 6],
    log: () => {},
  })
  hubs.push(hub)
  const a = await Mirror.connect(hub, registry(), { world: 'test' })
  const b = await Mirror.connect(hub, registry(), { world: 'test' })
  expect(a.welcomed && b.welcomed, 'both joined').toBe(true)
  hub.pump(0)
  let tick = 0
  const advance = (n: number): void => {
    for (let i = 0; i < n; i++) {
      tick++
      a.step(1)
      b.step(1)
      hub.pump(msForTick(tick))
    }
  }
  advance(90) // join ops land, pawns settle onto the platform
  return { hub, a, b, advance }
}

describe('a match in the shipped world', () => {
  it('each player sees the other move', async () => {
    const { hub, a, b, advance } = await match()
    const hubBefore = posOf(hub.world as unknown as W, a.pawnId)
    const seenBefore = posOf(b.world as unknown as W, a.pawnId)

    a.setInput({ move: [0, 0, 1] })
    advance(180)

    const hubAfter = posOf(hub.world as unknown as W, a.pawnId)
    const seenAfter = posOf(b.world as unknown as W, a.pawnId)
    const hubMoved = flat(hubBefore, hubAfter)
    const seenMoved = flat(seenBefore, seenAfter)
    expect(hubMoved, 'the hub walked A under its input').toBeGreaterThan(2)
    // B's replica of A must have made the SAME journey, not merely twitched:
    // the dead lane left it frozen at its spawn pose while the hub walked.
    expect(seenMoved, `B watched A walk (hub ${hubMoved.toFixed(1)} m)`).toBeGreaterThan(hubMoved * 0.75)
    // …and it must still be following, not lagging a whole run behind: one
    // snapshot interval of interpolation, not a stale pose.
    expect(flat(hubAfter, seenAfter), 'B tracks A within a stride').toBeLessThan(1.5)
  }, 120_000)

  it('the horde is alive on both replicas', async () => {
    const { hub, a, b, advance } = await match()
    const hw = hub.world as unknown as W
    const zombies = [...hw.entities.values()].filter((e) => e.defName === 'zombie').map((e) => e.id)
    expect(zombies.length, 'the world has a horde').toBeGreaterThan(10)
    // Watch the ones NEAR the players — a far body is legitimately allowed
    // to be asleep, filtered, or retired.
    const pawn = posOf(hw, a.pawnId)
    const near = zombies
      .map((id) => ({ id, d: flat(posOf(hw, id), pawn) }))
      .sort((x, y) => x.d - y.d)
      .slice(0, 8)
      .map((z) => z.id)
    const aw = a.world as unknown as W
    const bw = b.world as unknown as W
    const before = new Map(near.map((id) => [id, posOf(hw, id)]))
    const beforeA = new Map(near.map((id) => [id, posOf(aw, id)]))
    const beforeB = new Map(near.map((id) => [id, posOf(bw, id)]))
    advance(240)

    let movedHub = 0
    let movedOnA = 0
    let movedOnB = 0
    for (const id of near) {
      if (flat(before.get(id)!, posOf(hw, id)) > 0.25) movedHub++
      if (flat(beforeA.get(id)!, posOf(aw, id)) > 0.25) movedOnA++
      if (flat(beforeB.get(id)!, posOf(bw, id)) > 0.25) movedOnB++
    }
    expect(movedHub, 'creatures walk on the hub').toBeGreaterThan(0)
    // BOTH replicas, which is what the name promises: the two clients stand
    // a few metres apart on the platform, so this near set is inside both
    // interest discs and neither is allowed to be watching a still world.
    expect(movedOnA, `A sees them walk (hub ${movedHub}/${near.length})`).toBe(movedHub)
    expect(movedOnB, `B sees them walk (hub ${movedHub}/${near.length})`).toBe(movedHub)
    // Position agreement, not just motion: a replica animating its own
    // guess would drift.
    for (const id of near) {
      expect(flat(posOf(hw, id), posOf(aw, id)), `zombie ${id} agrees on A`).toBeLessThan(1.5)
      expect(flat(posOf(hw, id), posOf(bw, id)), `zombie ${id} agrees on B`).toBeLessThan(1.5)
    }
  }, 120_000)

  it('shooting a zombie damages it, and the client sees it react', async () => {
    const { hub, a, advance } = await match()
    const hw = hub.world as unknown as W
    const pawn = posOf(hw, a.pawnId)
    const zid = [...hw.entities.values()]
      .filter((e) => e.defName === 'zombie')
      .map((e) => ({ id: e.id, d: flat(posOf(hw, e.id), pawn) }))
      .sort((x, y) => x.d - y.d)[0]!.id
    const healthOf = (w: W): number => (w.entities.get(zid)!.state as { health: number }).health
    expect(healthOf(hw), 'starts whole').toBe(100)

    const zp = posOf(hw, zid)
    const beforeOnClient = posOf(a.world as unknown as W, zid)
    a.send({
      t: 'reqHit',
      target: zid,
      part: '',
      point: [zp[0], zp[1], zp[2]],
      dir: [1, 0, 0],
      amount: 30,
      impulse: 60, // over STAGGER_IMPULSE, so the body visibly takes it
      kind: 'bullet',
      source: a.pawnId,
    })
    advance(60)

    expect(healthOf(hw), 'the hub applied the damage').toBeLessThan(100)
    // The client cannot read health (script state never rides the state
    // lane, by design) — what it must see is the BODY reacting, which is
    // what "my shots do nothing" actually means to a player.
    const afterOnClient = posOf(a.world as unknown as W, zid)
    expect(flat(beforeOnClient, afterOnClient), 'the client saw it take the hit').toBeGreaterThan(0.05)
    expect(flat(posOf(hw, zid), afterOnClient), 'and agrees where it ended up').toBeLessThan(1.5)
  }, 120_000)
})
