import { ByteReader, ByteWriter } from '../util/bytes'
import type { Q4, V3 } from '../math'
import type { SimWorld } from '../sim/world'

/**
 * The snapshot lane (v4 authoritative model): the SERVER broadcasts the
 * awake world every few ticks as binary packets (sender 0); clients replay
 * them through a jitter buffer so remote motion keeps its original cadence
 * regardless of network chaos. Late/duplicate/reordered packets are dropped
 * harmlessly by design — the lane works over lossy transports too.
 */

export const STATE_MSG = 0x53
/** Snapshot cadence in ticks (20 Hz at 60 Hz sim) — the server broadcasts
 *  the awake world every Nth tick; clients interpolate between. Also the
 *  client's input-send cadence companion is per-tick (see protocol). */
export const STATE_SEND_INTERVAL_TICKS = 3

export interface EntityStateMsg {
  entityId: number
  /** Base pose (AnimState) — render-only, see ctx.setAnim. */
  state: number
  /** Modifier bits (AnimFlags) — render-only. */
  flags: number
  /** One-shot action (AnimAction) + its trigger sequence — render-only,
   *  see ctx.triggerAnim. The rig plays the action when actionSeq changes. */
  action: number
  actionSeq: number
  /** Aim pitch (rad), quantized to a byte on the wire. */
  aimPitch: number
  /** Muscle tone as six packed unit lanes (math.ts) — render-only, see
   *  ctx.setTone. Three bytes; every lane 1 means "the rig owns the pose". */
  tone: number
  parts: Array<{ pos: V3; rot: Q4; linvel: V3; angvel: V3 }>
}

/** Aim pitch wire quantization: ±PITCH_MAX rad across a biased byte. */
const PITCH_MAX = 1.6
const encPitch = (p: number): number =>
  128 + Math.round((Math.max(-PITCH_MAX, Math.min(PITCH_MAX, p)) / PITCH_MAX) * 127)
const decPitch = (b: number): number => ((b - 128) / 127) * PITCH_MAX

/**
 * The state wire is DRIVEN by these ordered field tables — encode, decode, and
 * the message shape all iterate them, so a streamed value can never be added to
 * one side and missed on another (the drift the old 4-place hand-transcription
 * bred, and how a fully-dead `seq` field once rode every packet unnoticed).
 * Order IS the wire format: reordering or adding a field bumps PROTOCOL_VERSION.
 */
type ScalarField = 'state' | 'flags' | 'action' | 'actionSeq' | 'aimPitch' | 'tone'
/** A field owns its own width. Most are one byte; `tone` needs three, and
 *  giving every entry a writer/reader keeps that from becoming a special case
 *  the table no longer describes — the table stays the single source of the
 *  wire format, which is the whole point of it. */
interface FieldCodec {
  name: ScalarField
  w: (w: ByteWriter, v: number) => void
  r: (r: ByteReader) => number
}
const u8Field = (name: ScalarField): FieldCodec => ({
  name,
  w: (w, v) => w.u8(v),
  r: (r) => r.u8(),
})
const ENTITY_FIELDS: readonly FieldCodec[] = [
  u8Field('state'),
  u8Field('flags'),
  u8Field('action'),
  u8Field('actionSeq'),
  { name: 'aimPitch', w: (w, v) => w.u8(encPitch(v)), r: (r) => decPitch(r.u8()) }, // biased byte, not raw
  {
    // Six 4-bit tone lanes (math.ts packUnitLanes) — 24 bits, little-endian.
    name: 'tone',
    w: (w, v) => {
      w.u8(v & 0xff)
      w.u8((v >>> 8) & 0xff)
      w.u8((v >>> 16) & 0xff)
    },
    r: (r) => {
      const b0 = r.u8()
      const b1 = r.u8()
      const b2 = r.u8()
      return (b0 | (b1 << 8) | (b2 << 16)) >>> 0
    },
  },
]

type VecField = 'pos' | 'rot' | 'linvel' | 'angvel'

/**
 * Parts ride EXACT f32 — a deliberate retreat from v6's quantization
 * (protocol v7). The 16-bit/smallest-three codec passed every single-body
 * test (error bands sat far under the predictor's noise floors) and then
 * blew up live: a remote pawn's 13-part doll is a JOINTED, MOTORED assembly,
 * and re-seating its parts a few millimetres into constraint violation every
 * snapshot made the muscle motors pump energy into the joints — measured
 * error banks grew exponentially to 1e9 m over a session. Until a
 * joint-safe scheme exists (kinematic remote bodies, or assembly-relative
 * encoding — an ADR's worth of design), exact re-seat is the invariant the
 * replica's solver depends on. The bandwidth win was 2.3×; the game being
 * playable is worth more. predict-online's all-parts observer test now
 * guards this class.
 */
const PART_FIELDS: ReadonlyArray<{
  name: VecField
  size: number
}> = [
  { name: 'pos', size: 3 },
  { name: 'rot', size: 4 },
  { name: 'linvel', size: 3 },
  { name: 'angvel', size: 3 },
]

const writeScalars = (w: ByteWriter, e: EntityStateMsg): void => {
  for (const f of ENTITY_FIELDS) f.w(w, e[f.name])
}
const readScalars = (r: ByteReader): Record<ScalarField, number> => {
  const out = {} as Record<ScalarField, number>
  for (const f of ENTITY_FIELDS) out[f.name] = f.r(r)
  return out
}
const writePart = (w: ByteWriter, p: EntityStateMsg['parts'][number]): void => {
  for (const f of PART_FIELDS) {
    const v = p[f.name]
    for (let i = 0; i < f.size; i++) w.f32(v[i])
  }
}
const readPart = (r: ByteReader): EntityStateMsg['parts'][number] => {
  const part = {} as { pos: V3; rot: Q4; linvel: V3; angvel: V3 }
  for (const f of PART_FIELDS) {
    const v: number[] = []
    for (let i = 0; i < f.size; i++) v.push(r.f32())
    ;(part as unknown as Record<VecField, number[]>)[f.name] = v
  }
  return part
}

export interface StatePacket {
  sender: number
  tick: number
  entities: EntityStateMsg[]
}

export interface EncodeStateOptions {
  /** If set, only entities whose root body is within this sphere are encoded. */
  filter?: { center: V3; radius: number }
}

export function encodeStatePacket(
  sender: number,
  tick: number,
  world: SimWorld,
  opts?: EncodeStateOptions,
): Uint8Array | null {
  const owned = opts?.filter ? world.collectOwnedStates(opts.filter) : world.collectOwnedStates()
  const w = new ByteWriter(64 + owned.length * 64)
  w.u8(STATE_MSG)
  w.u16(sender)
  w.u32(tick)
  w.u16(owned.length)
  for (const e of owned) {
    w.u32(e.entityId)
    writeScalars(w, e)
    w.u8(e.parts.length)
    for (const p of e.parts) writePart(w, p)
  }
  return w.finish()
}

export function decodeStatePacket(bytes: Uint8Array): StatePacket | null {
  const r = new ByteReader(bytes)
  if (r.remaining < 9 || r.u8() !== STATE_MSG) return null
  const sender = r.u16()
  const tick = r.u32()
  const count = r.u16()
  const entities: EntityStateMsg[] = []
  for (let i = 0; i < count; i++) {
    const entityId = r.u32()
    const scalars = readScalars(r)
    const partCount = r.u8()
    const parts: EntityStateMsg['parts'] = []
    for (let p = 0; p < partCount; p++) parts.push(readPart(r))
    entities.push({ entityId, ...scalars, parts })
  }
  return { sender, tick, entities }
}

/**
 * Per-sender playout buffer. Packets are applied when the local sim reaches
 * `packetTick + playoutTicks`; the delay adapts to measured jitter (grows
 * fast, shrinks slowly) so remote motion replays smoothly at any ping.
 *
 * PLAYOUT_MAX bounds the adaptation: the measured "delay" conflates network
 * jitter with the SENDER's own sim debt (a behind sender stamps stale ticks),
 * and the old 60-tick cap meant one bad stretch could pin remote entities a
 * FULL SECOND stale for half a minute (fast attack + slow decay) — the
 * "things happen later than they actually happen" session rot. 300 ms is
 * enough smoothing for real jitter; past it, choppy-but-current beats
 * smooth-but-ancient. Decay runs at half the gap per adapt window (~2 s at
 * 20 Hz) so recovery from a spike takes seconds, not half a minute.
 */
const PLAYOUT_MAX = 18 // ticks (300 ms at 60 Hz)

export class JitterBuffer {
  playoutTicks = 4
  private packets = new Map<number, StatePacket>()
  private lastAppliedTick = -1
  private delaySamples: number[] = []

  push(pkt: StatePacket, localTick: number): void {
    if (pkt.tick <= this.lastAppliedTick) return // late — drop
    this.packets.set(pkt.tick, pkt)
    const delay = localTick - pkt.tick
    // Fast attack: a packet that would already be late grows the buffer now.
    if (delay >= this.playoutTicks) this.playoutTicks = Math.min(PLAYOUT_MAX, delay + 2)
    this.delaySamples.push(delay)
    if (this.delaySamples.length >= 40) this.adapt()
  }

  /** All packets due at or before localTick, in order. */
  drain(localTick: number): StatePacket[] {
    const due: StatePacket[] = []
    for (const [tick, pkt] of this.packets) {
      if (tick + this.playoutTicks <= localTick) {
        due.push(pkt)
        this.packets.delete(tick)
      }
    }
    due.sort((a, b) => a.tick - b.tick)
    if (due.length > 0) this.lastAppliedTick = due[due.length - 1].tick
    return due
  }

  private adapt(): void {
    const sorted = [...this.delaySamples].sort((a, b) => a - b)
    this.delaySamples.length = 0
    const p95 = sorted[Math.floor(sorted.length * 0.95)]
    const target = Math.min(PLAYOUT_MAX, Math.max(2, p95 + 2))
    if (target >= this.playoutTicks) {
      this.playoutTicks = target
    } else {
      // Shrink half the gap per window — a spike recovers in a few seconds
      // without oscillating (the old quarter-gap took ~half a minute from cap).
      this.playoutTicks = Math.max(
        target,
        this.playoutTicks - Math.max(1, Math.ceil((this.playoutTicks - target) / 2)),
      )
    }
  }
}
