import { afterEach, describe, expect, it } from 'vitest'
import { Registry, TICK_RATE, qIdent, type SpawnSubmitter } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * The melee verb, end-to-end on the wire: the hub claims the zombie (holder
 * 0), its script hunts the client's pawn SERVER-side, the swipe's
 * ctx.requestHit routes through the hub's own onLocalHitRequest wire (the
 * held-script hit route — the sibling of the spawn route this test exists to
 * pin), the sequenced hit op replicates, and the CLIENT's possessed pawn
 * loses health and stumbles. If the hub-side wire goes missing again, the
 * swipe silently no-ops online and this fails.
 */

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

/** Ground + one zombie next to where the client's pawn will spawn. */
const bootstrap = (s: SpawnSubmitter): void => {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
  // `detach: true` — dismemberment is off by default on this def now (see its
  // `LIMB_DETACH`); the sever test below pins the HUB LANE that carries a cut,
  // which is unchanged, so it asks for one rather than inheriting it.
  s.spawn('zombie', [2.5, 0.95, 0], qIdent(), 0, { detach: true })
}

const hubs: Hub[] = []
afterEach(() => {
  for (const h of hubs.splice(0)) h.stop()
})

describe('zombie melee (hub-driven, online)', () => {
  it("the hub sequences its own script's swipe and the client's pawn bleeds", async () => {
    const hub = await createHub({
      defs,
      bootstrap,
      pawnDef: 'pawn',
      worldHash: 'test',
      spawnPoint: () => [0, 3, 0], // drop the mark at the zombie's feet
      log: () => {},
    })
    hubs.push(hub)
    const m = await Mirror.connect(hub, registry(), { world: 'test' })
    expect(m.welcomed).toBe(true)

    hub.pump(0)
    let tick = 0
    const advance = (n: number): void => {
      for (let i = 0; i < n; i++) {
        tick++
        m.step(1)
        hub.pump(msForTick(tick))
      }
    }

    const clientHealth = (): number =>
      (m.world.entities.get(m.pawnId)!.state as { health: number }).health

    // Claim scan (~30 ticks) + sight + reach + the 24-tick windup: the first
    // swipe lands well inside this budget. Poll so a pass exits early.
    advance(120)
    for (let i = 0; i < 20 && clientHealth() >= 100; i++) advance(30)

    expect(clientHealth(), 'the swipe crossed the wire and the ledger').toBeLessThan(100)
    // Hub and client agree on the wound — the op was sequenced, not local.
    const hubHealth = (hub.world.entities.get(m.pawnId)!.state as { health: number }).health
    expect(hubHealth).toBe(clientHealth())
  }, 60_000)
})

/**
 * DISMEMBERMENT ON THE WIRE (ADR 0015). The zombie's limb ledger and its sever
 * request both run SERVER-side (hub-driven), so the cut has to travel: the
 * doll's `ctx.requestDetach` → the hub's own `onLocalDetach` wire → a
 * sequenced detach op → every client's replica dropping the joint.
 *
 * That wire is the whole reason this test exists. It did not exist, exactly
 * like `onLocalHitRequest` before it: `onLocalDetach` was only ever set
 * client-side, where it gates on the requester HOLDING the entity — which a
 * hub-driven creature never does. The feature was built, the tests were green,
 * and nothing came off.
 */
describe('dismemberment (hub-driven, online)', () => {
  it("the hub sequences its own script's sever and the client's replica loses the joint", async () => {
    const hub = await createHub({
      defs,
      bootstrap,
      pawnDef: 'pawn',
      worldHash: 'test',
      spawnPoint: () => [0, 3, 0],
      log: () => {},
    })
    hubs.push(hub)
    const m = await Mirror.connect(hub, registry(), { world: 'test' })
    expect(m.welcomed).toBe(true)

    hub.pump(0)
    let tick = 0
    const advance = (n: number): void => {
      for (let i = 0; i < n; i++) {
        tick++
        m.step(1)
        hub.pump(msForTick(tick))
      }
    }
    advance(40) // claim scan + let the doll settle off its spawn layout

    const zid = [...m.world.entities.values()].find((e) => e.defName === 'zombie')!.id
    expect(m.world.entities.get(zid)!.joints.has('neck'), 'starts attached').toBe(true)

    // A lethal headshot, aimed off the CLIENT's replica the way a real shot is
    // — its own raycast, its own point, baked into the request (the det-ok
    // pattern). Head band is ly > 0.08 of a capsule half (planted hunch).
    const rec = m.world.bodies.get(m.world.entities.get(zid)!.partIds.get('body')!)!
    const p = rec.rb.translation()
    m.send({
      t: 'reqHit',
      target: zid,
      part: '',
      point: [p.x, p.y + 0.6 * 0.875, p.z],
      dir: [0, 0, 1],
      amount: 200,
      impulse: 0,
      kind: 'bullet',
      source: m.pawnId,
    })
    advance(20)

    expect(hub.world.entities.get(zid)!.joints.has('neck'), 'the hub kept the head on').toBe(false)
    expect(m.world.entities.get(zid)!.joints.has('neck'), 'the cut never crossed the wire').toBe(false)
  }, 60_000)
})
