import { describe, expect, it } from 'vitest'
import { Registry, SimWorld, neutralInput, type InputFrame } from '@schizo/engine'
import {
  JitterBuffer,
  NetDriver,
  ENGINE_VERSION,
  PROTOCOL_VERSION,
  decodeServerMsg,
  decodeStatePacket,
  encodeMsg,
  type ClientMsg,
} from '@schizo/engine/net'
import { createHub, type Hub, type HubConnection } from '@schizo/server'
import { Predictor } from '@schizo/client/net/predict'
import { ClockEstimator } from '../../packages/client/src/net/clock'
import { RunAhead } from '../../packages/client/src/net/runahead'
import { defs } from '../manifest.sim'

/**
 * CLOSE QUARTERS — the scenario every continuity test skipped, which is the
 * production DEFAULT: the spawn ring seats six players within 7 m of each
 * other, both moving, watching each other, on a real-shaped connection.
 *
 * The pre-existing coverage had exactly one axis each: continuity was
 * measured loopback with the watcher standing still (predict-online's yank
 * detector); latency was measured on the engine's FIXTURE pawn — a single
 * capsule with no doll and no streamPuppet, so the remote-playback machinery
 * this file exercises never even ran under the lag pipe.
 *
 * And none of it modeled LOSS. The transport is a TCP WebSocket: a lost
 * frame is not a missing packet, it is a retransmit STALL followed by a
 * burst — the queue holds behind the loss (head-of-line), then delivers
 * everything at once. The pipe here models that honestly: a "lost" message
 * pays an RTO on top of its delay, and the FIFO holds everything queued
 * behind it (deliver() only ever inspects the head).
 *
 * What a stall+burst does to remote playback is the thing to measure: the
 * watched pawn freezes for the stall, then lurches through the burst. On a
 * walking player that reads as constant twitching — and it is per-observer
 * (their wifi, their buffer) and intermittent (their loss pattern), which is
 * the shape of the live report this file chases.
 *
 *   NET_CQ=1 npx vitest run -c site/vitest.config.ts test/close-quarters.test.ts
 *
 * prints the sweep table (per-observer stutter metrics across rtt/jitter/loss).
 */

const MS = 1000 / 60
const DT_S = 1 / 60
const GRACE_FRAMES = 300
const MEASURE_FRAMES = 600
/** TCP retransmit cost for a "lost" segment — conservative for a LAN-to-ISP
 *  path; real RTOs run 200 ms+. The point is the stall+burst shape, not the
 *  exact figure. */
const RTO_MS = 150

const registry = (): Registry => {
  const r = new Registry()
  for (const [name, def] of Object.entries(defs)) r.register(name, def)
  return r
}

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

/** One lag-piped client running session.ts's netcode headlessly, with the
 *  live defs (the 14-part pawn, streamPuppet, the real doll). */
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
    private lossPct = 0,
  ) {}

  /** One-way delay. A "lost" segment is a TCP retransmit: it pays the RTO,
   *  and the FIFO holds everything behind it — the head-of-line block falls
   *  out of deliver() inspecting only index 0. */
  delay(): number {
    let d = this.owMs + (this.rand ? this.rand() * this.jitterMs : 0)
    if (this.rand && this.lossPct > 0 && this.rand() * 100 < this.lossPct) d += RTO_MS
    return d
  }

  async boot(now: number): Promise<void> {
    this.world = await SimWorld.create({ registry: registry() })
    this.driver = new NetDriver(this.world)
    this.helloSentMs = now
    this.send(now, { t: 'hello', version: PROTOCOL_VERSION, engine: ENGINE_VERSION, world: 'test' })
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
        this.burstTainted = true
        this.jitter.taint(this.world.tick + 120) // the buffer goes blind across the join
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

interface Spec {
  rtt: number
  jitter?: number
  loss?: number
  seed?: number
}

async function boot(specs: Spec[]): Promise<{
  hub: Hub
  clients: LagClient[]
  stepFrame: () => void
}> {
  const hub = await createHub({
    defs,
    pawnDef: 'pawn',
    worldHash: 'test',
    // The production default: everyone spawns within metres of each other.
    spawnPoint: (id) => [2.4 * (id - 1), 1.5, 0],
    bootstrap: (s) => {
      s.spawn('ground', [0, 0, 0], [0, 0, 0, 1], 0)
    },
    log: () => {},
  })
  const clients: LagClient[] = []
  const conns: HubConnection[] = []
  const toClient: Timed[][] = []
  let wall = 0

  for (const spec of specs) {
    const rand = spec.jitter || spec.loss ? lcg(spec.seed ?? 7) : null
    const c = new LagClient(spec.rtt / 2, rand, spec.jitter ?? 0, spec.loss ?? 0)
    const inbox: Timed[] = []
    conns.push(
      hub.connection(
        (data) =>
          inbox.push({
            at: wall + c.delay(),
            data: typeof data === 'string' ? data : new Uint8Array(data),
          }),
        () => {},
      ),
    )
    toClient.push(inbox)
    clients.push(c)
    await c.boot(wall)
  }

  const deliver = (): void => {
    for (let i = 0; i < clients.length; i++) {
      const c = clients[i]
      while (c.toHub.length && c.toHub[0].at <= wall) conns[i].message(c.toHub.shift()!.data)
      const inbox = toClient[i]
      while (inbox.length && inbox[0].at <= wall) c.receive(wall, inbox.shift()!.data)
    }
  }

  const stepFrame = (): void => {
    wall += MS
    deliver()
    for (const c of clients) c.frame(wall)
    deliver()
    hub.pump(wall)
  }

  return { hub, clients, stepFrame }
}

/** What one observer measures about the OTHER player's capsule, per frame.
 *  This is the drawn root — the rig re-poses the whole biped from it, so its
 *  continuity IS what the player sees. */
interface Watch {
  steps: number[]
  playoutMin: number
  playoutMax: number
}

const measureWatch = (
  clients: LagClient[],
  stepFrame: () => void,
  frames: number,
  drive: (c: LagClient, i: number, f: number) => void,
): Watch[] => {
  const w: Watch[] = clients.map((c) => ({
    steps: [],
    playoutMin: c.jitter.playoutTicks,
    playoutMax: c.jitter.playoutTicks,
  }))
  const prev: Array<[number, number, number] | null> = clients.map(() => null)
  for (let f = 0; f < frames; f++) {
    clients.forEach((c, i) => drive(c, i, f))
    stepFrame()
    for (let i = 0; i < clients.length; i++) {
      const me = clients[i]
      const other = clients[1 - i]
      const ent = me.world.entities.get(other.pawnId)
      if (!ent) continue
      const rec = me.world.bodies.get(ent.partIds.values().next().value!)
      if (!rec) continue
      const t = rec.rb.translation()
      const p = prev[i]
      if (p) w[i].steps.push(Math.hypot(t.x - p[0], t.y - p[1], t.z - p[2]))
      prev[i] = [t.x, t.y, t.z]
      w[i].playoutMin = Math.min(w[i].playoutMin, me.jitter.playoutTicks)
      w[i].playoutMax = Math.max(w[i].playoutMax, me.jitter.playoutTicks)
    }
  }
  return w
}

/** Freeze→lurch events: the watched pawn stops for a frame, then covers
 *  several frames of motion at once — the stall+burst signature. Counted
 *  against the run's own median step so the metric tracks walking speed. */
const stutter = (steps: number[]): { events: number; median: number; max: number } => {
  const moving = steps.filter((s) => s > 0.0005).sort((a, b) => a - b)
  const median = moving[Math.floor(moving.length / 2)] ?? 0
  let events = 0
  let max = 0
  for (const s of steps) max = Math.max(max, s)
  if (median === 0) return { events: 0, median, max }
  for (let i = 0; i < steps.length - 3; i++) {
    if (steps[i] < median * 0.35) {
      for (let j = i + 1; j <= i + 3 && j < steps.length; j++) {
        if (steps[j] > median * 2.5) {
          events++
          i = j
          break
        }
      }
    }
  }
  return { events, median, max }
}

/** Both players orbit their spawn point — always moving, always turning,
 *  always within a few metres of each other. The production close-quarters
 *  state, and the input shape (yaw changing every tick) that exposes any
 *  timing slip. */
const orbit = (c: LagClient, i: number): void => {
  c.setInput({ move: [0.4, 0, 0.8], yaw: ((c.world.tick * 0.02 * (i === 0 ? 1 : -1)) % (Math.PI * 2)) })
}

const runScenario = async (spec: Omit<Spec, 'seed'>): Promise<Watch[]> => {
  const { hub, clients, stepFrame } = await boot([
    { ...spec, seed: 11 },
    { ...spec, seed: 23 },
  ])
  for (let i = 0; i < GRACE_FRAMES; i++) stepFrame()
  for (const c of clients) expect(c.welcomed).toBe(true)
  const w = measureWatch(clients, stepFrame, MEASURE_FRAMES, orbit)
  hub.stop()
  return w
}

describe.skipIf(!process.env.NET_CQ)('close quarters sweep (opt-in probe)', () => {
  it('prints per-observer playback continuity across rtt/jitter/loss', async () => {
    const out = (s: string): void => void process.stdout.write(`${s}\n`)
    out('')
    out('| RTT | jitter | loss% | obs | stutter ev | median cm | max cm | playout |')
    out('|---|---|---|---|---|---|---|---|')
    for (const spec of [
      { rtt: 0 },
      { rtt: 60, jitter: 12 },
      { rtt: 60, jitter: 12, loss: 2 },
      { rtt: 120, jitter: 25 },
      { rtt: 120, jitter: 25, loss: 2 },
      { rtt: 120, jitter: 25, loss: 5 },
    ]) {
      const w = await runScenario(spec)
      for (let i = 0; i < w.length; i++) {
        const s = stutter(w[i].steps)
        out(
          `| ${String(spec.rtt).padStart(3)} | ${String(spec.jitter ?? 0).padStart(6)} | ${String(spec.loss ?? 0).padStart(5)} | ${i}   | ` +
            `${String(s.events).padStart(10)} | ${(s.median * 100).toFixed(2).padStart(9)} | ${(s.max * 100).toFixed(1).padStart(6)} | ` +
            `${String(w[i].playoutMin).padStart(3)}–${String(w[i].playoutMax).padEnd(3)} |`,
        )
      }
    }
    out(`stall+burst events per 10 s of watching the other player walk · RTO ${RTO_MS} ms`)
  }, 600_000)
})

describe('remote playback in close quarters', () => {
  it('a clean connection plays the other player smoothly', async () => {
    const w = await runScenario({ rtt: 60, jitter: 12 })
    for (let i = 0; i < w.length; i++) {
      const s = stutter(w[i].steps)
      expect(s.median, `observer ${i} watched a moving pawn`).toBeGreaterThan(0.005)
      expect(s.events, `observer ${i}: no freeze-lurch cycles on a clean link`).toBeLessThanOrEqual(2)
    }
  })

  it('a lossy connection must not turn the other player into a strobe', async () => {
    // 2 % loss at the contact lane's 60 pkt/s is a retransmit stall roughly
    // every 0.8 s — an ordinary bad-wifi evening. The bound is the invariant:
    // stalls the buffer absorbs are fine, a freeze-lurch cycle per stall is
    // the live "constantly twitching" report.
    const w = await runScenario({ rtt: 120, jitter: 25, loss: 2 })
    for (let i = 0; i < w.length; i++) {
      const s = stutter(w[i].steps)
      expect(s.median, `observer ${i} watched a moving pawn`).toBeGreaterThan(0.005)
      expect(s.events, `observer ${i}: the buffer absorbs retransmit stalls`).toBeLessThanOrEqual(3)
    }
  })
})
