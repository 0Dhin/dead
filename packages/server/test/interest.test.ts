import { describe, expect, it } from 'vitest'
import { Registry, TICK_RATE, type V3 } from '@schizo/engine'
import { entities } from '../../engine/test/fixtures'
import { createHub, type Hub } from '../src/hub'
import { Mirror } from '../src/testkit'

/**
 * Interest management (ADR 0028): the state lane is filtered PER CLIENT by
 * distance from that client's pawn; the op lane never is. These pin the four
 * clauses that carry the correctness burden: membership by radius, the
 * enter/exit hysteresis, the untrimmed corrective for a body that MOVED
 * while unwatched (the trim's "you already saw the settle" assumption,
 * restored per client), and ops reaching clients the state lane skips.
 *
 * Small radii on purpose — the defaults (60/72 m) are a world-scale tuning
 * question for the live pre-flight; the MECHANISM is scale-free.
 */

const IN = 20
const OUT = 26

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

/** Hub with a crate at `cratePos`; returns the crate's id alongside. */
const boot = async (
  spawn: (clientId: number) => V3,
  cratePos: V3,
): Promise<{ hub: Hub; crate: number }> => {
  let crate = -1
  const hub = await createHub({
    defs: entities,
    pawnDef: 'player',
    bootstrap: (s) => {
      s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
      crate = s.spawn('crate', cratePos, [0, 0, 0, 1], 0)
    },
    spawnPoint: spawn,
    interest: { in: IN, out: OUT },
    log: () => {},
  })
  return { hub, crate }
}

/** Record which entity ids arrive on this mirror's state lane. */
const tapStream = (m: Mirror): Set<number> => {
  const seen = new Set<number>()
  const orig = m.world.applyEntityState.bind(m.world)
  ;(m.world as { applyEntityState: typeof m.world.applyEntityState }).applyEntityState = (
    ...args: Parameters<typeof m.world.applyEntityState>
  ) => {
    seen.add(args[0])
    return orig(...args)
  }
  return seen
}

const cratePos = (w: { entities: Map<number, { partIds: Map<string, number> }>; bodies: Map<number, { rb: { translation(): { x: number; y: number; z: number } } }> }, id: number): V3 => {
  const t = w.bodies.get(w.entities.get(id)!.partIds.values().next().value!)!.rb.translation()
  return [t.x, t.y, t.z]
}

describe('interest management (ADR 0028)', () => {
  it('streams to the near client, not the far one — and both always get pawns', async () => {
    // A crate dropped near A's spawn: it falls, so it streams while awake.
    const { hub, crate } = await boot((id) => (id === 1 ? [0, 3, 0] : [200, 3, 200]), [5, 3, 2])
    const a = await Mirror.connect(hub, registry())
    const b = await Mirror.connect(hub, registry())
    const seenA = tapStream(a)
    const seenB = tapStream(b)

    hub.pump(0)
    for (let t = 1; t <= 40; t++) {
      a.step(1)
      b.step(1)
      hub.pump(msForTick(t))
    }
    expect(seenA.has(crate), 'near client streams the crate').toBe(true)
    expect(seenB.has(crate), 'far client does not').toBe(false)
    // Pawns are always relevant, at any distance (a distant player must not
    // freeze) — each mirror saw the OTHER's pawn 280 m away.
    expect(seenA.has(b.pawnId), 'A streams B’s far pawn').toBe(true)
    expect(seenB.has(a.pawnId), 'B streams A’s far pawn').toBe(true)
  }, 30_000)

  it('hysteresis: enters inside IN, survives to OUT, drops past OUT', async () => {
    // Born between IN and OUT: never entered, never streamed.
    const { hub, crate } = await boot(() => [0, 3, 0], [IN + 3, 0.4, 0])
    const a = await Mirror.connect(hub, registry())
    const seen = tapStream(a)
    hub.pump(0)
    const advance = (from: number, n: number): void => {
      for (let t = from; t < from + n; t++) {
        a.step(1)
        hub.pump(msForTick(t))
      }
    }
    const nudge = (x: number): void => {
      const rec = hub.world.bodies.get(hub.world.entities.get(crate)!.partIds.values().next().value!)!
      rec.rb.setTranslation({ x, y: 0.6, z: 0 }, true)
      rec.rb.setLinvel({ x: 0, y: -0.5, z: 0 }, true) // keep it awake → streamable
    }
    let tick = 1
    advance(tick, 30)
    tick += 30
    expect(seen.has(crate), 'between IN and OUT at birth: outside').toBe(false)

    nudge(IN - 2) // step inside IN → enters
    advance(tick, 12)
    tick += 12
    expect(seen.has(crate), 'crossed IN: enters interest').toBe(true)

    seen.clear()
    nudge(OUT - 2) // beyond IN but inside OUT → hysteresis keeps it
    advance(tick, 12)
    tick += 12
    expect(seen.has(crate), 'inside OUT while a member: stays').toBe(true)

    seen.clear()
    nudge(OUT + 4) // past OUT → drops
    advance(tick, 12)
    tick += 12
    // The exit tick itself may still carry one packet; everything after the
    // membership flip must be silent.
    seen.clear()
    advance(tick, 12)
    tick += 12
    expect(seen.has(crate), 'past OUT: dropped').toBe(false)
  }, 30_000)

  it('a body that moved and SETTLED while unwatched is corrected on approach', async () => {
    // The trim clause: "a shorter list means these parts are exactly as you
    // last saw them" — false per client once the state lane is filtered, so
    // the hub owes one untrimmed serve when the client comes back. The hard
    // case is the body that is fully ASLEEP by then: it streams nothing on
    // its own, ever, so only the hub's stale ledger can heal the replica.
    const { hub, crate } = await boot(() => [0, 3, 0], [10, 0.6, 0])
    const a = await Mirror.connect(hub, registry())
    hub.pump(0)
    let tick = 1
    const advance = (n: number): void => {
      for (let i = 0; i < n; i++) {
        a.step(1)
        hub.pump(msForTick(tick++))
      }
    }
    advance(40) // streamed while near: mirror agrees it sits at ~[10, .., 0]
    expect(cratePos(a.world, crate)[0], 'replica has the watched pose').toBeCloseTo(
      cratePos(hub.world, crate)[0],
      1,
    )

    // Teleport it far outside OUT, let it fall and settle to full sleep out
    // there — all unwatched.
    const rec = hub.world.bodies.get(hub.world.entities.get(crate)!.partIds.values().next().value!)!
    rec.rb.setTranslation({ x: 60, y: 0.6, z: 0 }, true)
    advance(300)
    const settled = cratePos(hub.world, crate)
    expect(rec.rb.isSleeping(), 'settled asleep hub-side (the silent case)').toBe(true)
    expect(cratePos(a.world, crate)[0], 'replica still holds the OLD pose').toBeLessThan(20)

    // The client comes to it: walk the hub-side pawn within IN of the crate.
    const pawnRec = hub.world.bodies.get(hub.world.entities.get(a.pawnId)!.partIds.values().next().value!)!
    pawnRec.rb.setTranslation({ x: 50, y: 3, z: 0 }, true)
    advance(20)
    const healed = cratePos(a.world, crate)
    expect(healed[0], 'one untrimmed corrective healed the replica').toBeCloseTo(settled[0], 1)
    expect(healed[2]).toBeCloseTo(settled[2], 1)
  }, 30_000)

  it('ops are never filtered: a despawn reaches the client that was not streamed', async () => {
    const { hub, crate } = await boot((id) => (id === 1 ? [0, 3, 0] : [200, 3, 200]), [5, 3, 2])
    const a = await Mirror.connect(hub, registry())
    const b = await Mirror.connect(hub, registry())
    hub.pump(0)
    let tick = 1
    const advance = (n: number): void => {
      for (let i = 0; i < n; i++) {
        a.step(1)
        b.step(1)
        hub.pump(msForTick(tick++))
      }
    }
    advance(30)
    expect(b.world.entities.has(crate), 'B has the entity (op lane) without its stream').toBe(true)
    // The FAR client asks for the despawn — and both replicas drop it.
    b.send({ t: 'reqDespawn', id: crate })
    advance(20)
    expect(a.world.entities.has(crate), 'despawn reached A').toBe(false)
    expect(b.world.entities.has(crate), 'despawn reached the filtered client too').toBe(false)
  }, 30_000)
})
