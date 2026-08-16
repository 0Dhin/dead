import { describe, it } from 'vitest'
import { Registry, TICK_RATE, qIdent, type SpawnSubmitter, type V3 } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * THE NET BENCH — the match-mode sibling of `horde-bench.test.ts`, and the
 * instrument ADR 0028 is measured with. The sim bench runs solo/authoritative
 * and cannot see either match tax: the wire (bytes × clients) or the client's
 * own replica cost (`deriveRemoteState` + puppet physics). This runs a REAL
 * hub with a Director-maintained horde and two mirror clients standing far
 * apart, and reports, per interest mode:
 *
 *   · state-lane KiB/s delivered to each client (ops are JSON and uncounted —
 *     the state lane is the horde cost),
 *   · hub ms/tick (the filter must not cost the server what it saves the
 *     wire — the stop rule is >5 % hub regression),
 *   · each mirror's ms/tick (the replica tax the freeze + hold cache cut).
 *
 * OPT-IN like its sibling (HORDE_BENCH=1) and for the same reason: minutes,
 * not milliseconds. Every run is its own A/B — interest OFF then ON,
 * back-to-back in one process — because cross-sitting numbers are not
 * comparable (docs/horde.md, the measurement traps).
 *
 *   HORDE_BENCH=1 npx vitest run site/test/horde-net-bench.test.ts
 *   HORDE_BENCH=1 HORDE_NET_N=300 npx vitest run site/test/horde-net-bench.test.ts
 */

const N = Number(process.env.HORDE_NET_N ?? 100)
const WARMUP = Number(process.env.HORDE_WARMUP ?? 600) // director fill ≈ N/2·6 ticks
const MEASURE = Number(process.env.HORDE_MEASURE ?? 600)
/** Radius overrides, for isolating costs (e.g. IN=100000 = filter path with
 *  nothing filtered; IN=1 = everything filtered). Defaults = the hub's. */
const IN_OVERRIDE = process.env.HORDE_NET_IN ? Number(process.env.HORDE_NET_IN) : null
const OUT_OVERRIDE = process.env.HORDE_NET_OUT ? Number(process.env.HORDE_NET_OUT) : null

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

const bootstrap = (s: SpawnSubmitter): void => {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
  s.spawn('director', [0, 0, 0], qIdent(), 0, { target: N })
}

/** The two clients stand 170 m apart — far enough that their interest discs
 *  are disjoint at the default radii, so the filter has something to filter. */
const SPAWNS: Record<number, V3> = { 1: [0, 3, 0], 2: [120, 3, 120] }

interface Lane {
  bytes: number
}

/** Wrap hub.connection so every client's BINARY downstream is counted. */
const tapLanes = (hub: Hub): Lane[] => {
  const lanes: Lane[] = []
  const orig = hub.connection.bind(hub)
  ;(hub as { connection: Hub['connection'] }).connection = (send, close) => {
    const lane: Lane = { bytes: 0 }
    lanes.push(lane)
    return orig((data) => {
      if (typeof data !== 'string') lane.bytes += data.byteLength
      send(data)
    }, close)
  }
  return lanes
}

const run = async (interest: boolean) => {
  const hub = await createHub({
    defs,
    bootstrap,
    pawnDef: 'pawn',
    worldHash: 'test',
    spawnPoint: (id) => SPAWNS[id] ?? [0, 3, 0],
    ...(interest
      ? IN_OVERRIDE !== null
        ? { interest: { in: IN_OVERRIDE, out: OUT_OVERRIDE ?? IN_OVERRIDE + 12 } }
        : {}
      : { interest: false as const }),
    log: () => {},
  })
  const lanes = tapLanes(hub)
  const a = await Mirror.connect(hub, registry(), { world: 'test' })
  const b = await Mirror.connect(hub, registry(), { world: 'test' })
  hub.pump(0)

  let tick = 0
  let hubMs = 0
  let aMs = 0
  let bMs = 0
  const step = (): void => {
    tick++
    let t0 = performance.now()
    a.step(1)
    aMs += performance.now() - t0
    t0 = performance.now()
    b.step(1)
    bMs += performance.now() - t0
    t0 = performance.now()
    hub.pump(msForTick(tick))
    hubMs += performance.now() - t0
  }

  for (let i = 0; i < WARMUP; i++) step()
  // Measure window only.
  hubMs = aMs = bMs = 0
  for (const l of lanes) l.bytes = 0
  for (let i = 0; i < MEASURE; i++) step()

  const zombies = [...hub.world.entities.values()].filter((e) => e.defName === 'zombie').length
  const secs = MEASURE / TICK_RATE
  const row = {
    mode: interest ? 'on' : 'off',
    zombies,
    kibA: lanes[0] ? lanes[0].bytes / 1024 / secs : 0,
    kibB: lanes[1] ? lanes[1].bytes / 1024 / secs : 0,
    hub: hubMs / MEASURE,
    a: aMs / MEASURE,
    b: bMs / MEASURE,
  }
  hub.stop()
  return row
}

describe.skipIf(!process.env.HORDE_BENCH)('horde net bench (opt-in)', () => {
  it(`interest off vs on · N=${N}`, async () => {
    const off = await run(false)
    const on = await run(true)
    // Straight to stdout — vitest intercepts `console.log` (the sim bench's
    // own lesson, same file comment there).
    const out = (s: string): void => void process.stdout.write(`${s}\n`)
    const fmt = (r: Awaited<ReturnType<typeof run>>): string =>
      `| ${r.mode.padEnd(3)} | ${String(r.zombies).padStart(4)} | ${r.kibA.toFixed(1).padStart(8)} | ${r.kibB.toFixed(1).padStart(8)} | ${r.hub.toFixed(2).padStart(6)} | ${r.a.toFixed(2).padStart(6)} | ${r.b.toFixed(2).padStart(6)} |`
    out('')
    out('| interest | zombies | KiB/s→A | KiB/s→B | hub ms | A ms | B ms |')
    out('|---|---|---|---|---|---|---|')
    out(fmt(off))
    out(fmt(on))
    out(
      `ms/tick over ${MEASURE} measured ticks (warmup ${WARMUP}) · state lane only (ops are JSON, uncounted) · node`,
    )
  }, 600_000)
})
