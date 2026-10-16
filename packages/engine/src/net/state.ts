import { ByteReader, ByteWriter } from '../util/bytes'
import { RUN_AHEAD_MAX_TICKS } from './protocol'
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
/** The CONTACT lane's cadence (ADR 0031): other players' pawns and possessed
 *  vehicles — the bodies you stand beside, shove, and dodge — stream every
 *  tick, not every third. The stream puppet interpolates over the ACTUAL
 *  sample gap (deriveRemoteState reads track tick spans), so a faster
 *  cadence shortens remote-player latency by ~2 ticks and removes most of
 *  the interpolation window for free. Same wire format, hub-chosen cadence;
 *  the horde and the world stay on the 20 Hz lane — pawns are few, hordes
 *  are not. HubConfig.pawnRate tunes or disables it. */
export const PAWN_SEND_INTERVAL_TICKS = 1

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
  /** Index of the entity part `parts[0]` is (v12). The parts in front of it
   *  are FIXED — they cannot move, so the receiver's own copy is the truth
   *  and SimWorld.applyEntityState fills them from it. Omitted means 0. */
  first?: number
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
  // Two bytes (protocol 11): the byte ran out at bit 7, and bits 8–10 — the
  // flashlight latch and the hang's reach — were being truncated off the wire.
  { name: 'flags', w: (w, v) => w.u16(v & 0xffff), r: (r) => r.u16() },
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

/**
 * THE QUANTIZED SINGLE PART (protocol v8, ADR 0028). The v6 lesson stands —
 * a jointed, motored multi-part assembly must ride exact f32 (see the
 * post-mortem above) — but the hibernating horde's dominant wire case is ONE
 * streamed part, the walking capsule, which sits in no joint: re-seating it a
 * centimetre off can pump nothing. A per-entity encoding byte tags it (see
 * "how the tag rides" below), so `exact` remains the format for every
 * multi-part list and the common case drops from 67 to ~32 B.
 *
 * Domain guards keep it honest, falling back to exact rather than clamping:
 * positions must fit the ±327 m u16 grid, velocities the ±8 m/s u8 grid. The
 * hub also excludes each client's OWN pawn (the predictor reconciles against
 * its snapshot — quantizing that is a permanent centimetre rubber-band).
 *
 * HOW THE TAG RIDES, and the bug that decided it: the first cut stole the
 * high BIT of the part-count byte. The shipped world has entities with 153,
 * 111 and 34 parts (scenery assemblies) — 153 is 0b10011001, bit 7 already
 * set — so every decoder read that entity as "one quantized part", ran off
 * the end of the packet, and threw. One such entity killed the whole
 * snapshot lane for every client: no movement, no creatures, no hit
 * feedback, while ops (join/spawn) still worked. So the count is now a u16
 * carrying NOTHING but the count, and the encoding is its own byte, written
 * only where it can apply (a lone part). Sizes: 14 B entity header, +1 for
 * the encoding byte on single-part entities, 52 B per exact part, 11-17 B
 * for a quantized one. Widening the count also closes the LATENT half of
 * the same bug: a >255-part entity silently wrapped its u8 before any of
 * this, corrupting the stream the same way.
 */
/** Encoding byte, written only when an entity streams exactly one part. */
const ENC_EXACT = 0
const ENC_QUANT = 1
/** 1 cm grid, ±327.67 m — covers this kit's bounded worlds; outside → exact. */
const QPOS_SCALE = 100
const QPOS_MAX = 320
/** 1/16 m/s grid, ±7.9 m/s — a walking/falling capsule; outside → exact. */
const QVEL_SCALE = 16
const QVEL_MAX = 7.9
/** Smallest-three rotation: 2-bit largest index + 3 × 10-bit components. */
const QROT_COMP = 511 / Math.SQRT1_2

type WirePart = EntityStateMsg['parts'][number]

const quantizable = (p: WirePart): boolean => {
  for (let i = 0; i < 3; i++) {
    if (Math.abs(p.pos[i]) > QPOS_MAX) return false
    if (Math.abs(p.linvel[i]) > QVEL_MAX) return false
    if (Math.abs(p.angvel[i]) > QVEL_MAX) return false
  }
  return true
}

const writeQuantPart = (w: ByteWriter, p: WirePart): void => {
  for (let i = 0; i < 3; i++) w.u16(Math.round(p.pos[i] * QPOS_SCALE) + 32768)
  // Smallest-three: flip so the largest component is positive, send the rest.
  let big = 0
  for (let i = 1; i < 4; i++) if (Math.abs(p.rot[i]) > Math.abs(p.rot[big])) big = i
  const s = p.rot[big] < 0 ? -1 : 1
  let word = big
  let shift = 2
  for (let i = 0; i < 4; i++) {
    if (i === big) continue
    const q = Math.max(0, Math.min(1023, Math.round(s * p.rot[i] * QROT_COMP) + 512))
    word |= q << shift
    shift += 10
  }
  w.u32(word >>> 0)
  const hasLin = p.linvel[0] !== 0 || p.linvel[1] !== 0 || p.linvel[2] !== 0
  const hasAng = p.angvel[0] !== 0 || p.angvel[1] !== 0 || p.angvel[2] !== 0
  w.u8((hasLin ? 1 : 0) | (hasAng ? 2 : 0))
  if (hasLin) for (let i = 0; i < 3; i++) w.u8(Math.round(p.linvel[i] * QVEL_SCALE) + 128)
  if (hasAng) for (let i = 0; i < 3; i++) w.u8(Math.round(p.angvel[i] * QVEL_SCALE) + 128)
}

const readQuantPart = (r: ByteReader): WirePart => {
  const pos: V3 = [0, 0, 0]
  for (let i = 0; i < 3; i++) pos[i] = (r.u16() - 32768) / QPOS_SCALE
  const word = r.u32()
  const big = word & 3
  const rot: Q4 = [0, 0, 0, 0]
  let shift = 2
  let sumSq = 0
  for (let i = 0; i < 4; i++) {
    if (i === big) continue
    const q = (((word >>> shift) & 1023) - 512) / QROT_COMP
    rot[i] = q
    sumSq += q * q
    shift += 10
  }
  rot[big] = Math.sqrt(Math.max(0, 1 - sumSq))
  const flags = r.u8()
  const linvel: V3 = [0, 0, 0]
  const angvel: V3 = [0, 0, 0]
  if ((flags & 1) !== 0) for (let i = 0; i < 3; i++) linvel[i] = (r.u8() - 128) / QVEL_SCALE
  if ((flags & 2) !== 0) for (let i = 0; i < 3; i++) angvel[i] = (r.u8() - 128) / QVEL_SCALE
  return { pos, rot, linvel, angvel }
}

/**
 * Encode a PRE-COLLECTED entity list — the per-client half of ADR 0028's
 * "collect once, encode per client": the hub filters one `collectOwnedStates`
 * result per client and encodes each client's bytes here. `exactIds` opts an
 * entity out of single-part quantization (the receiving client's own pawn).
 */
export function encodeStatePacketFor(
  sender: number,
  tick: number,
  entities: readonly EntityStateMsg[],
  exactIds?: ReadonlySet<number>,
): Uint8Array | null {
  const w = new ByteWriter(64 + entities.length * 64)
  w.u8(STATE_MSG)
  w.u16(sender)
  w.u32(tick)
  w.u16(entities.length)
  for (const e of entities) {
    w.u32(e.entityId)
    writeScalars(w, e)
    w.u16(e.first ?? 0)
    w.u16(e.parts.length)
    if (e.parts.length === 1) {
      const quant = exactIds?.has(e.entityId) !== true && quantizable(e.parts[0])
      w.u8(quant ? ENC_QUANT : ENC_EXACT)
      if (quant) writeQuantPart(w, e.parts[0])
      else writePart(w, e.parts[0])
    } else {
      for (const p of e.parts) writePart(w, p)
    }
  }
  return w.finish()
}

export function encodeStatePacket(sender: number, tick: number, world: SimWorld): Uint8Array | null {
  return encodeStatePacketFor(sender, tick, world.collectOwnedStates())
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
    const first = r.u16()
    const partCount = r.u16()
    const parts: EntityStateMsg['parts'] = []
    if (partCount === 1) {
      parts.push(r.u8() === ENC_QUANT ? readQuantPart(r) : readPart(r))
    } else {
      for (let p = 0; p < partCount; p++) parts.push(readPart(r))
    }
    entities.push(first > 0 ? { entityId, ...scalars, first, parts } : { entityId, ...scalars, parts })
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
 * "things happen later than they actually happen" session rot. Past the cap,
 * choppy-but-current beats smooth-but-ancient. Decay runs at ~1.5 ticks per
 * second of real time (adapt scales its step by the window's tick span), so
 * recovery from a spike takes seconds, not half a minute, on either lane.
 *
 * IT IS PAIRED WITH THE RUN-AHEAD CAP, and a fixed 18 was not. `delay` here
 * is `localTick - pkt.tick`, and localTick is `clock.est + runAhead.ra` — so
 * **delay is approximately the run-ahead itself**, not the jitter. Once v9's
 * adaptive run-ahead (ADR 0030) climbs past ~16, `delay >= playoutTicks`
 * holds on EVERY packet: the fast attack pins the buffer at its cap, `drain`
 * releases each packet the tick it lands, and the smoothing this class exists
 * for is silently gone. Measured on the lag pipe: at 180 ms RTT `ra` is 19
 * while playout saturates at 18, and past that the buffer is bypassed
 * entirely — with zero corrections and zero late frames, because the INPUT
 * lane is fine. What the player sees is a remote pawn stepping raw arrival
 * jitter: a repeated frame whenever nothing drains, a skipped one whenever
 * two packets land together. That is the "one player constantly twitching,
 * and only one observer sees it" report — it is per-observer because `ra`,
 * the buffer and the frame timing all are.
 *
 * ADR 0030 sized OP_STAMP_MARGIN_MAX (24) against RUN_AHEAD_MAX_TICKS (20)
 * for exactly this reason and called the caps "a PAIR". This one was left out
 * of that pairing.
 *
 * The headroom over the run-ahead is sized for a TCP RETRANSMIT, not just
 * jitter: a lost segment costs an RTO (~150-200 ms ≈ 9-12 ticks) on top of
 * the connection's own delay, and the buffer must be ALLOWED to hold that
 * much or every retransmit punches through as a freeze-lurch. +6 measured
 * exactly at the edge at 120 ms RTT with 2 % loss — spikes brushed the cap
 * and still strobed. Worst-case remote staleness at the cap is ~530 ms,
 * recovered at a tick per calm window; the old rot case was a 60-tick cap
 * held for half a minute, and this is neither.
 */
const PLAYOUT_MAX = RUN_AHEAD_MAX_TICKS + 12 // 32 ticks (~533 ms at 60 Hz)

export class JitterBuffer {
  playoutTicks = 4
  /** A big fast-attack fired — the buffer just absorbed a stall. Diagnostic
   *  data, not policy: the session's evidence lane logs it, tests don't. */
  onPin: ((from: number, to: number, delayTicks: number, pktTick: number) => void) | null = null
  private packets = new Map<number, StatePacket>()
  private lastAppliedTick = -1
  /** The adaptation window: a running max + count (only the max is ever
   *  read — see adapt's not-a-percentile note), plus the local tick the
   *  window opened at, so the stand-down can scale by the window's real
   *  DURATION rather than its packet count. */
  private windowMax = -1
  private windowCount = 0
  private windowStart = -1
  private taintUntil = -1

  /**
   * Blind the ADAPTATION until the given local tick — packets still queue and
   * drain normally. Called across the client's own catch-up bursts (the
   * welcome fast-forward, a resync, a stalled tab stepping its backlog):
   * the sim jumps ~24 ticks/frame past packets that were queued during the
   * stall, so their measured "delay" is OUR stall, not the network's. Unmuted
   * that pinned the buffer at its cap on EVERY page boot — measured live:
   * playout 4→32 in three fast-attacks during the first render, then a
   * minute of half-second-stale remotes on a 12 ms link. ADR 0030's rule,
   * applied to the lane it missed: self-inflicted bursts are not network
   * signal.
   */
  taint(untilLocalTick: number): void {
    if (untilLocalTick > this.taintUntil) this.taintUntil = untilLocalTick
    this.windowMax = -1
    this.windowCount = 0
    this.windowStart = -1
  }

  push(pkt: StatePacket, localTick: number): void {
    if (pkt.tick <= this.lastAppliedTick) return // late — drop
    this.packets.set(pkt.tick, pkt)
    if (localTick < this.taintUntil) return // self-stall backlog — not signal
    const delay = localTick - pkt.tick
    // Fast attack: a packet that would already be late grows the buffer now.
    if (delay >= this.playoutTicks) {
      const to = Math.min(PLAYOUT_MAX, delay + 2)
      // A big jump is a diagnosis, not noise — it names the stall the buffer
      // just absorbed. Emitted as DATA (the engine stays environment-blind);
      // the session installs the console lane, tests leave it unset.
      if (to - this.playoutTicks >= 4)
        this.onPin?.(this.playoutTicks, to, delay, pkt.tick)
      this.playoutTicks = to
    }
    if (this.windowStart < 0) this.windowStart = localTick
    if (delay > this.windowMax) this.windowMax = delay
    if (++this.windowCount >= 40) this.adapt(localTick)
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

  private adapt(localTick: number): void {
    // The WINDOW MAX, deliberately not a percentile. The transport is TCP:
    // a lost segment is a retransmit stall with everything queued behind it,
    // so real loss shows up as recurring spikes on 1-2 % of packets — BELOW
    // the 95th percentile this used to read. The p95 decay therefore forgot
    // each spike within a window and stood the buffer back down, and the
    // NEXT spike punched through raw: the watched pawn froze for the stall
    // and lurched through the burst, once per retransmit, indefinitely.
    // Measured on the close-quarters pipe at 2 % loss: 9-18 freeze-lurch
    // events per 10 s with steps up to 48 cm — the live "one player
    // constantly twitching, only one observer sees it" report (per-observer
    // because the loss, the buffer, and the frame timing all are). Against
    // the max, the buffer stands down only after a fully CALM window:
    // smooth-and-slightly-late beats yanked, which is this lane's stated
    // design preference.
    const target = Math.min(PLAYOUT_MAX, Math.max(2, this.windowMax + 2))
    if (target >= this.playoutTicks) {
      this.playoutTicks = target
    } else {
      // Stand down at ~1.5 ticks/s of REAL time, whatever the packet rate:
      // the window is counted in packets (40), so its duration is 0.67 s on
      // the 60 Hz contact lane but 2 s on the 20 Hz world lane — a flat
      // one-per-window decay took ~56 s to recover from the cap when only
      // the slow lane was flowing (review-caught). Scaling by the window's
      // tick span keeps the release small either way: shrink × packet-rate
      // ≈ one extra packet per adapt, which the puppet's same-tick branch
      // plays as briefly-faster motion, not a lurch — the old half-gap
      // shrink released a clump, which was itself a lurch.
      const windowTicks = Math.max(1, localTick - this.windowStart)
      const step = Math.max(1, Math.round(windowTicks / 40))
      this.playoutTicks = Math.max(target, this.playoutTicks - step)
    }
    this.windowMax = -1
    this.windowCount = 0
    this.windowStart = -1
  }
}
