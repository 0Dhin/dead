import {
  Registry,
  SimWorld,
  TICK_RATE,
  colorForClient,
  driveSeatOf,
  gearOps,
  neutralInput,
  qIdent,
  ragdollOps,
  seatEnterOps,
  unseatOps,
  PILOT_SEAT,
  type EntityDef,
  type HitInfo,
  type InputFrame,
  type Op,
  type Q4,
  type SpawnParams,
  type SpawnSubmitter,
  type V3,
  type WorldState,
} from '@schizo/engine'
import {
  NetDriver,
  ENGINE_VERSION,
  OP_STAMP_MARGIN_TICKS,
  OP_STAMP_MARGIN_MAX,
  PAWN_SEND_INTERVAL_TICKS,
  PROTOCOL_VERSION,
  STATE_SEND_INTERVAL_TICKS,
  decodeClientMsg,
  decodeStatePacket,
  encodeMsg,
  encodeStatePacketFor,
  type ClientMsg,
  type EntityStateMsg,
  type ScheduledOp,
  type ServerMsg,
} from '@schizo/engine/net'
import { contentStamp } from './stamp'

/**
 * The authoritative hub (v4): OWNS the world and is the single source of
 * truth. Clients send one input frame per tick; the hub runs every script
 * itself (SimConfig.authoritative — possessed pawns step with their
 * client's freshest frame), sequences structural ops at its own next tick,
 * and broadcasts binary snapshots of the awake world at ~20 Hz. Clients
 * predict locally and reconcile from the snapshots — there is no desync
 * detection because there is nothing to detect: divergence is healed
 * continuously by the stream.
 *
 * RUNTIME-AGNOSTIC by construction: no `node:` imports, no sockets, no
 * filesystem, no wall clock of its own. The embedder owns all three —
 *   - transport: call {@link Hub.connection} per socket and feed it bytes;
 *   - clock: call {@link Hub.pump} with a monotonic `nowMs` (a Node
 *     setInterval, a Durable Object alarm loop, or a test's hand-cranked
 *     counter — the loop runs N fixed-DT substeps from a wall-clock
 *     accumulator, so an imprecise timer still yields a uniform sim);
 *   - persistence: a {@link HubPersist} adapter (fs in Node, storage in a
 *     DO, absent in tests).
 * The same createHub therefore runs under `site/server.ts` (ws), inside a
 * Durable Object, and inside vitest with a loopback transport.
 *
 * Interaction ownership (the one nuance): clients still `reqClaim` the
 * entities they physically interact with. The hub keeps simulating them —
 * the claim only marks `authHolder` so (a) the HOLDER's replica drops the
 * hub's snapshots for them (its prediction owns the feel of a grabbed
 * crate) and (b) the validated `reqRest` lane may publish the holder's
 * exact rested pose — the ONE place a client writes world state, the same
 * lane solo uses.
 */

/**
 * ms of silence before a client counts as GONE from its socket. 15 s, not
 * the old 8: a phone compiling shaders on join, or a tab the OS throttled,
 * goes quiet for longer than 8 s while being perfectly alive — and every one
 * of those used to end the session. Going quiet now only starts the grace
 * window below; nobody is despawned for it.
 */
const CLIENT_TIMEOUT_MS = 15_000
/**
 * ms a client whose socket died keeps its seat, its pawn and its client id,
 * waiting for a `hello` carrying its resume token (v12). The pawn stands on
 * neutral input meanwhile. 40 s covers a screen lock, an app switch and a
 * Wi-Fi→cellular handover; past it the client is dropped exactly as before.
 * Kept under a Durable Object's idle eviction (~70 s), so a match whose only
 * player blinked is still in memory when they come back.
 */
const RESUME_GRACE_MS = 40_000
/** Catch-up bound per pump: past this the hub is hopeless behind (a paused
 *  laptop, a hibernated DO) — jump the clock instead of grinding. */
const MAX_CATCHUP_TICKS = 120

export interface SaveFile {
  version: 1
  /** Content stamp of the registry the save was written against. Colliders/
   *  joints are baked into the physics snapshot, so a def change makes the
   *  save unloadable in ways that surface as physics chaos — the stamp turns
   *  that into a clean refusal at boot (migrations are out of scope: reset). */
  stamp?: string
  /** The world content hash (site CONTENT) the save was written under — the
   *  BEHAVIOR twin of `stamp`: shapes can match while scripts changed. */
  behavior?: string
  counters: { nextSeq: number; nextEntityId: number; nextJointId: number; nextDefId?: number }
  state: WorldState
}

/** Persistence adapter — the embedder owns the medium (fs, DO storage). */
export interface HubPersist {
  load(): SaveFile | null
  write(save: SaveFile): void
  autosaveSec?: number
}

export interface HubConfig {
  /** The world's sim defs (its manifest.sim) — never its views. */
  defs: Record<string, EntityDef>
  /** Seeds a fresh world (no save / fresh=true). The curated scene. */
  bootstrap?: (s: SpawnSubmitter) => void
  /** Def spawned + possessed for each joining client; null = spectator hub. */
  pawnDef: string | null
  /** Legacy crash-swap def (schizo ADR 0027 made null the norm). */
  ragdollDef?: string | null
  /** Defs reqDespawn refuses. The pawn def is implicitly protected. */
  protectedDefs?: string[]
  /** Where a client's pawn spawns. Default: the golden-angle circle. */
  spawnPoint?: (clientId: number) => V3
  /** Server-assigned spawn params for a client's pawn, merged OVER the
   *  client's chosen params so a peer can't override its identity. */
  identity?: (clientId: number) => SpawnParams
  /** World seed (default 7). */
  seed?: number
  /** The world content stamp (site CONTENT). When set, the hello door
   *  refuses clients carrying a different one, and saves gate on it too. */
  worldHash?: string
  /** Players admitted at once; the hello door refuses the next one with
   *  "match full". Unset = unbounded, which is the right default for a kit
   *  that does not know what game it is hosting — a site sets its own
   *  (dead: site/config.ts MAX_PLAYERS). */
  maxClients?: number
  persist?: HubPersist | null
  /** Ignore an existing save and bootstrap fresh (FRESH=1). */
  fresh?: boolean
  /**
   * Interest management (ADR 0028): the state lane streams an entity to a
   * client only while it is within `in` metres of that client's pawn, with
   * hysteresis (drops past `out`, which must exceed `in`). Ops are never
   * filtered. `false` disables filtering (every client gets the awake
   * world); defaults to INTEREST_IN/INTEREST_OUT.
   */
  interest?: { in: number; out: number } | false
  /**
   * The contact lane's cadence in ticks (ADR 0031): OTHER clients' pawns +
   * possessed entities also stream at this interval between the regular
   * snapshots, so the bodies players stand beside and shove carry ~2 ticks
   * less latency and almost no interpolation window. Default
   * PAWN_SEND_INTERVAL_TICKS (1 — every tick); `false` disables the lane
   * (pawns ride the 20 Hz snapshots alone, the pre-v9 behavior). Costs
   * ~30 KiB/s per remote pawn per client at 1 — pawns are capped at
   * maxClients, hordes never ride this lane.
   */
  pawnRate?: number | false
  /**
   * Honour `EntityDef.poseTail` on the state lane (ADR 0032) — a pawn stops
   * shipping its 13 doll parts while tone is full, dropping it from 742 B to
   * ~32 B per snapshot. Off by default: it is proposed, not accepted, and
   * the flinch edge wants eyes on real hardware first.
   */
  trimPose?: boolean
  log?: (line: string) => void
}

/** One connected socket, from the embedder's transport. */
export interface HubConnection {
  message(data: string | Uint8Array | ArrayBuffer): void
  closed(): void
}

export interface Hub {
  world: SimWorld
  /** Wire one socket: the embedder feeds inbound data and close events;
   *  the hub replies through the provided callbacks. */
  connection(send: (data: string | Uint8Array) => void, close: () => void): HubConnection
  /** Advance the sim to the wall clock. Call at ≥ tick rate; an imprecise
   *  or bursty caller is fine — the accumulator substeps. */
  pump(nowMs: number): void
  stop(): void
  clientCount(): number
}

/**
 * Interest radii (ADR 0028 clause 4). Enter inside IN, drop past OUT; the
 * 15 m gap is hysteresis so a body pacing the boundary cannot flap
 * membership per snapshot.
 *
 * THE NUMBER THAT MATTERS IS IN ENCLOSING THE LOCAL POPULATION BAND. The
 * first guess (60/72) sat INSIDE the horde's own 52–95 m band, so nearly
 * every body lived at the boundary — each crossing cost a full corrective,
 * a wake, a placement runway and a re-park, and the net bench measured the
 * mirrors 65 % WORSE than no filtering at all. Enclosing the band
 * (100/115 ≥ the shipped hordeBand 95) streams a client's own horde
 * uninterrupted and filters the ones around OTHER players — measured:
 * wire −32 %, hub flat, mirrors −7 %, no churn. A world with a bigger
 * band (hordeBand grows as √population) must pass matched radii via
 * HubConfig.interest — the hub cannot know a world's population policy.
 */
const INTEREST_IN = 100
const INTEREST_OUT = 115

interface Client {
  id: number
  send: (data: string | Uint8Array) => void
  close: () => void
  color: number
  joinTick: number
  pawnId: number
  lastSeenMs: number
  lastRagdollMs: number
  /** Seat/ragdoll flows debounce: ops are in flight until this time. */
  flowBusyUntilMs: number
  /** reqResync rate limit — exportState serializes the whole world. */
  lastResyncMs: number
  /** Highest input tick seen — ordering/dup-drop for the input lane. */
  inputTick: number
  /** Stamped input frames awaiting their tick (PLAN's input-tick exactness:
   *  a frame applies AT the tick the client SIMULATED it for, so the hub's
   *  pawn steps with the same inputs at the same ticks as the client's
   *  prediction — mouse-look changes every frame, and applying it even one
   *  tick early diverges the two and rubber-bands the mover). */
  inputQueue: Map<number, InputFrame>
  /** Interest membership (ADR 0028): entity ids inside this client's
   *  relevance radius, streamed live. Enter/exit with hysteresis. */
  interest: Set<number>
  /** Ids whose pose this client's replica may hold WRONG: they moved while
   *  out of interest (or after exiting it). Served one untrimmed corrective
   *  when they come back within range — the trim's "you already saw the
   *  settle" assumption, restored per client. Covers the asleep case the
   *  interest loop cannot: a body that moved, then settled to full sleep
   *  out of interest streams nothing on its own, ever. */
  stale: Set<number>
  /** Min input-frame arrival lead since the last pong (ticks; how early a
   *  frame reached us before the tick it was FOR — negative = late). The
   *  client's run-ahead controller keeps this positive (ADR 0030). Null =
   *  no frame in the window. */
  leadMin: number | null
  /** Latest client-reported min op-arrival slack (ticks) + when it landed —
   *  the op-margin loop's input; stale reports (a quiet lane) don't decay. */
  opSlack: number
  opSlackAtMs: number
  /** The rejoin secret this client's welcome carried (v12). */
  token: string
  /** When the socket was lost, or null while connected — the grace clock. */
  awaySinceMs: number | null
  /** The connection currently bound to this client. A resume rebinds it, so
   *  the OLD socket's late close event must not drop the resumed client. */
  link: object
}

/** A rejoin secret. Web Crypto exists in node and workerd alike (N6). */
const mintToken = (): string => {
  const b = crypto.getRandomValues(new Uint8Array(16))
  let s = ''
  for (const x of b) s += x.toString(16).padStart(2, '0')
  return s
}

export async function createHub(config: HubConfig): Promise<Hub> {
  const log = config.log ?? ((line: string) => console.log(line))
  const pawnDef = config.pawnDef
  const protectedDefs = new Set([...(config.protectedDefs ?? []), ...(pawnDef ? [pawnDef] : [])])
  const spawnPoint =
    config.spawnPoint ??
    ((id: number): V3 => {
      const angle = (id * 2.399963) % (Math.PI * 2)
      return [8 * Math.cos(angle), 3, 8 * Math.sin(angle) + 6]
    })
  const identity = config.identity ?? ((): SpawnParams => ({}))

  const registry = new Registry()
  for (const [name, def] of Object.entries(config.defs)) registry.register(name, def)
  const stamp = contentStamp(config.defs)
  // Def-name policy is validated AT CREATE (ADR 0005's spirit): an unknown
  // def here would otherwise throw mid-tick — pawnDef on the first join.
  const ragdollDef = pawnDef === null ? null : (config.ragdollDef ?? null)
  for (const [what, name] of [['pawnDef', pawnDef], ['ragdollDef', ragdollDef]] as const) {
    if (name !== null && !(name in config.defs)) {
      throw new Error(`${what} '${name}' is not in this world's defs.`)
    }
  }
  const world = await SimWorld.create({
    registry,
    seed: config.seed ?? 7,
    localClient: 0,
    authoritative: true,
    trimPose: config.trimPose === true,
    // Script spawns/despawns from ANY script route through the sequencer
    // here — every client applies them as ordered ops.
    onHeldScriptSpawn: (def, at, owner) =>
      scheduleAndBroadcast({ t: 'spawn', id: nextEntityId++, def, pos: at.pos, rot: at.rot, params: at.params, owner }),
    onHeldScriptDespawn: (entityId) => scheduleAndBroadcast({ t: 'despawn', id: entityId }),
    // A HELD script landed a hit (ctx.requestHit — a hub-driven NPC's melee):
    // sequence it exactly as a client's reqHit, same validation, so the
    // target's authority reacts everywhere. The sibling of the spawn route
    // above — schizo ADR 0013's lane owns its combat verbs the same way it owns
    // its spawns. Without this wire the hub's own scripts' hits were silent
    // no-ops (onLocalHitRequest was only ever set client-side).
    //
    // EXCEPT when the SHOOTER belongs to a client (ADR 0037): the hub runs
    // every possessed pawn's script — including its weapon's fireShot — and
    // the shooter's own replica runs the SAME script and sends reqHit. Both
    // resolving meant every connecting shot became TWO hit ops and double
    // damage (and only sometimes both connected, since the client's view of
    // the target trails the hub's — damage was a coin flip on the network).
    // The client's replica is the ONE resolver for a client-held source: its
    // raycast runs against the world the player was actually aiming at,
    // which is the lag compensation this model gets for free. The hub keeps
    // resolving for sources nobody holds (hub-driven NPCs) and for a holder
    // that vanished mid-flight (nothing else will speak for that shot).
    onLocalHitRequest: (req) => {
      const src = world.entities.get(req.source)
      if (src) {
        const holder = src.possessedBy !== null ? src.possessedBy : src.authHolder
        if (holder !== null && holder !== 0 && clients.has(holder)) return
      }
      sequenceHit(req)
    },
    // …and a HELD script breaking a part off ITSELF (ctx.requestDetach — a
    // zombie losing an arm, ADR 0015). Third of the same family, and it had
    // the same hole: `onLocalDetach` was only ever set client-side, where it
    // gates on the requester holding the entity, so a hub-driven creature's
    // request reached nobody in match mode and nothing in solo either.
    //
    // No holder check here, deliberately: `ctx.requestDetach` can only ever
    // name the calling entity's OWN joint (world.ts passes `ent.id`), and the
    // hub is the authority for every script it runs. The `id` is still
    // re-validated, because ops apply ticks after the call and the entity may
    // have despawned in between — and `applyOp` is idempotent about a joint
    // that is already gone.
    onLocalDetach: (entityId, joint) => {
      if (!world.entities.get(entityId)) return
      scheduleAndBroadcast({ t: 'detach', id: entityId, joint })
    },
  })
  const driver = new NetDriver(world)
  // Input-tick exactness: before each tick steps, apply every client's frame
  // stamped FOR that tick; older queued frames (skipped by a catch-up burst)
  // apply in order so none is lost, and the map stays small by sweeping them.
  driver.onPreStep = (tick) => {
    for (const c of clients.values()) {
      if (c.inputQueue.size === 0) continue
      for (const [t, frame] of [...c.inputQueue].sort((a, b) => a[0] - b[0])) {
        if (t > tick) break
        world.setInput(c.id, frame)
        c.inputQueue.delete(t)
      }
    }
  }

  let nextSeq = 0
  let nextEntityId = 1
  let nextJointId = 1
  let nextDefId = 1
  let nextClientId = 1
  let clockTick = 0
  /** Wall time of the latest pump — the hub's only clock (injected). */
  let now = 0

  const clients = new Map<number, Client>()

  /** Interest radii, or null = filtering disabled (HubConfig.interest). */
  const interestCfg = config.interest === false ? null : (config.interest ?? { in: INTEREST_IN, out: INTEREST_OUT })
  /** Contact-lane cadence (ADR 0031), or false = pawns ride snapshots only. */
  const pawnRate = config.pawnRate === false ? false : Math.max(1, config.pawnRate ?? PAWN_SEND_INTERVAL_TICKS)
  /** Rebuilt per snapshot tick: every client's pawn id — always relevant,
   *  and never quantized (see the snapshot lane). Reused, not reallocated. */
  const exactIds = new Set<number>()

  const hubClaimPending = new Set<number>()
  driver.onPostStep = (tick) => {
    // Hub-driven entities: claim holder 0 for any that aren't (fresh
    // spawns, save loads). The pending set spans the claim op's flight
    // time so the 30-tick scan doesn't double-claim.
    if (tick % 30 === 0) {
      for (const ent of world.entities.values()) {
        if (!ent.def.hubDriven || ent.possessedBy !== null) continue
        if (ent.authHolder === 0) {
          hubClaimPending.delete(ent.id)
          continue
        }
        if (hubClaimPending.has(ent.id)) continue
        hubClaimPending.add(ent.id)
        scheduleAndBroadcast({ t: 'claim', id: ent.id, holder: 0, seq: ent.authSeq + 1 })
      }
    }
    // THE SNAPSHOT LANE (ADR 0028): collect the awake world ONCE (the wasm
    // reads), then filter + encode PER CLIENT by interest. Ops are never
    // filtered — only this lane is. Tick ≠ snapshot — the sim runs at tick
    // rate, the wire at ~20 Hz, clients interpolate.
    if (tick % STATE_SEND_INTERVAL_TICKS === 0) {
      const owned = world.collectOwnedStates()
      // Every client's pawn rides EXACT encoding (never quantized): the
      // owner's predictor reconciles against its snapshot, and a quantized
      // pawn is a permanent centimetre rubber-band. Pawns are few.
      exactIds.clear()
      for (const c of clients.values()) if (c.pawnId >= 0) exactIds.add(c.pawnId)
      if (interestCfg === null) {
        const bytes = encodeStatePacketFor(0, tick, owned, exactIds)
        if (bytes && bytes.length > 9) {
          for (const c of clients.values()) c.send(bytes)
        }
      } else {
        for (const c of clients.values()) {
          const bytes = encodeInterestPacket(c, owned, tick)
          if (bytes && bytes.length > 9) c.send(bytes)
        }
      }
    } else if (pawnRate !== false && tick % pawnRate === 0 && clients.size > 1) {
      // THE CONTACT LANE (ADR 0031): between snapshots, stream just the
      // bodies players touch — every client's pawn and everything possessed
      // (the driven truck) — so a remote player carries ~2 ticks less
      // latency and the puppet's interpolation window all but closes (it
      // spans the ACTUAL sample gap). Per client, minus what that client
      // predicts itself: its own pawn (the predictor's lane) and its own
      // possessions (reconcileHeld stays on the 20 Hz snapshots — more
      // would be bandwidth for corrections that already measure zero).
      // Interest never filters these (always-relevant set), so the settled
      // trim's "receiver saw every settle" assumption holds. Solo in the
      // match = nobody remote to stream = the lane costs nothing.
      exactIds.clear()
      for (const c of clients.values()) if (c.pawnId >= 0) exactIds.add(c.pawnId)
      const contact: Array<{ owner: number; msg: EntityStateMsg }> = []
      for (const ent of world.entities.values()) {
        const pawn = exactIds.has(ent.id)
        if (!pawn && ent.possessedBy === null) continue
        const msg = world.collectEntityState(ent.id)
        if (!msg) continue
        const owner = ent.possessedBy ?? ownerOfPawn(ent.id)
        contact.push({ owner: owner ?? -1, msg })
      }
      if (contact.length > 0) {
        for (const c of clients.values()) {
          const list: EntityStateMsg[] = []
          for (const e of contact) if (e.owner !== c.id) list.push(e.msg)
          if (list.length === 0) continue
          const bytes = encodeStatePacketFor(0, tick, list, exactIds)
          if (bytes && bytes.length > 9) c.send(bytes)
        }
      }
    }
  }

  /** Which client's pawn is this entity, if any (the contact lane's "skip
   *  what the receiver predicts" rule). */
  function ownerOfPawn(entityId: number): number | null {
    for (const c of clients.values()) if (c.pawnId === entityId) return c.id
    return null
  }

  /** Live root position of an entity, JS-side (BodyRec.currPos — no wasm). */
  function rootPosOf(entityId: number): V3 | null {
    const ent = world.entities.get(entityId)
    if (!ent) return null
    const bodyId = ent.partIds.values().next().value
    if (bodyId === undefined) return null
    return world.bodies.get(bodyId)?.currPos ?? null
  }

  /**
   * One client's snapshot under interest (ADR 0028): stream what is near
   * that client's pawn, with hysteresis; always stream pawns and possessed
   * entities; serve one UNTRIMMED corrective when an entity (re)enters
   * interest — and track, in `c.stale`, every entity that moves while this
   * client is not watching, so a body that settled to full sleep somewhere
   * new still gets its corrective when the client comes back (the trim's
   * "you already saw the settle" assumption, kept honest per client).
   * Spectators and pawnless clients get everything.
   */
  function encodeInterestPacket(c: Client, owned: EntityStateMsg[], tick: number): Uint8Array | null {
    // Spectators and pawnless hubs see everything — the safe default.
    if (c.pawnId < 0 || interestCfg === null) return encodeStatePacketFor(0, tick, owned, exactIds)
    const anchor = rootPosOf(c.pawnId)
    if (anchor === null) {
      // The pawn's spawn op is still in flight (a ~2-tick join window, fully
      // covered by the welcome's exportState). Stream only the always-
      // relevant set — falling back to "everything" here leaked the whole
      // world to every fresh joiner. Nothing can move AND settle to silence
      // inside this window (STREAM_STILL_HOLD alone is longer), so skipping
      // the stale ledger for it is sound.
      const list: EntityStateMsg[] = []
      for (const e of owned) {
        const ent = world.entities.get(e.entityId)
        if (exactIds.has(e.entityId) || (ent !== undefined && ent.possessedBy !== null)) list.push(e)
      }
      return encodeStatePacketFor(0, tick, list, exactIds)
    }
    // Forget despawned ids. Membership is only ever TOUCHED for entities the
    // snapshot still carries, so without this a Director-driven match (20
    // spawns/s, each retiring later) grows both sets without bound for the
    // life of the session. Gated on a cheap comparison so the sweep runs
    // only when there is provably garbage to collect.
    if (c.interest.size > world.entities.size) {
      for (const id of c.interest) if (!world.entities.has(id)) c.interest.delete(id)
    }
    if (c.stale.size > world.entities.size) {
      for (const id of c.stale) if (!world.entities.has(id)) c.stale.delete(id)
    }
    const inSq = interestCfg.in * interestCfg.in
    const outSq = interestCfg.out * interestCfg.out
    const list: EntityStateMsg[] = []
    for (const e of owned) {
      const id = e.entityId
      const ent = world.entities.get(id)
      // Always relevant at any distance: every client's pawn (a distant
      // player must not freeze) and anything possessed (a driven vehicle).
      if (exactIds.has(id) || (ent !== undefined && ent.possessedBy !== null) || e.parts.length === 0) {
        list.push(e)
        c.stale.delete(id)
        continue
      }
      const p = e.parts[0].pos
      const dx = p[0] - anchor[0]
      const dy = p[1] - anchor[1]
      const dz = p[2] - anchor[2]
      const d2 = dx * dx + dy * dy + dz * dz
      if (c.interest.has(id)) {
        if (d2 > outSq) {
          c.interest.delete(id)
          c.stale.add(id)
          continue
        }
        list.push(e)
        c.stale.delete(id)
      } else if (d2 <= inSq) {
        c.interest.add(id)
        const full = world.collectEntityStateFull(id)
        if (full) list.push(full)
        c.stale.delete(id)
      } else {
        // Awake — i.e. moving — while this client is not watching: its
        // replica's pose is rotting.
        c.stale.add(id)
      }
    }
    // The asleep-mover corrective: a stale entity that is now fully asleep
    // never re-appears in `owned`, so sweep the ledger by live position and
    // serve the untrimmed state once when the client is close enough.
    for (const id of c.stale) {
      const pos = rootPosOf(id)
      if (pos === null) {
        c.stale.delete(id) // despawned — the op lane already told everyone
        continue
      }
      const dx = pos[0] - anchor[0]
      const dy = pos[1] - anchor[1]
      const dz = pos[2] - anchor[2]
      if (dx * dx + dy * dy + dz * dz > inSq) continue
      const full = world.collectEntityStateFull(id)
      if (full) list.push(full)
      c.interest.add(id)
      c.stale.delete(id)
    }
    return encodeStatePacketFor(0, tick, list, exactIds)
  }

  /**
   * The op stamp margin, ADAPTIVE since v9 (ADR 0030). Ops carry ONE exec
   * tick for every replica (determinism), so the margin must clear the
   * client running FURTHEST ahead — and how far ahead clients run now
   * scales with their RTT (adaptive run-ahead). Rather than model that,
   * close the loop on the observed quantity: each ping reports the client's
   * minimum op-arrival slack; a squeezed report widens the margin at once,
   * and the 1 s loop in the pump TRACKS the margin toward the largest
   * measured need (ADR 0038). Bounded by OP_STAMP_MARGIN_MAX so one distant
   * client (or a hostile report — the value is clamped, but a liar can
   * still pin the cap) costs everyone at most ~400 ms of op scheduling
   * delay, never more; past the cap that client eats the late-op path
   * (apply next tick, snapshots heal). Since ADR 0037 the hottest op — a
   * hit on a hub-held creature — no longer rides this margin at all
   * (sequenceHit's fast path).
   */
  let opMargin = OP_STAMP_MARGIN_TICKS
  const OP_SLACK_LO = 3 // fast attack: widen the moment any report has less room than this
  /** The headroom the tracking loop AIMS to leave each client (ticks) —
   *  comfortably above OP_SLACK_LO so ordinary jitter never trips the fast
   *  attack, small enough that the equilibrium margin is need, not fear.
   *  (The ratchet this replaced decayed only while EVERY fresh report beat
   *  a fixed comfort bar of 8 — a conjunction a real lobby almost never
   *  satisfied, so it held a 3×20 ms LAN lobby at 13–15 ticks forever and a
   *  mixed lobby at the 24-tick cap for its whole life; with a 4-tick
   *  target the LAN lobby settles at ~8, which is what it actually needs.) */
  const OP_SLACK_TARGET = 4
  /** Max downward slew per 1 s interval (ticks) — fast enough that a lobby
   *  recovers within seconds of its worst link leaving, slow enough that
   *  one optimistic report window cannot fold the margin out from under a
   *  client between its pings. Upward moves are never rate-limited. */
  const OP_MARGIN_DECAY = 2
  function onOpSlackReport(slack: number): void {
    if (slack < OP_SLACK_LO) {
      opMargin = Math.min(OP_STAMP_MARGIN_MAX, opMargin + (OP_SLACK_LO - slack))
    }
  }

  // Monotonic exec-tick floor: replicas apply ops strictly by tick, so a
  // later op must never be scheduled before an earlier one.
  let lastExecTick = 0
  function scheduleAndBroadcast(op: Op, execTick?: number): ScheduledOp {
    const scheduled: ScheduledOp = {
      seq: nextSeq++,
      execTick: Math.max(execTick ?? 0, world.tick + Math.ceil(opMargin), lastExecTick),
      op,
    }
    lastExecTick = scheduled.execTick
    driver.scheduleOp(scheduled)
    broadcast({ t: 'op', op: scheduled })
    return scheduled
  }

  /**
   * Sequence a validated hit — the one gate both sources (a client's reqHit,
   * a hub-side script's ctx.requestHit) go through, so the rules cannot fork.
   *
   * THE FAST PATH (ADR 0037): a hit whose target is HUB-HELD is provably
   * inert on every client — applyOp's dispatch runs `onHit` only on the
   * target's authority, and for a hub-driven creature (possessed by nobody,
   * authHolder 0) that is the hub alone; every replica breaks on the holder
   * check before touching anything. An op nobody else can act on has nothing
   * to be tick-exact ABOUT, so paying the op stamp margin for it was pure
   * latency — measured 217 ms on a LAN lobby and 400 ms (the cap) in a
   * mixed one, on every shot at a zombie. It is applied hub-locally at the
   * hub's own next tick and NEVER BROADCAST. Not broadcasting is load-bearing
   * twice over: a broadcast op stamped near-now would arrive already-late at
   * every client running ahead, and one late op is exactly what pins the
   * shared adaptive op margin at its cap (the losing-claim comment below
   * records that wound) — and the reaction the shooter is waiting on rides
   * the state lane anyway, which is where a hub-held body's truth lives.
   *
   * Everything else keeps the margin: a NEUTRAL target runs onHit on every
   * replica and a possessed pawn runs it on the hub and its owner — those
   * genuinely need one agreed exec tick.
   */
  function sequenceHit(info: HitInfo): void {
    const target = world.entities.get(info.target)
    if (!target || !target.def.onHit) return
    if (!(info.amount >= 0) || !(info.impulse >= 0)) return
    const clientHolder = target.possessedBy !== null ? target.possessedBy : target.authHolder
    if (clientHolder === 0) {
      // Hub-held: local, next tick, off the wire. The seq is still consumed
      // (globally unique ids keep exportPendingOps' welcome hand-off sane —
      // a joiner that receives one applies a no-op), but lastExecTick is
      // deliberately NOT advanced: the broadcast lane's monotonic floor is
      // about REPLICA ordering, and this op has no replica life.
      driver.scheduleOp({ seq: nextSeq++, execTick: world.tick + 1, op: { t: 'hit', ...info } })
      return
    }
    scheduleAndBroadcast({ t: 'hit', ...info })
  }

  function broadcast(msg: ServerMsg, except?: number): void {
    const data = encodeMsg(msg)
    for (const c of clients.values()) {
      if (c.id !== except) c.send(data)
    }
  }

  function send(c: Client, msg: ServerMsg): void {
    c.send(encodeMsg(msg))
  }

  // --- Load the persisted world, or bootstrap a fresh one at tick 1.
  const persist = config.persist ?? null
  const save = persist && !config.fresh ? persist.load() : null
  if (save && save.stamp !== stamp) {
    throw new Error(
      `save was written against different content (stamp ${save.stamp ?? 'none'} ≠ ${stamp}). ` +
        `Content changed since the save. Start fresh (FRESH=1) or delete the save file.`,
    )
  }
  if (save && config.worldHash !== undefined && save.behavior !== undefined && save.behavior !== config.worldHash) {
    throw new Error(
      `save was written by different entity behavior (content ${save.behavior} ≠ ${config.worldHash}). ` +
        `Script state in the save no longer matches the scripts. Start fresh (FRESH=1) or delete the save file.`,
    )
  }
  if (save) {
    world.importState(save.state)
    nextSeq = save.counters.nextSeq
    nextEntityId = save.counters.nextEntityId
    nextJointId = save.counters.nextJointId
    nextDefId = save.counters.nextDefId ?? 1
    // Sanitize: every client from the previous run is gone. Pawns despawn,
    // holds and seats clear (safe to mutate directly — no replicas yet).
    for (const ent of world.entities.values()) {
      const transientMount = Object.values(ent.def.seats ?? {}).some((s) => s.despawnOnExit === true)
      if ((pawnDef !== null && ent.defName === pawnDef) || transientMount) {
        driver.scheduleOp({ seq: nextSeq++, execTick: world.tick + 2, op: { t: 'despawn', id: ent.id } })
        continue
      }
      ent.possessedBy = null
      ent.possessedSeat = ''
      ent.occupants = {}
      ent.optimisticMine = false
      ent.authHolder = null
    }
    log(`loaded world (tick ${world.tick}, ${world.entities.size} entities)`)
  } else {
    config.bootstrap?.({
      spawn(def, pos, rot, owner, params) {
        const id = nextEntityId++
        driver.scheduleOp({ seq: nextSeq++, execTick: 1, op: { t: 'spawn', id, def, pos, rot, params, owner } })
        return id
      },
    })
  }
  const BASE_TICK = world.tick

  function saveWorld(): void {
    if (!persist) return
    persist.write({
      version: 1,
      stamp,
      behavior: config.worldHash,
      counters: { nextSeq, nextEntityId, nextJointId, nextDefId },
      state: world.exportState(),
    })
  }

  // --- Join / leave --------------------------------------------------------

  function handleHello(
    sendRaw: (data: string | Uint8Array) => void,
    close: () => void,
    msg: Extract<ClientMsg, { t: 'hello' }>,
    link: object,
  ): Client | null {
    const refuse = (message: string): null => {
      sendRaw(encodeMsg({ t: 'error', message }))
      close()
      return null
    }
    if (msg.version !== PROTOCOL_VERSION)
      return refuse(`protocol mismatch (server ${PROTOCOL_VERSION}, client ${msg.version})`)
    // Same protocol ≠ same sim: an engine (or rapier) version skew changes
    // trajectories while every message still parses. Refuse at the door.
    if (msg.engine !== ENGINE_VERSION)
      return refuse(`engine mismatch (server ${ENGINE_VERSION}, client ${msg.engine}) — update the @schizo packages together`)
    // Same engine ≠ same WORLD: entity behavior lives in world code, and a
    // hub/client build skew (an un-restarted hub after a sim edit, a stale
    // tab) diverges within seconds while parsing everything fine. Gate when
    // both sides carry the content stamp; a missing side passes — additive.
    if (config.worldHash !== undefined && msg.world !== undefined && msg.world !== config.worldHash)
      return refuse(
        `world content mismatch (hub ${config.worldHash}, client ${msg.world}) — hub and client run ` +
          `different builds of this world; restart the server and reload every tab`,
      )
    // Capacity is the fourth door, and it is the only one that refuses a
    // client who did nothing wrong — so the message is written to be shown to
    // a player verbatim, not to be debugged. Counted over ADMITTED clients:
    // a socket that has connected but not said hello yet is not a player, and
    // treating it as one would let a scan of half-open connections lock a
    // match its friends are trying to join.
    //
    // A RESUME comes first, because it is not a new seat: the client is
    // already counted, and refusing it as "full" would be refusing someone
    // their own body. An unknown token (the grace ran out, the match was
    // rebuilt) falls through to an ordinary join — the client sees a new
    // pawn id and knows it was not resumed.
    const back = msg.resume ? [...clients.values()].find((c) => c.token === msg.resume) : undefined
    if (back) return resumeClient(back, sendRaw, close, link)
    if (config.maxClients !== undefined && clients.size >= config.maxClients)
      return refuse(`match full (${clients.size}/${config.maxClients})`)

    const id = nextClientId++
    const color = colorForClient(id)
    const joinTick = world.tick + 2
    // Spectator hubs (pawnDef null) join with pawnId -1 — the client maps
    // it to "no local pawn" and free-flies.
    const pawnId = pawnDef !== null ? nextEntityId++ : -1

    const client: Client = {
      id,
      send: sendRaw,
      close,
      color,
      joinTick,
      pawnId,
      lastSeenMs: now,
      lastRagdollMs: 0,
      flowBusyUntilMs: 0,
      lastResyncMs: 0,
      inputTick: -1,
      inputQueue: new Map(),
      interest: new Set(),
      stale: new Set(),
      leadMin: null,
      opSlack: Infinity,
      opSlackAtMs: 0,
      token: mintToken(),
      awaySinceMs: null,
      link,
    }

    broadcast({ t: 'join', client: id, color })
    if (pawnDef !== null) {
      // The client's chosen spawn params fill in first; the server's
      // identity (colors) is applied OVER them.
      const params = { ...msg.params, ...identity(id) }
      const spawnOp = scheduleAndBroadcast(
        { t: 'spawn', id: pawnId, def: pawnDef, pos: spawnPoint(id), rot: qIdent(), params, owner: id },
        joinTick,
      )
      scheduleAndBroadcast({ t: 'possess', id: pawnId, client: id, seat: PILOT_SEAT }, spawnOp.execTick)
    }

    // LITE (protocol v12): the physics snapshot of a running world is tens of
    // megabytes of static terrain and rock colliders — it killed a Durable
    // Object on every late join. The client re-spawns those; see
    // SimWorld.exportStateLite. Saves (above) keep the full snapshot.
    const state = world.exportStateLite()
    const ops = driver.exportPendingOps()
    clients.set(id, client)

    send(client, {
      t: 'welcome',
      clientId: id,
      color,
      joinTick,
      pawnId,
      clockTick,
      state,
      ops,
      peers: [...clients.values()].map((c) => ({ client: c.id, color: c.color })),
      resume: client.token,
    })
    log(`client ${id} joined (tick ${joinTick}, ${clients.size} online)`)
    return client
  }

  /**
   * The socket is gone but the player may not be (v12). Keep the client, its
   * pawn and everything it holds; stand the pawn on neutral input so it does
   * not run on with the last stick it was given; close whatever is left of
   * the socket; start the grace clock the sweep reads.
   */
  function goAway(c: Client, reason: string): void {
    if (!clients.has(c.id) || c.awaySinceMs !== null) return
    c.awaySinceMs = now
    const close = c.close
    c.send = () => {}
    c.close = () => {}
    c.link = {}
    c.inputQueue.clear()
    world.setInput(c.id, neutralInput())
    try {
      close()
    } catch {
      /* already closed */
    }
    log(`client ${c.id} away (${reason}) — holding its seat ${RESUME_GRACE_MS / 1000}s`)
  }

  /**
   * Rebind a client to a new socket — the same id, pawn and colour, a fresh
   * full welcome (state + pending ops), and per-connection bookkeeping reset
   * as for a joiner. Works whether or not the hub noticed the old socket die:
   * a half-open one is closed here, and its late close event no longer
   * matches `link`, so it cannot drop the client it used to carry.
   */
  function resumeClient(
    c: Client,
    sendRaw: (data: string | Uint8Array) => void,
    close: () => void,
    link: object,
  ): Client {
    const oldClose = c.close
    c.link = link
    c.send = sendRaw
    c.close = close
    try {
      oldClose()
    } catch {
      /* already closed */
    }
    c.awaySinceMs = null
    c.lastSeenMs = now
    c.inputTick = -1
    c.inputQueue.clear()
    // Everything re-enters interest, so every nearby entity gets its full
    // corrective again — the replica is rebuilt from the welcome anyway.
    c.interest.clear()
    c.stale.clear()
    c.leadMin = null
    c.opSlack = Infinity
    c.opSlackAtMs = 0
    send(c, {
      t: 'welcome',
      clientId: c.id,
      color: c.color,
      joinTick: c.joinTick,
      pawnId: c.pawnId,
      clockTick,
      state: world.exportStateLite(),
      ops: driver.exportPendingOps(),
      peers: [...clients.values()].map((p) => ({ client: p.id, color: p.color })),
      resume: c.token,
    })
    log(`client ${c.id} resumed (${clients.size} online)`)
    return c
  }

  function dropClient(c: Client, reason: string): void {
    if (!clients.has(c.id)) return
    clients.delete(c.id)
    broadcast({ t: 'leave', client: c.id })
    // Vacate seats first (vehicles must not stay occupied by a ghost), then
    // release everything the leaver held with OUR exact state — the hub is
    // the truth; a bare claim(null) would leave replicas on their own
    // jitter-delayed view.
    for (const ent of world.entities.values()) {
      let despawnAfter = false
      for (const [seatName, who] of Object.entries(ent.occupants)) {
        if (who === c.id) {
          scheduleAndBroadcast({ t: 'possess', id: ent.id, client: null, seat: seatName })
          if (ent.def.seats?.[seatName]?.despawnOnExit === true) despawnAfter = true
        }
      }
      if (despawnAfter) {
        scheduleAndBroadcast({ t: 'despawn', id: ent.id })
        continue
      }
      if (ent.authHolder === c.id) {
        const parts = [...ent.partIds.values()].map((bodyId) => {
          const rec = world.bodies.get(bodyId)!
          const t = rec.rb.translation()
          const q = rec.rb.rotation()
          return { pos: [t.x, t.y, t.z] as V3, rot: [q.x, q.y, q.z, q.w] as Q4 }
        })
        scheduleAndBroadcast({
          t: 'rest', id: ent.id, seq: ent.authSeq + 1, parts, awake: true,
          state: structuredClone(ent.state), rng: ent.rngState,
        })
      }
    }
    if (c.pawnId >= 0) {
      scheduleAndBroadcast({ t: 'possess', id: c.pawnId, client: null, seat: '' })
      scheduleAndBroadcast({ t: 'despawn', id: c.pawnId })
    }
    try {
      c.close()
    } catch {
      /* already closed */
    }
    log(`client ${c.id} left (${reason}, ${clients.size} online)`)
  }

  // --- Per-client messages -------------------------------------------------

  function handleMsg(c: Client, msg: ClientMsg): void {
    switch (msg.t) {
      case 'input': {
        // THE player→sim channel. Frames are STAMPED with the tick the
        // client simulated them for and BUFFERED to apply exactly there
        // (driver.onPreStep below) — latest-wins smeared one frame across
        // whole ticks, which diverged prediction on every mouse-look
        // change. A frame for an already-stepped tick falls back to
        // apply-now (a late client keeps moving); a lost frame just means
        // the previous one holds, as before.
        if (msg.tick <= c.inputTick) return // dup/reorder — drop
        c.inputTick = msg.tick
        // Arrival lead (ADR 0030): how early is this frame against the tick
        // we would step next? The window's MIN goes back in the pong — the
        // signal the client's run-ahead controller regulates.
        const lead = msg.tick - (world.tick + 1)
        c.leadMin = c.leadMin === null ? lead : Math.min(c.leadMin, lead)
        if (msg.tick <= world.tick) world.setInput(c.id, msg.frame)
        else c.inputQueue.set(msg.tick, msg.frame)
        break
      }
      case 'reqSpawn': {
        try {
          registry.get(msg.def)
        } catch {
          send(c, { t: 'error', message: `unknown def: ${msg.def}` })
          return
        }
        if (!msg.pos.every(Number.isFinite)) return
        scheduleAndBroadcast({
          t: 'spawn', id: nextEntityId++, def: msg.def,
          pos: msg.pos, rot: msg.rot, params: msg.params, owner: c.id,
        })
        break
      }
      case 'reqDespawn': {
        const ent = world.entities.get(msg.id)
        if (!ent) return
        // Protected defs are not deletable — losing the ground drops
        // everything into the void (and it autosaves that way).
        if (protectedDefs.has(ent.defName)) return
        // Unseat everyone first — despawning an occupied vehicle would
        // strand its riders as ghosted pawns with dangling seat state.
        for (const [seatName, who] of Object.entries(ent.occupants)) {
          scheduleAndBroadcast({ t: 'possess', id: ent.id, client: null, seat: seatName })
          const rider = clients.get(who)
          if (!rider || rider.pawnId < 0) continue
          scheduleAndBroadcast({ t: 'ghost', id: rider.pawnId, on: false })
          if (ent.def.seats?.[seatName]?.drives) {
            scheduleAndBroadcast({ t: 'possess', id: rider.pawnId, client: who, seat: PILOT_SEAT })
          }
        }
        scheduleAndBroadcast({ t: 'despawn', id: msg.id })
        break
      }
      case 'reqClaim': {
        // Interaction ownership (see the class comment): mark the hold so
        // the holder's replica predicts it snapshot-free. The hub keeps
        // simulating it regardless.
        const ent = world.entities.get(msg.id)
        if (!ent) {
          // A claim can OUTRUN its target's spawn (found by ADR 0031's
          // remote-reload test, latent since v7): clients simulate ahead of
          // the hub clock, so a script reacting to a spawn op the moment it
          // applies — the auto-pickup of a just-dropped gun — sends its
          // claim ticks before the hub applies that same op. Dropping it
          // here was silent AND permanent: takeAuthority's optimistic
          // latch is one-shot, so the replica held a phantom the hub never
          // confirmed. If the id is a spawn still in the pending list,
          // schedule the claim just BEHIND it — gated on the spawn's owner,
          // so nobody can pre-claim an entity another client is spawning.
          for (const p of driver.exportPendingOps()) {
            if (p.op.t === 'spawn' && p.op.id === msg.id && p.op.owner === c.id) {
              scheduleAndBroadcast({ t: 'claim', id: msg.id, holder: c.id, seq: 1 }, p.execTick + 1)
              break
            }
          }
          return
        }
        // Possession is an unbreakable grip; everything else goes to the taker.
        if (ent.possessedBy !== null && ent.possessedBy !== c.id) {
          // NEVER refuse silently: takeAuthority's optimistic latch is
          // one-shot, so a dropped claim strands the requester holding a
          // phantom — it stops applying this entity's stream forever, the
          // same wound as the spawn race above. The reachable case is a
          // RELEASE race (the mirror of that spawn race): a client running
          // ahead has already applied a pending unpossess, its script
          // legitimately took the now-neutral entity, and this hub tick
          // still sees the grip. A LOSING claim — naming the requester —
          // applied by their replica clears the latch and nothing else
          // (their next take retries and wins once the release lands here).
          // Targeted, not broadcast: for every other replica a losing claim
          // is a no-op by definition, so the shared op history is unchanged.
          //
          // Two verdict details that are load-bearing, both review-caught:
          // the claim seq is ZERO, not the hub's current authSeq — a replica
          // one possess behind the hub would read `authSeq(hub)` as a
          // WINNING claim and self-grant authority nobody else knows about;
          // seq 0 loses against every possible replica state (authSeq never
          // goes below 0) and still clears the latch through the losing
          // branch. And the exec tick is stamped FUTURE like every other op:
          // stamping the hub's own tick made the requester (running
          // ~run-ahead ahead) measure a huge negative op slack on this one
          // message and pin the shared adaptive op margin at its cap for
          // the whole match.
          send(c, {
            t: 'op',
            op: {
              seq: 0,
              execTick: world.tick + Math.ceil(opMargin),
              op: { t: 'claim', id: msg.id, holder: c.id, seq: 0 },
            },
          })
          return
        }
        if (ent.authHolder === c.id) return
        scheduleAndBroadcast({ t: 'claim', id: msg.id, holder: c.id, seq: ent.authSeq + 1 })
        break
      }
      case 'reqRest': {
        const ent = world.entities.get(msg.id)
        if (!ent || ent.authHolder !== c.id || ent.possessedBy !== null) return
        if (msg.parts.length !== ent.partIds.size) return
        // The holder's exact rested pose + script state, released to
        // neutral — the one validated client write (bounded: only what it
        // holds, only at rest). One shared truth beats a per-replica fork.
        scheduleAndBroadcast({ t: 'rest', id: msg.id, seq: ent.authSeq, parts: msg.parts, state: msg.state, rng: msg.rng })
        break
      }
      case 'reqResync': {
        // A hopelessly-behind client asks for a fresh snapshot — the
        // welcome payload minus identity. Rate-limited: exportState
        // serializes the whole world.
        if (now - c.lastResyncMs < 5000) {
          send(c, { t: 'error', message: 'resync rate-limited — retrying shortly' })
          return
        }
        c.lastResyncMs = now
        log(`client ${c.id} resync (tick ${world.tick})`)
        send(c, { t: 'resync', clockTick, state: world.exportStateLite(), ops: driver.exportPendingOps() })
        break
      }
      case 'reqJoint': {
        const entA = world.entities.get(msg.a.ent)
        const entB = world.entities.get(msg.b.ent)
        if (!entA || !entB || msg.a.ent === msg.b.ent) return
        if (!entA.partIds.has(msg.a.part) || !entB.partIds.has(msg.b.part)) return
        scheduleAndBroadcast({
          t: 'joint', jointId: nextJointId++, kind: msg.kind,
          a: msg.a, b: msg.b, anchorA: msg.anchorA, anchorB: msg.anchorB, axis: msg.axis, mate: msg.mate,
        })
        break
      }
      case 'reqUnjoint': {
        scheduleAndBroadcast({ t: 'unjoint', jointId: msg.jointId })
        break
      }
      case 'reqFreeze': {
        const ent = world.entities.get(msg.id)
        if (!ent || ent.possessedBy !== null) return
        scheduleAndBroadcast({ t: 'freeze', id: msg.id, on: msg.on })
        break
      }
      case 'reqSeat': {
        // Seat/ragdoll flows are multi-op sequences with in-flight delay —
        // guards read EXECUTED state, so debounce until the last flow lands
        // (otherwise crash+E in one tick can grant two seats).
        if (c.pawnId < 0) return // spectators don't sit
        if (now < c.flowBusyUntilMs) return
        const ent = world.entities.get(msg.id)
        if (!ent) return
        const sd = ent.def.seats?.[msg.seat]
        if (!sd) return
        if (ent.occupants[msg.seat] !== undefined) return // seat taken
        if (sd.drives && ent.possessedBy !== null) return
        // One seat per client, anywhere — no seat-hopping without unseating.
        for (const e of world.entities.values()) {
          for (const who of Object.values(e.occupants)) if (who === c.id) return
        }
        // Choreography lives in flows.ts, shared with the solo mirror.
        for (const op of seatEnterOps({ pawnId: c.pawnId, targetId: msg.id, seat: msg.seat, client: c.id, drives: sd.drives === true }))
          scheduleAndBroadcast(op)
        c.flowBusyUntilMs = now + 350
        break
      }
      case 'reqUnseat': {
        if (c.pawnId < 0) return
        if (now < c.flowBusyUntilMs) return
        for (const ent of world.entities.values()) {
          for (const [seatName, who] of Object.entries(ent.occupants)) {
            if (who !== c.id) continue
            const sd = ent.def.seats?.[seatName]
            for (const op of unseatOps({ pawnId: c.pawnId, targetId: ent.id, seatName, client: c.id, drives: sd?.drives === true, despawnOnExit: sd?.despawnOnExit === true }))
              scheduleAndBroadcast(op)
            c.flowBusyUntilMs = now + 350
            return
          }
        }
        break
      }
      case 'reqGear': {
        // Fit rules live in ONE place (world.validGear) — the solo mirror
        // applies the same. Only the wearer's own possessor may dress.
        const wearer = world.entities.get(msg.id)
        if (!wearer || wearer.possessedBy !== c.id) return
        if (!world.validGear(msg.id, msg.slot, msg.item)) return
        for (const op of gearOps({ wearerId: msg.id, slot: msg.slot, item: msg.item })) scheduleAndBroadcast(op)
        return
      }
      case 'reqRagdoll': {
        if (ragdollDef === null) return // crash-out disabled (schizo ADR 0027 norm)
        if (c.pawnId < 0) return
        if (now < c.flowBusyUntilMs) return
        const pawn = world.entities.get(c.pawnId)
        // Only a walking, unseated pawn can crash out — and not in a spam loop.
        if (!pawn || pawn.possessedBy !== c.id) return
        for (const e of world.entities.values()) {
          for (const who of Object.values(e.occupants)) if (who === c.id) return
        }
        if (now - c.lastRagdollMs < 1500) return
        c.lastRagdollMs = now
        const rec = world.bodies.get(pawn.partIds.values().next().value ?? -1)
        if (!rec) return
        const t = rec.rb.translation()
        const q = rec.rb.rotation()
        const lv = rec.rb.linvel()
        const rag = nextEntityId++
        // The requester's own velocity (when sent) beats our snapshot-stale
        // view — a killing shot's knock carries into the tumble.
        const vel: V3 = msg.vel ?? [lv.x, lv.y, lv.z]
        const params = {
          ...identity(c.id),
          ...(msg.deadTicks ? { deadTicks: msg.deadTicks } : {}),
          ...(msg.wound !== undefined ? { wound: msg.wound } : {}),
        }
        for (const op of ragdollOps({ pawnId: c.pawnId, ragId: rag, client: c.id, pos: [t.x, t.y, t.z], rot: [q.x, q.y, q.z, q.w], vel, ragdollDef, driveSeat: driveSeatOf(registry.get(ragdollDef)), params }))
          scheduleAndBroadcast(op)
        c.flowBusyUntilMs = now + 350
        break
      }
      case 'reqHit': {
        // A shot landed on the shooter's replica — sequence it so the
        // target's script reacts everywhere. Since ADR 0037 the shooter's
        // replica is the ONE resolver for its own shots (the hub no longer
        // duplicates them), which makes the source binding load-bearing
        // rather than cosmetic: the named source must be an entity THIS
        // client possesses or holds, or a hostile client could speak for
        // another player's gun — and an unbound source was also the door to
        // shooting on behalf of entities that cannot shoot. sequenceHit
        // re-checks the rest (target exists + opts in via onHit; amount/
        // impulse sane non-negatives — a negative amount would HEAL, and
        // NaN would poison script state; `>= 0` rejects both).
        const src = world.entities.get(msg.source)
        if (!src || (src.possessedBy !== c.id && src.authHolder !== c.id)) return
        const { t: _t, ...info } = msg
        sequenceHit(info)
        break
      }
      case 'reqDetach': {
        // A crash panel breaks off. The requester must hold the entity —
        // the same gate as any physical interaction. Idempotent op.
        const ent = world.entities.get(msg.id)
        if (!ent || ent.authHolder !== c.id) return
        scheduleAndBroadcast({ t: 'detach', id: msg.id, joint: msg.joint })
        break
      }
      case 'reqDefineDef': {
        const res = world.buildPrefab(msg.root)
        if ('error' in res) {
          send(c, { t: 'error', message: `prefab: ${res.error}` })
          return
        }
        scheduleAndBroadcast({ t: 'defineDef', name: `prefab_${nextDefId++}`, data: res.data })
        break
      }
      case 'heldAnim': {
        // Only what this client really holds, and never a possessed body —
        // the hub runs those scripts itself and owns their anim lane.
        const ent = world.entities.get(msg.id)
        if (!ent || ent.authHolder !== c.id || ent.possessedBy !== null) break
        ent.animFlags = msg.flags & 0xffff
        ent.animAction = msg.action & 0xff
        ent.animActionSeq = msg.actionSeq & 0xff
        // A wielded gun held still can be asleep, and an asleep entity is not
        // streamed — wake it so THIS change rides the next snapshot.
        for (const bodyId of ent.partIds.values()) world.bodies.get(bodyId)?.rb.wakeUp()
        break
      }
      case 'bye':
        // Graceful pagehide: seats vacate, holds rest, the pawn despawns
        // NOW — no ghost until the timeout sweep.
        dropClient(c, 'bye')
        break
      case 'ping': {
        // The v9 feedback lane (ADR 0030). Echo `sent` verbatim (the client
        // measures its own RTT — we never interpret its clock) with the
        // window's input-arrival lead; ingest the op-slack report, clamped
        // hard because it steers the shared op margin.
        if (typeof msg.sent === 'number' && Number.isFinite(msg.sent)) {
          // `margin` is diagnostic freight (v10): the dev panel names the
          // number every broadcast op is paying, so a "pickups feel late"
          // report can tell a wide margin from a slow link.
          send(c, { t: 'pong', sent: msg.sent, lead: c.leadMin, margin: Math.ceil(opMargin) })
          c.leadMin = null
        }
        if (typeof msg.opSlack === 'number' && Number.isFinite(msg.opSlack)) {
          c.opSlack = Math.max(-600, Math.min(600, msg.opSlack))
          c.opSlackAtMs = now
          onOpSlackReport(c.opSlack)
        }
        break
      }
      case 'hello':
        break
    }
  }

  // --- The pump: clock, substeps, broadcasts, sweeps -----------------------

  let t0: number | null = null
  let lastClockBroadcast = 0
  let lastTimeoutSweep = 0
  let lastSaveMs = 0
  let lastMarginDecay = 0
  const autosaveMs = (persist?.autosaveSec ?? 30) * 1000

  function pump(nowMs: number): void {
    now = nowMs
    if (t0 === null) {
      t0 = nowMs
      lastTimeoutSweep = nowMs
      lastSaveMs = nowMs
    }
    // Wall-clock accumulator → fixed-DT substeps. Don't trust the timer:
    // a DO's setInterval wakes at whatever rate it feels like; the target
    // is derived from elapsed time so the sim stays real-time and uniform.
    const target = BASE_TICK + Math.floor(((nowMs - t0) / 1000) * TICK_RATE)
    if (target > clockTick) clockTick = target
    if (clockTick - world.tick > MAX_CATCHUP_TICKS) {
      // Hopelessly behind (paused process, hibernated isolate): jump the
      // baseline instead of grinding — connected clients resync off the
      // clock broadcasts and snapshots either way.
      t0 = nowMs - ((world.tick - BASE_TICK + MAX_CATCHUP_TICKS) / TICK_RATE) * 1000
      clockTick = world.tick + MAX_CATCHUP_TICKS
      log(`clock jumped: sim was ${target - world.tick} ticks behind`)
    }
    driver.clockTick = clockTick
    driver.tryStep(MAX_CATCHUP_TICKS)

    if (clockTick - lastClockBroadcast >= 30) {
      lastClockBroadcast = clockTick
      broadcast({ t: 'clock', clockTick })
    }
    if (nowMs - lastTimeoutSweep > 2000) {
      lastTimeoutSweep = nowMs
      for (const c of [...clients.values()]) {
        if (c.awaySinceMs !== null) {
          if (nowMs - c.awaySinceMs > RESUME_GRACE_MS) dropClient(c, 'did not come back')
        } else if (nowMs - c.lastSeenMs > CLIENT_TIMEOUT_MS) goAway(c, 'timeout')
      }
    }
    // Op-margin tracking (ADR 0038): every fresh report implies the margin
    // that client actually NEEDS — the margin it was measured against minus
    // the slack it found, plus the target headroom — and this loop DECAYS
    // the shared margin toward the largest fresh need at a bounded slew.
    // Down only: raising is the fast attack's alone (onOpSlackReport fires
    // exactly once per report, at ingestion) — letting need raise here too
    // re-applied every squeezed report on each pass of its 5 s freshness
    // window and tripled the attack (a single −5 report widened 6→23
    // instead of 6→14). A quiet lane (no recent reports) proves nothing and
    // holds. An empty room resets: the widened margin existed for clients
    // who are gone.
    if (nowMs - lastMarginDecay > 1000) {
      lastMarginDecay = nowMs
      if (clients.size === 0) {
        opMargin = OP_STAMP_MARGIN_TICKS
      } else {
        let need = OP_STAMP_MARGIN_TICKS
        let fresh = 0
        for (const c of clients.values()) {
          if (nowMs - c.opSlackAtMs > 5000) continue
          fresh++
          need = Math.max(need, opMargin - c.opSlack + OP_SLACK_TARGET)
        }
        if (fresh > 0 && need < opMargin) {
          opMargin = Math.max(need, opMargin - OP_MARGIN_DECAY)
        }
      }
    }
    if (persist && nowMs - lastSaveMs > autosaveMs) {
      lastSaveMs = nowMs
      saveWorld()
    }
  }

  function connection(sendRaw: (data: string | Uint8Array) => void, close: () => void): HubConnection {
    let me: Client | null = null
    // This connection's identity — the thing a resumed client is bound to.
    const link = {}
    return {
      message(data: string | Uint8Array | ArrayBuffer): void {
        // A socket that lost its client to a newer one (the player resumed
        // elsewhere) is dead weight: say nothing on its behalf.
        if (me && me.link !== link) return
        if (me) me.lastSeenMs = now
        if (typeof data !== 'string') {
          // v4 clients send no binary; tolerate and ignore (an old client's
          // state packet, a probe). decodeStatePacket bounds the parse.
          decodeStatePacket(data instanceof Uint8Array ? data : new Uint8Array(data))
          return
        }
        let msg: ClientMsg
        try {
          msg = decodeClientMsg(data)
        } catch {
          close()
          return
        }
        if (!me) {
          if (msg.t === 'hello') me = handleHello(sendRaw, close, msg, link)
          return
        }
        handleMsg(me, msg)
      },
      closed(): void {
        // Not a drop any more (v12): the player keeps their seat for the
        // grace window. A deliberate leave says `bye` first, which drops at
        // once. Only the connection that currently owns the client counts.
        if (me && me.link === link) goAway(me, 'disconnected')
      },
    }
  }

  function stop(): void {
    saveWorld()
    for (const c of [...clients.values()]) dropClient(c, 'hub stopping')
  }

  log(
    `schizo hub created (tick ${TICK_RATE}Hz, protocol v${PROTOCOL_VERSION}, engine ${ENGINE_VERSION}, ` +
      `stamp ${stamp}${config.worldHash ? `, world ${config.worldHash}` : ''})`,
  )

  return { world, connection, pump, stop, clientCount: () => clients.size }
}
