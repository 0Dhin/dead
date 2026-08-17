import { describe, it } from 'vitest'
import { Registry, TICK_RATE, neutralInput, qIdent, type SpawnSubmitter, type V3 } from '@schizo/engine'
import { createHub, type Hub } from '@schizo/server'
import { Mirror } from '@schizo/server/testkit'
import { defs } from '../manifest.sim'

/**
 * WHAT THE CONTACT LANE COSTS ON THE REAL DOLL (ADR 0031).
 *
 * ADR 0031 closes by admitting the gap: "the contact lane's bandwidth on a
 * weak link is also unmeasured (the horde-net bench predates it);
 * `pawnRate` is the dial if it hurts." This is that measurement.
 *
 * It has to live here rather than in `net-latency.test.ts` for the reason
 * ADR 0028's outage post-mortem records: "every online test in the repo
 * built a TOY world, so no test had ever streamed an entity shape the
 * shipped world actually contains." The latency suite runs the engine's
 * fixture `player`; the thing players actually stream to each other is the
 * 13-part doll from `manifest.sim`, and per-part exact f32 is the whole
 * cost. Measuring the lane on the fixture understates it by roughly the
 * ratio of their part counts.
 *
 * Bandwidth needs no latency to measure, so this runs loopback Mirrors and
 * counts what the hub CHOSE to send — the same tap `horde-net-bench` uses.
 * The two pawns stand close together on purpose: the lane only streams
 * bodies inside each other's interest disc, which is exactly the case it
 * exists for (standing beside someone and shoving them).
 *
 *   NET_BENCH=1 npx vitest run -c site/vitest.config.ts test/contact-lane-bench.test.ts
 */

const WARMUP = 240 // let both pawns land and settle onto the ground
const MEASURE = 600 // 10 s

/** A tight ring — every pawn inside every other's interest disc, which is
 *  the lane's whole reason to exist (the body you stand beside and shove)
 *  and also its worst case for fanout. */
const spawnRing = (n: number) => (id: number): V3 => {
  const a = (2 * Math.PI * (id - 1)) / Math.max(n, 1)
  return [Math.cos(a) * 5, 3, Math.sin(a) * 5]
}

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

const msForTick = (n: number): number => (n * 1000) / TICK_RATE + 1

const bootstrap = (s: SpawnSubmitter): void => {
  s.spawn('ground', [0, 0, 0], qIdent(), 0)
}

interface Lane {
  bytes: number
  packets: number
}

/** Wrap hub.connection so every client's BINARY downstream is counted. */
const tapLanes = (hub: Hub): Lane[] => {
  const lanes: Lane[] = []
  const orig = hub.connection.bind(hub)
  ;(hub as { connection: Hub['connection'] }).connection = (send, close) => {
    const lane: Lane = { bytes: 0, packets: 0 }
    lanes.push(lane)
    return orig((data) => {
      if (typeof data !== 'string') {
        lane.bytes += data.byteLength
        lane.packets++
      }
      send(data)
    }, close)
  }
  return lanes
}

const run = async (players: number, pawnRate: number | false, trimPose = false) => {
  const hub = await createHub({
    defs,
    bootstrap,
    pawnDef: 'pawn',
    worldHash: 'test',
    pawnRate,
    trimPose,
    spawnPoint: spawnRing(players),
    log: () => {},
  })
  const lanes = tapLanes(hub)
  const mirrors: Mirror[] = []
  for (let i = 0; i < players; i++) mirrors.push(await Mirror.connect(hub, registry(), { world: 'test' }))
  hub.pump(0)

  let tick = 0
  let hubMs = 0
  const step = (): void => {
    tick++
    for (const m of mirrors) m.step(1)
    const t0 = performance.now()
    hub.pump(msForTick(tick))
    hubMs += performance.now() - t0
  }

  for (let i = 0; i < WARMUP; i++) step()
  // Everyone walks and turns: an at-rest world streams nothing, so still
  // pawns would measure the lane as free.
  // NET_BENCH_IDLE=1 leaves everyone standing still instead. A pawn always
  // streams (unlike the world, which sleeps), so this prices what a lobby
  // costs when nobody is doing anything — the floor under every other number
  // here, and the one a movement gate could reclaim.
  if (!process.env.NET_BENCH_IDLE)
    mirrors.forEach((m, i) =>
      m.setInput({ ...neutralInput(), move: [0, 0, i % 2 ? -1 : 1], yaw: 0.3 * (i % 2 ? -1 : 1) }),
    )
  for (const l of lanes) { l.bytes = 0; l.packets = 0 }
  hubMs = 0
  for (let i = 0; i < MEASURE; i++) step()

  const secs = MEASURE / TICK_RATE
  const perClient = lanes.map((l) => l.bytes / 1024 / secs)
  const row = {
    players,
    mode: `${pawnRate === false ? 'off' : `1/${pawnRate}`}${trimPose ? ' +trim' : ''}`,
    kib: perClient.length ? Math.max(...perClient) : 0,
    egress: perClient.reduce((a, b) => a + b, 0),
    pps: lanes[0] ? lanes[0].packets / secs : 0,
    /** Hub cost per tick. The budget is 16.67 ms at 60 Hz — this is the
     *  number that decides whether the SERVER is capped, as opposed to the
     *  wire, and the two have completely different fixes. */
    hubMs: hubMs / MEASURE,
  }
  hub.stop()
  return row
}

describe.skipIf(!process.env.NET_BENCH)('contact lane bandwidth on the shipped world (opt-in)', () => {
  it('pawnRate off vs on, across lobby sizes', async () => {
    const counts = (process.env.NET_BENCH_N ?? '2,4,6').split(',').map(Number)
    // `NET_BENCH_RATES=off,1,2,3` walks the dial rather than only its ends —
    // 1/2 is 30 Hz, 1/3 is 20 Hz (which is the lane switched off in all but
    // name, since the state lane already sends every 3rd tick).
    const rates: Array<number | false> = (process.env.NET_BENCH_RATES ?? 'off,1')
      .split(',')
      .map((s) => (s === 'off' ? false : Number(s)))
    // NET_BENCH_TRIM=1 adds an ADR 0032 row beside each dial setting, so the
    // saving is measured against its own baseline in the same process rather
    // than compared across sittings.
    const trims: boolean[] = process.env.NET_BENCH_TRIM ? [false, true] : [false]
    const rows = []
    for (const n of counts) for (const r of rates) for (const t of trims) rows.push(await run(n, r, t))
    const out = (s: string): void => void process.stdout.write(`${s}\n`)
    out('')
    out('| players | pawnRate | KiB/s → worst client | hub egress KiB/s | packets/s | hub ms/tick | % of 16.7ms |')
    out('|---|---|---|---|---|---|---|')
    for (const r of rows)
      out(
        `| ${String(r.players).padStart(7)} | ${r.mode.padEnd(8)} | ${r.kib.toFixed(1).padStart(20)} |` +
          ` ${r.egress.toFixed(1).padStart(16)} | ${r.pps.toFixed(0).padStart(9)} |` +
          ` ${r.hubMs.toFixed(2).padStart(11)} | ${((r.hubMs / 16.67) * 100).toFixed(1).padStart(11)} |`,
      )
    out(`binary lanes only (ops are JSON, uncounted) · ${MEASURE} ticks · the shipped doll from manifest.sim`)
    out('pawns ring at 5 m — every pawn inside every other interest disc, the lane worst case')
  }, 600_000)
})
