import { afterEach, describe, expect, it } from 'vitest'
import { Registry, TICK_RATE, qIdent, type SpawnSubmitter } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * The match client's horde taxes, end-to-end on the wire (ADR 0028): the
 * remote-hold motor cache (12 joints × every zombie × every tick was the
 * single biggest per-client wasm cost) and the freeze that parks a puppet
 * whose stream is silent — hibernating, out of interest, or never streamed
 * at all. Both are invisible to the sim bench by construction: the bench
 * runs solo/authoritative and never derives remote state.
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

const harness = async (bootstrap: (s: SpawnSubmitter) => void, interest?: { in: number; out: number }) => {
  const hub = await createHub({
    defs,
    bootstrap,
    pawnDef: 'pawn',
    worldHash: 'test',
    spawnPoint: () => [0, 3, 0],
    ...(interest !== undefined ? { interest } : {}),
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
  return { hub, m, advance }
}

const capsuleRec = (w: { entities: Map<number, { partIds: Map<string, number> }>; bodies: Map<number, { rb: { isSleeping(): boolean; translation(): { x: number; y: number; z: number } } }> }, id: number) =>
  w.bodies.get(w.entities.get(id)!.partIds.get('body')!)!

describe('the remote-hold motor cache', () => {
  it('holds once per remote spell, and re-applies after a resync', async () => {
    const { hub, m, advance } = await harness((s) => {
      s.spawn('ground', [0, 0, 0], qIdent(), 0)
      s.spawn('zombie', [2.5, 0.95, 0], qIdent(), 0)
    })
    advance(80) // hub claim (~30-tick scan) + the hold's first application

    const zid = [...m.world.entities.values()].find((e) => e.defName === 'zombie')!.id
    const holds = (m.world as unknown as { remoteHoldApplied: Set<number> }).remoteHoldApplied
    expect(holds.has(zid), 'the hold was applied on acquisition').toBe(true)

    // Steady state: the motors are NOT reconfigured every tick. Wrap a
    // revolute's typed configure and count — pre-cache this was ≥1 per tick.
    const knee = m.world.entities.get(zid)!.joints.get('kneeL')! as unknown as {
      configureMotorVelocity: (t: number, f: number) => void
    }
    let calls = 0
    const orig = knee.configureMotorVelocity.bind(knee)
    knee.configureMotorVelocity = (t: number, f: number) => {
      calls++
      orig(t, f)
    }
    advance(120)
    expect(calls, 'cached: zero re-holds across 120 ticks').toBe(0)

    // A resync (importState) rebuilds every joint with default motors — the
    // cache must drop and the hold re-apply on the FRESH joints. Applied
    // directly (the testkit Mirror ignores the resync wire message); this is
    // the exact path the invalidation guards.
    const staleJoint = m.world.entities.get(zid)!.joints.get('kneeL')
    m.world.importState(hub.world.exportState())
    advance(6)
    expect(m.world.entities.get(zid)!.joints.get('kneeL'), 'importState rebuilt the joints').not.toBe(
      staleJoint,
    )
    expect(holds.has(zid), 're-applied to the rebuilt joints').toBe(true)
  }, 60_000)
})

describe('the silent-stream freeze (interest, ADR 0028)', () => {
  it('a zombie born out of interest is parked asleep, and wakes when approached', async () => {
    const { hub, m, advance } = await harness(
      (s) => {
        s.spawn('ground', [0, 0, 0], qIdent(), 0)
        s.spawn('zombie', [40, 0.95, 0], qIdent(), 0)
      },
      { in: 15, out: 20 },
    )
    advance(120) // claim lands; the replica has never received its stream

    const zid = [...m.world.entities.values()].find((e) => e.defName === 'zombie')!.id
    expect(capsuleRec(m.world, zid).rb.isSleeping(), 'replica parked the never-streamed puppet').toBe(
      true,
    )
    // …and it is the FREEZE, not a mirrored fact: the hub's copy is out
    // there living (wandering, or resting awake mid-leg).
    const hubPos = capsuleRec(hub.world, zid).rb.translation()
    const mirrorPos = capsuleRec(m.world, zid).rb.translation()
    expect(Math.abs(hubPos.x - 40), 'hub zombie exists where placed').toBeLessThan(15)

    // Walk the pawn to it (hub-side teleport — the pawn is always-relevant,
    // so its own stream stays live): the zombie enters interest, the full
    // corrective arrives, the track forms, the parts wake and follow.
    const pawnRec = capsuleRec(hub.world, m.pawnId)
    ;(pawnRec.rb as unknown as { setTranslation: (v: { x: number; y: number; z: number }, w: boolean) => void }).setTranslation(
      { x: hubPos.x - 5, y: 1.1, z: hubPos.z },
      true,
    )
    advance(40)
    const hubNow = capsuleRec(hub.world, zid).rb.translation()
    const mirrorNow = capsuleRec(m.world, zid).rb.translation()
    const err = Math.hypot(hubNow.x - mirrorNow.x, hubNow.z - mirrorNow.z)
    expect(err, `replica rejoined the stream (err ${err.toFixed(2)} m)`).toBeLessThan(1)
    void mirrorPos
  }, 60_000)
})
