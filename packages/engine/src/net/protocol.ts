import type { SpawnParams } from '../entity/def'
import type { InputFrame } from '../entity/input'
import type { Q4, V3 } from '../math'
import type { HitInfo } from '../sim/ops'
import type { WorldState } from '../sim/world'
import type { ScheduledOp } from './driver'

/**
 * Reliable-lane wire protocol (JSON over WebSocket): input, ops, requests,
 * joins. State snapshots ride the binary lane (net/state.ts) — drop-tolerant
 * by design.
 */

// Schizo protocol lineage starts at 1 (fy's ended at v10 — same wire
// shape, reset for the framework). The hello handshake ALSO asserts
// ENGINE_VERSION: a client and hub can skew engine versions while agreeing
// on protocol — and a rapier patch bump changes trajectories, which the
// protocol number alone can't catch.
// v2: clockAck, hello.world, bye, entState, rest.state/rng, diffReq/diff.
// v3 (the combat arc): reqHit + the hit op.
// v4 (THE AUTHORITATIVE MODEL — one batched bump): the server owns the
// world and is the only snapshot sender; clients send `input` frames and
// predict locally. Deleted with the distributed-authority model: hash,
// diff/diffReq, desync (snapshots heal continuously — there is nothing to
// detect), clockAck (the RTT-adaptive op margin died with globally
// stamped exec ticks), entState (the server runs every script itself; its
// state is never stale).
// v5: muscle TONE joins the state lane (three bytes, six 4-bit lanes — see
// ctx.setTone). The render blend between the animated pose and the physical
// one is 1 − tone; before this the renderer guessed it from its own envelopes,
// which drifted from the sim's clock and ignored the per-world tuning dials.
// v6: part state quantized (pos 16-bit, rot smallest-three, vel 16-bit).
// v7: REVERTED to exact f32 parts — the quantized re-seat put a remote
// pawn's jointed, motored doll a few mm into constraint violation every
// snapshot and the muscle motors pumped it into an exponential explosion
// (error banks measured at 1e9 m live). state.ts records the retreat and
// what a joint-safe scheme needs. Input-tick exactness (run-ahead + op
// stamp margin) also lands in this era.
// v8 (ADR 0028): the part-count byte grows a tag bit — `quantized-single`
// for the one-part common case (a hibernating creature's walking capsule:
// unjointed, so the v7 lesson does not apply to it; 65 → ~27 B), `exact`
// mandatory for every multi-part list. Interest management rides this era
// but changes no wire format — it only changes who is sent what.
// v9 (ADR 0030 — THE REAL-INTERNET ERA): ping grows an echo timestamp and
// an op-slack report; pong is born, echoing the timestamp (client-measured
// RTT) and carrying the hub's measured input-arrival lead for that client.
// Together they close two feedback loops: the client ADAPTS its run-ahead
// so input frames keep arriving a safe margin early at ANY latency
// (RUN_AHEAD_TICKS is now the floor, not the whole story), and the hub
// ADAPTS its op stamp margin so ops stay tick-exact for clients running
// far ahead. v8's fixed 3-tick run-ahead only survived RTT < ~66 ms;
// past it every input frame arrived late and prediction rubber-banded on
// every mouse-look change — measured at 15–20 corrections/second at
// 120–200 ms RTT, which is "multiplayer feels broken" for anyone not on
// localhost.
// v10 (ADR 0037/0038 — THE HIT LANE LOSES ITS DETOURS): a hit whose target
// is HUB-HELD is no longer broadcast at all — it is provably inert on every
// client (applyOp's dispatch skips it), so the hub applies it locally at its
// own next tick instead of paying the op stamp margin; and the hub stops
// resolving shots for player-possessed shooters (the client's replica is the
// one resolver — the double-damage fix). Wire format unchanged except the
// pong, which grows `margin` (the hub's live op stamp margin, a diagnostic
// the dev panel shows so a laggy-lobby report can name its cause).
// v11: flags widened to two bytes (state.ts).
// v12 (THE PHONE ERA — a dropped socket is a hiccup, not a new game): every
// streamed entity carries `first`, the index its part list starts at, so a
// building whose fixed walls sit in front of a spinning fan stops shipping
// every wall 20×/s (an empty match measured 210 kB/s per client, ~180 of it
// the warehouse). The welcome carries a `resume` token and the hello may
// present one: a client whose socket died rejoins AS ITSELF — same client
// id, same pawn — inside the hub's grace window, the rejoin model every
// shipped online game uses (Source's reconnect, Photon's rejoin, Colyseus's
// allowReconnection), instead of reloading into a fresh body.
export const PROTOCOL_VERSION = 12
/** Bump on ANY engine release: sim-affecting changes (rapier pin, math,
 *  op semantics) desync mixed fleets even when the wire format is stable.
 *  Kept in lockstep with packages/engine/package.json "version". */
export const ENGINE_VERSION = '0.1.0'
export const DEFAULT_PORT = 8787

/** The hidden-tab pump margin: a backgrounded client steps this far BEHIND
 *  the clock edge so ops queued behind binary packets in the throttled task
 *  queue don't turn late. */
export const OP_EXEC_DELAY_TICKS = 8

/** The hub stamps broadcast ops AT LEAST this many ticks into its own
 *  future, so a client running RUN_AHEAD ticks ahead of the hub clock still
 *  receives every op before its exec tick. The pairing is the whole
 *  input-exactness design: the client simulates AHEAD so its per-tick input
 *  frames arrive before the hub steps their stamped tick (mouse-look
 *  changes the frame EVERY tick — losing that race even at zero latency
 *  meant divergence and rubber-banding thirty times a second), and ops pay
 *  a ~100 ms scheduling delay so tick-exact script application survives the
 *  run-ahead. Margin > run-ahead + delivery; a straggler still lands on the
 *  v4 late-op path (apply next tick, snapshots heal).
 *
 *  Since v9 both halves ADAPT (ADR 0030): this is the margin's FLOOR — the
 *  hub raises it toward OP_STAMP_MARGIN_MAX when clients report ops
 *  arriving with no slack (a high-RTT client runs far ahead, see
 *  RUN_AHEAD_TICKS) and decays it back when every report is comfortable.
 *  The cap bounds what one distant client can cost everyone: past it, that
 *  client eats the late-op path instead of the whole match eating delay.
 *
 *  THE TWO CAPS ARE A PAIR. A client at RUN_AHEAD_MAX needs a margin of
 *  roughly its full run-ahead minus the clock estimate's lag plus worst
 *  downstream delivery ≈ RTT + 2·jitter + the lead band — measured ~21
 *  ticks at 200 ms ± 40 ms. A margin cap below that saturates with every
 *  op permanently a few ticks late for that client (an 18-tick cap did
 *  exactly this in the harness), which is worse than the honest trade the
 *  cap exists to make. 24 covers the run-ahead cap with delivery jitter;
 *  past THAT the late-op path is the design (apply next tick, streams
 *  heal), and the decay returns the floor whenever nobody needs more. */
export const OP_STAMP_MARGIN_TICKS = 6
export const OP_STAMP_MARGIN_MAX = 24
/** The FLOOR of the client's run-ahead (exactly the old fixed value, so a
 *  LAN/localhost match behaves byte-identically to v8). The live value
 *  adapts per client — client/net/runahead.ts — driven by the hub's pong
 *  `lead` report, so input frames keep arriving a safe margin early at any
 *  RTT instead of only under ~66 ms. */
export const RUN_AHEAD_TICKS = 3
/** Cap on the adaptive run-ahead (~280 ms of one-way-adjusted room). Past
 *  it a client stops climbing and lives with late inputs — bounding both
 *  the local fast-forward burst a spike can ask for and the op margin the
 *  hub must pay to keep that client tick-exact. */
export const RUN_AHEAD_MAX_TICKS = 20

// Client colours are appearance, not protocol — see engine/src/colors.ts.
export { CLIENT_COLORS, colorForClient } from '../colors'

export interface PeerInfo {
  client: number
  color: number
}

export type ClientMsg =
  /** `params` are the client's CHOSEN spawn params for its pawn. The hub
   *  merges them UNDER its server-assigned identity (colors win server-side),
   *  so a client cannot override its authority-owned identity.
   *  `world` is the world content stamp (site config `CONTENT`): same
   *  protocol + same engine still leaves WORLD-CODE skew (a hub and a
   *  client running different builds of the same world join happily, then
   *  genuinely diverge) — the door refuses a mismatch when both sides carry
   *  a hash (schizo ADR 0011). */
  /** `resume`: the token a previous welcome handed this client. Inside the
   *  hub's grace window it rebinds the SAME client and pawn (v12). */
  | { t: 'hello'; version: number; engine: string; params?: SpawnParams; world?: string; resume?: string }
  /** One quantized input frame, per tick — the ONLY channel from a player
   *  into the authoritative sim. `tick` is the sender's sim tick when it
   *  sampled the frame; the hub applies each client's freshest frame every
   *  substep (latest-wins — a lost frame just holds the previous one). */
  | { t: 'input'; tick: number; frame: InputFrame }
  /**
   * THE HELD ITEM'S RENDER INTENT (v12). A held entity's script runs only on
   * its holder — the hub never runs it — so the anim lane a held GUN writes
   * (the POINT / RELOAD / LIGHT flags, the fire one-shot's sequence) existed
   * on one phone and nowhere else, and every other player saw a gun that
   * never pointed, never reloaded and never fired. The holder sends it on
   * change; the hub checks the hold, stamps its copy, and the ordinary state
   * stream carries it to everyone. Render-only, never hashed — the same
   * standing as every other anim field.
   */
  | { t: 'heldAnim'; id: number; flags: number; action: number; actionSeq: number }
  | { t: 'reqSpawn'; def: string; pos: V3; rot: Q4; params?: SpawnParams }
  | { t: 'reqDespawn'; id: number }
  /** Optimistic local take (interaction ownership): the client predicts the
   *  entities it is physically interacting with, and asks the hub to mark
   *  the hold so the hub's snapshots stop fighting the prediction. */
  | { t: 'reqClaim'; id: number }
  /** Held island rested — exact poses + the holder's script state/rng,
   *  release to neutral. The ONE place a client writes world state: bounded
   *  (only entities it holds, only at rest), validated hub-side, and the
   *  same lane solo uses (see docs/netcode.md). */
  | {
      t: 'reqRest'
      id: number
      parts: Array<{ pos: V3; rot: Q4 }>
      state?: Record<string, unknown>
      rng?: number
    }
  /** Keepalive + the v9 feedback lane (ADR 0030). `sent` is the client's own
   *  clock, echoed verbatim in the pong (the client's RTT measure — the hub
   *  never interprets it). `opSlack` is the SMALLEST op-arrival slack
   *  (execTick − local tick, negative = late) the client observed since its
   *  last ping — the hub widens its op stamp margin to keep it positive. */
  | { t: 'ping'; sent?: number; opSlack?: number }
  /** Best-effort goodbye on pagehide: the hub drops us NOW instead of
   *  after the timeout — no ghost "2 online", no frozen held entities. */
  | { t: 'bye' }
  /** Weld/hinge tool (and the tow hitch): joint two parts of two entities. */
  | {
      t: 'reqJoint'
      kind: 'fixed' | 'revolute' | 'spherical'
      a: { ent: number; part: string }
      b: { ent: number; part: string }
      anchorA: V3
      anchorB: V3
      axis?: V3
      /** Seat B's anchor onto A's before jointing (see the joint op). */
      mate?: boolean
    }
  | { t: 'reqUnjoint'; jointId: number }
  | { t: 'reqFreeze'; id: number; on: boolean }
  /** Sit in an entity's seat (leaves the pawn); reqUnseat returns to it. */
  | { t: 'reqSeat'; id: number; seat: string }
  | { t: 'reqUnseat' }
  /** Save-as-prefab: the SERVER serializes the island rooted here. */
  | { t: 'reqDefineDef'; root: number }
  /** Hard hit: swap this client's pawn for a tumbling ragdoll (legacy flow —
   *  schizo ADR 0027 resolves crashes on the pawn's own doll; a world re-enables
   *  this by naming a ragdollDef). `vel` is the requesting replica's own
   *  post-impact velocity; `deadTicks` marks a DEATH swap. */
  | { t: 'reqRagdoll'; vel?: V3; deadTicks?: number; wound?: number }
  /** Break a part off entity `id` (a crash panel) by dropping its named joint. */
  | { t: 'reqDetach'; id: number; joint: string }
  /** A shot/strike landed — ask the hub to sequence the hit op so the
   * target's script reacts. */
  | ({ t: 'reqHit' } & HitInfo)
  /** Wear/stow an item in a slot on entity `id` (item null = clear the slot). */
  | { t: 'reqGear'; id: number; slot: string; item: number | null }
  /** Hopelessly behind (sim debt / long tab-hide): ask for a fresh
   *  authoritative snapshot instead of grinding through the backlog. */
  | { t: 'reqResync' }

export type ServerMsg =
  | {
      t: 'welcome'
      clientId: number
      color: number
      joinTick: number
      pawnId: number
      clockTick: number
      state: WorldState
      ops: ScheduledOp[]
      peers: PeerInfo[]
      /** Present it in a later hello to rejoin as this client (v12). */
      resume?: string
    }
  | { t: 'op'; op: ScheduledOp }
  | { t: 'join'; client: number; color: number }
  | { t: 'leave'; client: number }
  | { t: 'clock'; clockTick: number }
  /** Fresh authoritative snapshot (the welcome payload minus identity) — the
   *  answer to reqResync. The client re-imports and rejoins the clock edge. */
  | { t: 'resync'; clockTick: number; state: WorldState; ops: ScheduledOp[] }
  /** Answer to a ping carrying `sent` (ADR 0030). `sent` comes back verbatim
   *  (RTT = now − sent, measured entirely client-side). `lead` is the hub's
   *  measurement of how early this client's input frames arrived over the
   *  window since the last pong: the MINIMUM of (frame tick − the tick the
   *  hub would step next), in ticks — 0 means "just made it", negative means
   *  late by that much. Null when no input frame arrived in the window. The
   *  client's run-ahead controller keeps this in a small positive band.
   *  `margin` is the hub's live op stamp margin (ticks) — diagnostic only
   *  (the dev panel shows it); nothing steers on it client-side. */
  | { t: 'pong'; sent: number; lead: number | null; margin?: number }
  | { t: 'error'; message: string }

export const encodeMsg = (msg: ClientMsg | ServerMsg): string => JSON.stringify(msg)
export const decodeClientMsg = (data: string): ClientMsg => JSON.parse(data) as ClientMsg
export const decodeServerMsg = (data: string): ServerMsg => JSON.parse(data) as ServerMsg
