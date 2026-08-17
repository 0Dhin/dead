import { describe, expect, it } from 'vitest'
import { Registry, SimWorld, neutralInput, type InputFrame } from '@schizo/engine'
import {
  JitterBuffer,
  NetDriver,
  ENGINE_VERSION,
  PROTOCOL_VERSION,
  RUN_AHEAD_TICKS,
  decodeClientMsg,
  decodeServerMsg,
  decodeStatePacket,
  encodeMsg,
  type ClientMsg,
} from '@schizo/engine/net'
import { createHub, type Hub, type HubConnection } from '@schizo/server'
import { Predictor } from '@schizo/client/net/predict'
import { ClockEstimator } from '../../packages/client/src/net/clock'
import { RunAhead } from '../../packages/client/src/net/runahead'
import { entities } from '../../packages/engine/test/fixtures'

/**
 * THE REAL INTERNET, headlessly (protocol v9, ADR 0030). Every other online
 * test runs loopback — zero RTT, zero jitter — which is exactly how the
 * fixed 3-tick run-ahead shipped: it only survives RTT < ~66 ms, and past
 * it EVERY input frame arrived late, degrading tick-exact input to
 * latest-wins and rubber-banding the pawn on every mouse-look change
 * (measured pre-fix: 147 corrections/10 s at 120 ms RTT, 198 at 200 ms —
 * a correction on nearly every snapshot).
 *
 * This suite drives the REAL stack — hub, Predictor, JitterBuffer,
 * ClockEstimator, RunAhead, in session.ts's exact per-tick order — through
 * a constant-delay (optionally jittered) pipe, and pins the two v9 loops:
 * input frames keep arriving early at any covered RTT (corrections stay
 * ~zero), and the hub's op margin widens so ops stay tick-exact for a
 * client running far ahead. The LAN case is pinned UNCHANGED: run-ahead
 * holds at the v8 floor, so localhost behaves exactly as it always did.
 *
 * Jitter uses a seeded LCG — the run must be reproducible. Delivery per
 * lane stays FIFO (a head with a later due time blocks what queued behind
 * it), which is what a real TCP websocket does too.
 */

const MS = 1000 / 60
const DT_S = 1 / 60
/** Convergence grace before measuring: seed + a few feedback cycles. */
const GRACE_FRAMES = 300 // 5 s
const MEASURE_FRAMES = 600 // 10 s

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(entities)) r.register(name, def)
  return r
}

/** Deterministic jitter source. */
const lcg = (seed: number): (() => number) => {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

interface Timed {
  at: number
  data: string | Uint8Array
}

/** One lag-piped client running session.ts's netcode headlessly. */
class LagClient {
  world!: SimWorld
  driver!: NetDriver
  jitter = new JitterBuffer()
  predictor = new Predictor()
  clock: ClockEstimator | null = null
  runAhead: RunAhead | null = null
  clientId = 0
  pawnId = -1
  welcomed = false
  toHub: Timed[] = []
  opLate = 0
  countingLateOps = false
  private helloSentMs = 0
  private opSlackMin = Infinity
  private lastPingMs = 0
  private burstTainted = false
  private leadSkips = 0
  private input: InputFrame = neutralInput()

  constructor(
    private owMs: number,
    private rand: (() => number) | null = null,
    private jitterMs = 0,
  ) {}

  private delay(): number {
    return this.owMs + (this.rand ? this.rand() * this.jitterMs : 0)
  }

  async boot(now: number): Promise<void> {
    this.world = await SimWorld.create({ registry: registry() })
    this.driver = new NetDriver(this.world)
    this.helloSentMs = now
    this.send(now, { t: 'hello', version: PROTOCOL_VERSION, engine: ENGINE_VERSION })
  }

  send(now: number, msg: ClientMsg): void {
    this.toHub.push({ at: now + this.delay(), data: encodeMsg(msg) })
  }

  receive(now: number, data: string | Uint8Array): void {
    if (typeof data !== 'string') {
      const pkt = decodeStatePacket(data)
      if (pkt) this.jitter.push(pkt, this.world.tick)
      return
    }
    const msg = decodeServerMsg(data)
    switch (msg.t) {
      case 'welcome': {
        this.welcomed = true
        this.clientId = msg.clientId
        this.pawnId = msg.pawnId
        this.world.reconfigure({ localClient: msg.clientId })
        this.world.importState(msg.state)
        this.driver.clockTick = msg.clockTick
        for (const op of msg.ops) this.driver.scheduleOp(op)
        this.clock = new ClockEstimator(msg.clockTick)
        this.runAhead = new RunAhead(now - this.helloSentMs)
        this.lastPingMs = now
        this.burstTainted = true // session.ts: the join fast-forward taints window 1
        this.jitter.taint(this.world.tick + 120) // and the buffer goes blind across it
        this.driver.onLateOp = () => {
          if (this.countingLateOps) this.opLate++
        }
        // session.ts's exact post-step order: record, then drain due
        // snapshots — own pawn reconciles, the rest applies.
        this.driver.onPostStep = (tick) => {
          if (this.pawnId >= 0) this.predictor.record(this.world, this.pawnId)
          for (const pkt of this.jitter.drain(tick)) {
            for (const e of pkt.entities) {
              if (e.entityId === this.pawnId) {
                const pawn = this.world.entities.get(this.pawnId)
                if (pawn && this.world.ownerSeatOf(pawn) === null)
                  this.predictor.reconcile(this.world, this.pawnId, e, pkt.tick)
              } else if (this.world.entities.get(e.entityId) !== undefined) {
                const ent = this.world.entities.get(e.entityId)!
                if (this.world.effectiveHolder(ent) === this.clientId) continue
                this.world.applyEntityState(e.entityId, pkt.sender, e.parts, e.flags, e.aimPitch, e.state, e.action, e.actionSeq, e.tone)
              }
            }
          }
        }
        break
      }
      case 'op':
        this.opSlackMin = Math.min(this.opSlackMin, msg.op.execTick - this.world.tick)
        this.driver.scheduleOp(msg.op)
        break
      case 'clock':
        this.clock?.correct(msg.clockTick, 45, now)
        break
      case 'pong':
        if (this.leadSkips > 0) this.leadSkips--
        else if (msg.lead !== null) this.runAhead?.onLead(msg.lead)
        break
      default:
        break
    }
  }

  setInput(frame: Partial<InputFrame>): void {
    this.input = { ...neutralInput(), ...frame }
  }

  /** One 60 Hz frame: advance the time base, step to est + run-ahead, ping
   *  at the session's 1 s cadence. */
  frame(now: number): void {
    if (!this.welcomed || !this.clock || !this.runAhead) return
    this.clock.advance(DT_S)
    this.runAhead.advance(DT_S)
    if (now - this.lastPingMs >= 1000) {
      this.lastPingMs = now
      if (this.burstTainted) {
        this.burstTainted = false
        this.leadSkips++
      }
      this.send(now, {
        t: 'ping',
        sent: now,
        ...(Number.isFinite(this.opSlackMin) ? { opSlack: this.opSlackMin } : {}),
      })
      this.opSlackMin = Infinity
    }
    this.driver.clockTick = Math.floor(this.clock.est + this.runAhead.ra)
    let guard = 0
    while (this.world.tick < this.driver.clockTick && guard++ < 24) {
      this.world.setInput(this.clientId, this.input)
      this.send(now, { t: 'input', tick: this.world.tick + 1, frame: this.input })
      this.driver.tryStep(1)
    }
    if (guard > 4) {
      this.burstTainted = true
      this.jitter.taint(this.world.tick + 60)
    }
  }
}

interface Measure {
  frames: number
  lateFrames: number
  /** Ticks of lateness summed across lateFrames. The COUNT cannot carry
   *  magnitude — one frame 30 ticks late and thirty frames 1 tick late are
   *  the same number and nothing like the same feel. */
  lateSum: number
  corrections: number
  opLate: number
  /** Pawn correction magnitude in metres — how far the player was actually
   *  warped. ADR 0030's per-RTT error figures were measured by hand with a
   *  throwaway probe and no test has ever pinned them. */
  corrPosMax: number
  corrPosMean: number
  /** Binary bytes (state lane + contact lane) delivered to this client
   *  during the measure window. Bandwidth is counted nowhere else in the
   *  running stack. */
  bytesDown: number
}

const blankMeasure = (): Measure => ({
  frames: 0, lateFrames: 0, lateSum: 0, corrections: 0,
  opLate: 0, corrPosMax: 0, corrPosMean: 0, bytesDown: 0,
})

/** A hub + N lag-piped clients on one deterministic wall clock. */
async function boot(
  specs: Array<{ rtt: number; jitter?: number; seed?: number }>,
  opts: { pawnRate?: number | false } = {},
): Promise<{
  hub: Hub
  clients: LagClient[]
  stepFrame: () => void
  measure: (frames: number, inputs: (c: LagClient, i: number) => void) => Measure[]
  wallNow: () => number
}> {
  const hub = await createHub({
    defs: entities,
    pawnDef: 'player',
    ...(opts.pawnRate !== undefined ? { pawnRate: opts.pawnRate } : {}),
    bootstrap: (s) => {
      s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
    },
    log: () => {},
  })
  let wall = 0
  const clients: LagClient[] = []
  const conns: HubConnection[] = []
  const toClient: Timed[][] = []
  const reps: Measure[] = []
  let measuring = false

  for (const spec of specs) {
    const rand = spec.jitter ? lcg(spec.seed ?? 7) : null
    const c = new LagClient(spec.rtt / 2, rand, spec.jitter ?? 0)
    const inbox: Timed[] = []
    const idx = clients.length
    conns.push(
      hub.connection(
        (data) => {
          // Weigh the binary lanes at the hub's send, before the pipe: this
          // is what the hub chose to put on the wire for THIS client.
          if (measuring && typeof data !== 'string') reps[idx].bytesDown += data.byteLength
          inbox.push({
            at: wall + spec.rtt / 2 + (rand ? rand() * (spec.jitter ?? 0) : 0),
            data: typeof data === 'string' ? data : new Uint8Array(data),
          })
        },
        () => {},
      ),
    )
    toClient.push(inbox)
    clients.push(c)
    reps.push(blankMeasure())
    await c.boot(wall)
  }

  const deliver = (): void => {
    for (let i = 0; i < clients.length; i++) {
      const c = clients[i]
      while (c.toHub.length && c.toHub[0].at <= wall) {
        const { data } = c.toHub.shift()!
        if (typeof data === 'string' && measuring) {
          const msg = decodeClientMsg(data)
          if (msg.t === 'input') {
            reps[i].frames++
            if (msg.tick <= hub.world.tick) {
              reps[i].lateFrames++
              reps[i].lateSum += hub.world.tick - msg.tick + 1
            }
          }
        }
        conns[i].message(data)
      }
      const inbox = toClient[i]
      while (inbox.length && inbox[0].at <= wall) {
        c.receive(wall, inbox.shift()!.data)
      }
    }
  }

  const stepFrame = (): void => {
    wall += MS
    deliver()
    for (const c of clients) c.frame(wall)
    deliver()
    hub.pump(wall)
  }

  const measure = (frames: number, inputs: (c: LagClient, i: number) => void): Measure[] => {
    for (const c of clients) {
      c.predictor.corrections = 0
      c.predictor.pawnCorrections = 0
      c.predictor.corrPosSum = 0
      c.predictor.corrPosMax = 0
      c.opLate = 0
      c.countingLateOps = true
    }
    for (let i = 0; i < reps.length; i++) reps[i] = blankMeasure()
    measuring = true
    for (let f = 0; f < frames; f++) {
      clients.forEach((c, i) => inputs(c, i))
      stepFrame()
    }
    for (let i = 0; i < clients.length; i++) {
      const p = clients[i].predictor
      reps[i].corrections = p.corrections
      reps[i].opLate = clients[i].opLate
      reps[i].corrPosMax = p.corrPosMax
      reps[i].corrPosMean = p.pawnCorrections > 0 ? p.corrPosSum / p.pawnCorrections : 0
    }
    return reps
  }

  return { hub, clients, stepFrame, measure, wallNow: () => wall }
}

/** Walking + continuous mouse-look — the input shape that exposed the bug
 *  (it changes every tick, so any timing slip diverges the prediction). */
const walkAndLook = (c: LagClient): void => {
  c.setInput({ move: [0, 0, 1], yaw: (c.world.tick * 0.02) % (Math.PI * 2) })
}

describe('adaptive run-ahead over real latency (protocol v9)', () => {
  it('a LAN client is byte-for-byte the v8 timeline — run-ahead pinned at the floor, zero corrections', async () => {
    const { hub, clients, stepFrame, measure } = await boot([{ rtt: 0 }])
    for (let i = 0; i < GRACE_FRAMES; i++) stepFrame()
    expect(clients[0].welcomed).toBe(true)
    const [rep] = measure(MEASURE_FRAMES, walkAndLook)
    expect(rep.frames).toBeGreaterThan(400)
    expect(rep.lateFrames, 'zero-RTT inputs all on time').toBe(0)
    expect(rep.corrections, 'loopback prediction stays exact — the pinned v8 behavior').toBe(0)
    expect(rep.opLate).toBe(0)
    expect(clients[0].runAhead!.ra, 'no latency → the controller never leaves the floor').toBe(RUN_AHEAD_TICKS)
    hub.stop()
  })

  it('120 ms RTT: inputs stay early, prediction stays exact, ops stay tick-exact (pre-fix: 147 corrections/10 s)', async () => {
    const { hub, clients, stepFrame, measure, wallNow } = await boot([{ rtt: 120 }])
    for (let i = 0; i < GRACE_FRAMES; i++) {
      // Op traffic through convergence AND measurement — a real match has a
      // constant op stream, and the margin loop needs reports to act on.
      if (i % 60 === 0) clients[0].send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [30 + i, 1, 30], rot: [0, 0, 0, 1] })
      stepFrame()
    }
    let f = 0
    const [rep] = measure(MEASURE_FRAMES, (c) => {
      walkAndLook(c)
      if (f++ % 60 === 0) c.send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [60 + f, 1, 30], rot: [0, 0, 0, 1] })
    })
    expect(rep.frames).toBeGreaterThan(400)
    expect(rep.lateFrames, 'every input frame arrives before its tick').toBe(0)
    expect(rep.corrections, 'prediction reconciles exactly at 120 ms').toBe(0)
    expect(rep.opLate, 'the widened op margin keeps ops future').toBe(0)
    expect(clients[0].runAhead!.ra, 'run-ahead climbed past the LAN floor').toBeGreaterThan(RUN_AHEAD_TICKS)
    hub.stop()
  })

  it('200 ms ± 40 jitter: corrections stay rare and bounded (pre-fix: ~198/10 s — every snapshot)', async () => {
    const { hub, clients, stepFrame, measure, wallNow } = await boot([{ rtt: 200, jitter: 40, seed: 7 }])
    for (let i = 0; i < GRACE_FRAMES; i++) {
      if (i % 60 === 0) clients[0].send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [30 + i, 1, 30], rot: [0, 0, 0, 1] })
      stepFrame()
    }
    let f = 0
    const [rep] = measure(MEASURE_FRAMES, (c) => {
      walkAndLook(c)
      if (f++ % 60 === 0) c.send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [60 + f, 1, 30], rot: [0, 0, 0, 1] })
    })
    expect(rep.frames).toBeGreaterThan(400)
    // Jitter spikes may cost the odd frame/correction; an ORDER less than
    // the pre-fix stream is the invariant. Late frames under 2 %.
    expect(rep.lateFrames, 'late inputs stay exceptional under jitter').toBeLessThan(rep.frames * 0.02)
    expect(rep.corrections, 'corrections are rare events, not a stream').toBeLessThanOrEqual(8)
    expect(rep.opLate, 'late ops stay exceptional').toBeLessThanOrEqual(2)
    hub.stop()
  })

  it('a LAN player and a distant player share a match — neither breaks the other', async () => {
    const { hub, clients, stepFrame, measure, wallNow } = await boot([{ rtt: 0 }, { rtt: 200 }])
    for (let i = 0; i < GRACE_FRAMES; i++) {
      if (i % 60 === 0) clients[0].send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [30 + i, 1, 30], rot: [0, 0, 0, 1] })
      stepFrame()
    }
    let f = 0
    const reps = measure(MEASURE_FRAMES, (c, i) => {
      // Both walk and look; the LAN client also keeps the op lane busy.
      c.setInput({ move: [i === 0 ? 0.3 : -0.3, 0, 1], yaw: (c.world.tick * 0.02) % (Math.PI * 2) })
      if (i === 0 && f++ % 60 === 0) c.send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [60 + f, 1, 30], rot: [0, 0, 0, 1] })
    })
    // The distant client's presence widens the SHARED op margin — that must
    // never make the LAN client late or noisy.
    expect(reps[0].lateFrames, 'LAN inputs still on time').toBe(0)
    expect(reps[0].corrections, 'LAN prediction still exact').toBe(0)
    expect(reps[0].opLate, 'LAN ops still on time (more margin = more slack)').toBe(0)
    expect(clients[0].runAhead!.ra, 'LAN run-ahead still at the floor').toBe(RUN_AHEAD_TICKS)
    // And the distant client actually got what v9 promises.
    expect(reps[1].lateFrames, 'distant inputs on time').toBe(0)
    expect(reps[1].corrections, 'distant prediction exact').toBe(0)
    expect(reps[1].opLate, 'distant ops on time — the margin loop did its job').toBe(0)
    hub.stop()
  })
})

/**
 * THE CONTACT LANE, over a real-shaped connection (ADR 0031).
 *
 * The suite above never runs the one combination that matters for it. Tests
 * 1–3 are SINGLE-client, and the hub arms the 60 Hz pawn stream only when
 * `clients.size > 1` — so the contact lane is inert in all three. Test 4
 * has two clients but a clean pipe (no jitter). The lane therefore shipped
 * the day after v9's latency validation without ever crossing it, and its
 * own ADR closes by admitting the gap: "the contact lane's bandwidth on a
 * weak link is also unmeasured; `pawnRate` is the dial if it hurts."
 *
 * These two tests cross it. Both run the same seeded pipe so the A/B is
 * honest — the only difference is the dial.
 *
 *   NET_PROBE=1 npx vitest run -c site/vitest.config.ts test/net-latency.test.ts
 *
 * prints the measured row rather than only asserting on it.
 */
describe('the contact lane over a real-shaped connection (ADR 0031)', () => {
  /** 150 ms ± 30 — a plausible cross-country pair, inside the run-ahead cap
   *  and well inside the 200 ms the suite above already covers solo. */
  const RTT = 150
  const JIT = 30

  const twoPlayers = async (pawnRate?: number | false): Promise<Measure[]> => {
    const { hub, clients, stepFrame, measure, wallNow } = await boot(
      [
        { rtt: RTT, jitter: JIT, seed: 11 },
        { rtt: RTT, jitter: JIT, seed: 23 },
      ],
      pawnRate === undefined ? {} : { pawnRate },
    )
    for (let i = 0; i < GRACE_FRAMES; i++) {
      if (i % 60 === 0)
        clients[0].send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [30 + i, 1, 30], rot: [0, 0, 0, 1] })
      stepFrame()
    }
    let f = 0
    // Both walk and look continuously, drifting apart so each is a moving
    // body in the other's interest disc — which is exactly what the contact
    // lane exists to stream.
    const reps = measure(MEASURE_FRAMES, (c, i) => {
      c.setInput({ move: [i === 0 ? 0.3 : -0.3, 0, 1], yaw: (c.world.tick * 0.02) % (Math.PI * 2) })
      if (i === 0 && f++ % 60 === 0)
        c.send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [60 + f, 1, 30], rot: [0, 0, 0, 1] })
    })
    const copy = reps.map((r) => ({ ...r }))
    hub.stop()
    return copy
  }

  const kib = (m: Measure): number => m.bytesDown / 1024 / (MEASURE_FRAMES / 60)

  it('two players at 150 ms ± 30: prediction holds and the warps stay small', async () => {
    const reps = await twoPlayers()
    if (process.env.NET_PROBE)
      for (const [i, r] of reps.entries())
        process.stdout.write(
          `\n[probe] lane-on  client ${i}: ${r.corrections} corr · ` +
            `mean ${(r.corrPosMean * 100).toFixed(1)} cm · max ${(r.corrPosMax * 100).toFixed(1)} cm · ` +
            `${r.lateFrames}/${r.frames} late (${r.lateSum} ticks) · ${kib(r).toFixed(1)} KiB/s\n`,
        )
    for (const [i, r] of reps.entries()) {
      expect(r.frames, `client ${i} sent input`).toBeGreaterThan(400)
      expect(r.lateFrames, `client ${i}: late inputs stay exceptional`).toBeLessThan(r.frames * 0.02)
      // The feel bound, not just the count: a correction the player SEES is
      // a warp of several cm. Rare small ones are the design working.
      expect(r.corrPosMax, `client ${i}: no single warp past 25 cm`).toBeLessThan(0.25)
      expect(r.corrections, `client ${i}: corrections are events, not a stream`).toBeLessThanOrEqual(20)
    }
  })

  it('the contact lane costs bandwidth, and the cost is bounded', async () => {
    const on = await twoPlayers()
    const off = await twoPlayers(false)
    const ratio = kib(on[0]) / Math.max(kib(off[0]), 0.001)
    if (process.env.NET_PROBE)
      process.stdout.write(
        `\n[probe] pawnRate on  ${kib(on[0]).toFixed(1)} KiB/s · off ${kib(off[0]).toFixed(1)} KiB/s` +
          ` · ×${ratio.toFixed(2)}\n`,
      )
    // The lane triples the send rate for OTHER players' pawns only, so with
    // two players it must cost more than nothing and far less than 3× the
    // whole state lane (which also carries the world at 20 Hz).
    expect(kib(off[0]), 'the 20 Hz baseline is non-trivial').toBeGreaterThan(0)
    expect(ratio, 'the lane is actually doing something').toBeGreaterThan(1.05)
    expect(ratio, 'a weak link pays a bounded multiple, not an unbounded one').toBeLessThan(3)
    // And the dial must not buy its bandwidth back by breaking prediction.
    expect(off[0].corrections, 'pawnRate:false stays predictable too').toBeLessThanOrEqual(20)
  })

  /**
   * THE PLAYOUT BUFFER MUST OUTRUN THE RUN-AHEAD.
   *
   * `JitterBuffer.push` measures `delay = localTick - pkt.tick`, and localTick
   * is `clock.est + runAhead.ra` — so its "delay" is dominated by the
   * run-ahead, not by jitter. A cap below RUN_AHEAD_MAX_TICKS therefore
   * saturates: `delay >= playoutTicks` on every packet, the fast attack pins
   * the buffer, and `drain` releases each packet the tick it lands. The
   * smoothing is gone with no other symptom — the INPUT lane still reads zero
   * corrections and zero late frames, because it is fine. What a player sees
   * is a remote pawn stepping raw arrival jitter, and only the observer whose
   * own RTT pushed `ra` up sees it.
   *
   * Measured before the fix: 180 ms gave ra 19 against a playout pinned at 18,
   * and everything above stayed pinned.
   */
  it('the playout buffer keeps headroom over the run-ahead at every covered RTT', async () => {
    for (const rtt of [60, 120, 220, 260]) {
      const { hub, clients, stepFrame } = await boot([
        { rtt, jitter: Math.round(rtt / 5), seed: 11 },
        { rtt, jitter: Math.round(rtt / 5), seed: 23 },
      ])
      for (let i = 0; i < GRACE_FRAMES + MEASURE_FRAMES; i++) {
        for (const c of clients) walkAndLook(c)
        stepFrame()
      }
      const ra = clients[0].runAhead!.ra
      const playout = clients[0].jitter.playoutTicks
      expect(playout, `${rtt} ms: buffer saturated by the run-ahead (ra ${ra})`).toBeGreaterThan(ra)
      hub.stop()
    }
  })
})

/**
 * THE CLIFF SWEEP — opt-in, because it is a diagnostic instrument rather
 * than an invariant.
 *
 *   NET_SWEEP=1 npx vitest run -c site/vitest.config.ts test/net-latency.test.ts
 *
 * ADR 0030 caps the run-ahead at RUN_AHEAD_MAX_TICKS (20 ≈ 280 ms) and says
 * plainly that past the cap the client lives with late inputs rather than
 * making the whole match pay. That is a DESIGN boundary, not a bug — but
 * nothing in the repo shows where it actually lands, so a player reporting
 * lag cannot be told whether they are inside the envelope or outside it.
 * This prints the envelope.
 *
 * Read the table as: lateFrames climbing off zero is the input lane losing
 * the race; corrPos mean/max is what that costs the player in centimetres.
 */
describe.skipIf(!process.env.NET_SWEEP)('the cliff, swept (opt-in diagnostic)', () => {
  it('finds where two players stop being covered', async () => {
    const out = (s: string): void => void process.stdout.write(`${s}\n`)
    out('')
    out('| RTT ms | jitter | late/frames | late ticks | corr | mean cm | max cm | KiB/s | ahead | playout |')
    out('|---|---|---|---|---|---|---|---|---|---|')
    // `NET_SWEEP_RTT=280,300,320` narrows the search once the table shows
    // roughly where the edge is; jitter defaults to a fifth of the RTT.
    const points: Array<[number, number]> = process.env.NET_SWEEP_RTT
      ? process.env.NET_SWEEP_RTT.split(',').map((s) => [Number(s), Math.round(Number(s) / 5)])
      : [[0, 0], [60, 10], [120, 20], [200, 40], [280, 40], [400, 60], [600, 80]]
    for (const [rtt, jit] of points) {
      const { hub, clients, stepFrame, measure, wallNow } = await boot([
        { rtt, jitter: jit, seed: 11 },
        { rtt, jitter: jit, seed: 23 },
      ])
      for (let i = 0; i < GRACE_FRAMES; i++) {
        if (i % 60 === 0)
          clients[0].send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [30 + i, 1, 30], rot: [0, 0, 0, 1] })
        stepFrame()
      }
      let f = 0
      const reps = measure(MEASURE_FRAMES, (c, i) => {
        c.setInput({ move: [i === 0 ? 0.3 : -0.3, 0, 1], yaw: (c.world.tick * 0.02) % (Math.PI * 2) })
        if (i === 0 && f++ % 60 === 0)
          c.send(wallNow(), { t: 'reqSpawn', def: 'crate', pos: [60 + f, 1, 30], rot: [0, 0, 0, 1] })
      })
      const r = reps[0]
      const ahead = clients[0].runAhead!.ra
      out(
        `| ${String(rtt).padStart(6)} | ${String(jit).padStart(6)} | ` +
          `${String(r.lateFrames).padStart(5)}/${String(r.frames).padEnd(5)} | ` +
          `${String(r.lateSum).padStart(10)} | ${String(r.corrections).padStart(4)} | ` +
          `${(r.corrPosMean * 100).toFixed(1).padStart(7)} | ${(r.corrPosMax * 100).toFixed(1).padStart(6)} | ` +
          `${(r.bytesDown / 1024 / (MEASURE_FRAMES / 60)).toFixed(1).padStart(5)} | ` +
          `${ahead.toFixed(1).padStart(5)} | ${String(clients[0].jitter.playoutTicks).padStart(7)} |`,
      )
      hub.stop()
    }
    out('two players, both walking + looking, over 10 measured seconds each')
  }, 600_000)
})
