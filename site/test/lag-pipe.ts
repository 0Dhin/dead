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
import { Predictor } from '@schizo/client/net/predict'
import { ClockEstimator } from '../../packages/client/src/net/clock'
import { RunAhead } from '../../packages/client/src/net/runahead'

/**
 * THE LAG PIPE's client half, shared by `net-latency.test.ts` (RTT + jitter,
 * the ADR 0030 envelope) and `close-quarters.test.ts` (plus TCP-shaped loss,
 * the remote-playback continuity suite). One copy, because the whole point
 * of this class is to be session.ts's netcode REPLAYED FAITHFULLY —
 * JitterBuffer, Predictor, ClockEstimator, RunAhead, the ping cadence, the
 * burst taints, in the session's exact per-tick order — and two hand-kept
 * copies of "faithful" diverge the first time session.ts moves.
 *
 * The pipe primitive is a message plus its due wall time; delivery is strict
 * FIFO per lane (a head with a later due time blocks what queued behind it),
 * which is what a real TCP websocket does too. A "lost" message therefore
 * pays an RTO on top of its delay and everything behind it waits — loss on
 * this transport is a stall + burst, never a gap.
 */

export interface Timed {
  at: number
  data: string | Uint8Array
}

/** Deterministic jitter/loss source — runs must be reproducible. */
export const lcg = (seed: number): (() => number) => {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0xffffffff
  }
}

const DT_S = 1 / 60

export class LagClient {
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
  private slowFrames = 0
  private input: InputFrame = neutralInput()

  constructor(
    private registryFn: () => Registry,
    private owMs: number,
    private rand: (() => number) | null = null,
    private jitterMs = 0,
    private lossPct = 0,
    private rtoMs = 150,
    /** Sent in the hello when set — the door's world-hash gate. */
    private worldHash?: string,
  ) {}

  /** One-way delay. A "lost" segment pays the RTO; the FIFO holds everything
   *  behind it (head-of-line — deliver loops only ever inspect index 0). */
  delay(): number {
    let d = this.owMs + (this.rand ? this.rand() * this.jitterMs : 0)
    if (this.rand && this.lossPct > 0 && this.rand() * 100 < this.lossPct) d += this.rtoMs
    return d
  }

  async boot(now: number): Promise<void> {
    this.world = await SimWorld.create({ registry: this.registryFn() })
    this.driver = new NetDriver(this.world)
    this.helloSentMs = now
    this.send(now, {
      t: 'hello',
      version: PROTOCOL_VERSION,
      engine: ENGINE_VERSION,
      ...(this.worldHash !== undefined ? { world: this.worldHash } : {}),
    })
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
        // session.ts: the join fast-forward taints lead window 1, and the
        // buffer goes blind across the same burst.
        this.burstTainted = true
        this.jitter.taint(this.world.tick + 120)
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
      // Transient stalls only — a chronically slow stepper keeps its
      // adaptation (session.ts's slowFrames guard, mirrored).
      if (this.slowFrames++ < 20) this.jitter.taint(this.world.tick + 60)
    } else {
      this.slowFrames = 0
    }
  }
}
