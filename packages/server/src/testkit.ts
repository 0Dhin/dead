import {
  SimWorld,
  neutralInput,
  type InputFrame,
  type Registry,
  type SpawnParams,
} from '@schizo/engine'
import {
  NetDriver,
  ENGINE_VERSION,
  PROTOCOL_VERSION,
  decodeServerMsg,
  decodeStatePacket,
  encodeMsg,
  type ClientMsg,
  type StatePacket,
} from '@schizo/engine/net'
import type { Hub, HubConnection } from './hub'

/**
 * In-memory client replica for tests and bots: the session's netcode
 * without the browser — no WebSocket, no jitter buffer (loopback delivery
 * is synchronous), no render. Drives the SAME hub code path a real client
 * does: hello door, welcome import, op scheduling at stamped ticks, input
 * frames up, snapshots down.
 *
 * Not exported from the package barrel — import '@schizo/server/testkit'
 * explicitly; production entries never pull it.
 */
export class Mirror {
  world: SimWorld
  driver: NetDriver
  clientId = 0
  pawnId = -1
  clockTick = 0
  /** Undelivered snapshots, applied as the mirror's sim reaches their tick. */
  pending: StatePacket[] = []
  private heldAnimSent = new Map<number, number>()
  /** Server error messages, incl. a hello refusal (welcomed stays false). */
  errors: string[] = []
  welcomed = false
  closed = false
  /** Parity tests turn this off: in zero-latency lockstep the op+input
   *  lanes alone must keep the worlds bit-identical. */
  applySnapshots = true

  private conn: HubConnection | null = null
  private input: InputFrame = neutralInput()
  private sendRaw: (m: ClientMsg) => void = () => {}

  private constructor(world: SimWorld) {
    this.world = world
    this.driver = new NetDriver(world)
  }

  static async connect(
    hub: Hub,
    registry: Registry,
    opts?: { params?: SpawnParams; world?: string },
  ): Promise<Mirror> {
    const world = await SimWorld.create({ registry })
    const m = new Mirror(world)
    const conn = hub.connection(
      (data) => m.onData(data),
      () => {
        m.closed = true
      },
    )
    m.conn = conn
    m.sendRaw = (msg) => conn.message(encodeMsg(msg))
    m.sendRaw({ t: 'hello', version: PROTOCOL_VERSION, engine: ENGINE_VERSION, params: opts?.params, world: opts?.world })
    return m
  }

  private onData(data: string | Uint8Array): void {
    if (typeof data !== 'string') {
      const pkt = decodeStatePacket(data)
      if (pkt) this.pending.push(pkt)
      return
    }
    const msg = decodeServerMsg(data)
    switch (msg.t) {
      case 'welcome': {
        this.welcomed = true
        this.clientId = msg.clientId
        this.pawnId = msg.pawnId
        this.clockTick = msg.clockTick
        this.world.reconfigure({
          localClient: msg.clientId,
          onLocalTake: (id) => this.sendRaw({ t: 'reqClaim', id }),
          onLocalRest: (id, parts, state, rng) => this.sendRaw({ t: 'reqRest', id, parts, state, rng }),
          onLocalSeatRequest: (id, seat) => this.sendRaw({ t: 'reqSeat', id, seat }),
          onLocalUnseat: () => this.sendRaw({ t: 'reqUnseat' }),
          onLocalGearRequest: (id, slot, item) => this.sendRaw({ t: 'reqGear', id, slot, item }),
          onLocalRagdoll: (o) => this.sendRaw({ t: 'reqRagdoll', ...o }),
          onLocalHitRequest: (req) => this.sendRaw({ t: 'reqHit', ...req }),
          onLocalDetach: (id, joint) => this.sendRaw({ t: 'reqDetach', id, joint }),
        })
        this.world.importState(msg.state)
        this.driver.clockTick = msg.clockTick
        for (const op of msg.ops) this.driver.scheduleOp(op)
        break
      }
      case 'op':
        this.driver.scheduleOp(msg.op)
        break
      case 'clock':
        this.clockTick = msg.clockTick
        break
      case 'error':
        this.errors.push(msg.message)
        break
      case 'join':
      case 'leave':
      case 'resync':
      case 'pong':
        break
    }
  }

  setInput(frame: Partial<InputFrame>): void {
    this.input = { ...neutralInput(), ...frame }
  }

  /** Advance N ticks: one input frame per tick up, due snapshots applied. */
  step(ticks = 1): void {
    for (let i = 0; i < ticks; i++) {
      this.world.setInput(this.clientId, this.input)
      this.sendRaw({ t: 'input', tick: this.world.tick + 1, frame: this.input })
      this.driver.clockTick = this.world.tick + 1
      this.driver.tryStep(1)
      // The held items' anim lane, as the real session sends it (v12).
      for (const ent of this.world.entities.values()) {
        if (ent.possessedBy !== null || this.world.effectiveHolder(ent) !== this.clientId) continue
        const key = ent.animFlags + ent.animAction * 0x10000 + ent.animActionSeq * 0x1000000
        if (this.heldAnimSent.get(ent.id) === key) continue
        this.heldAnimSent.set(ent.id, key)
        this.sendRaw({ t: 'heldAnim', id: ent.id, flags: ent.animFlags, action: ent.animAction, actionSeq: ent.animActionSeq })
      }
      if (this.applySnapshots) {
        const due = this.pending.filter((p) => p.tick <= this.world.tick)
        this.pending = this.pending.filter((p) => p.tick > this.world.tick)
        for (const pkt of due) {
          for (const e of pkt.entities) {
            if (e.entityId === this.pawnId) continue // no predictor here — own pawn is local truth
            this.world.applyEntityState(e.entityId, pkt.sender, e.parts, e.flags, e.aimPitch, e.state, e.action, e.actionSeq, e.tone, e.first)
          }
        }
      }
    }
  }

  send(msg: ClientMsg): void {
    this.sendRaw(msg)
  }

  /** The SOCKET dies — since protocol v12 the hub holds the seat for its
   *  resume grace rather than dropping at once. */
  disconnect(): void {
    this.conn?.closed()
  }

  /** A deliberate leave: `bye`, then the socket goes — the hub drops at once. */
  leave(): void {
    this.sendRaw({ t: 'bye' })
    this.conn?.closed()
  }
}
