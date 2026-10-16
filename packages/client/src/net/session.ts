import { PUPPET_LEAD_TICKS, SimWorld, TICK_RATE, type InputFrame, type Q4, type Registry, type SpawnParams, type V3 } from '@schizo/engine'
import { JitterBuffer, NetDriver, ENGINE_VERSION, OP_EXEC_DELAY_TICKS, PROTOCOL_VERSION, decodeServerMsg, decodeStatePacket, encodeMsg, type ClientMsg } from '@schizo/engine/net'
import { ClockEstimator } from './clock'
import { Predictor } from './predict'
import { RunAhead } from './runahead'

/** Re-exported so `createApp` can reach the default hub port through the SAME
 *  dynamic import that pulls the session — a static import of
 *  `@schizo/engine/net` would drag the entire wire into solo bundles. */
export { DEFAULT_PORT } from '@schizo/engine/net'

/** ms of hub silence, in a VISIBLE tab, that means the socket is dead. The
 *  hub sends a clock every 0.5 s and a pong every 1 s, so 5 s is ten missed
 *  messages — never a slow link, always a broken one. */
const STALL_MS = 5000
/** ms the session keeps trying to resume before giving up — just under the
 *  hub's 40 s RESUME_GRACE_MS, past which the seat is gone anyway. */
const RESUME_WINDOW_MS = 38_000

/**
 * Online session (v4 authoritative model): the server owns the world; this
 * client sends one input frame per tick, predicts locally (its own sim, same
 * code), and reconciles against the server's snapshot stream (sender 0)
 * through a jitter buffer with error smoothing. Ops (spawns, possession,
 * structural facts) ride the ordered reliable lane, stamped with the
 * server's own exec tick.
 */

export interface NetSimParams {
  lagMs: number
  jitterMs: number
  lossPct: number
}

export interface OnlineGame {
  world: SimWorld
  clientId: number
  pawnId: number
  /** Connected peer client ids (HUD count). Peer OUTFIT colors ride the
   *  protocol but land as spawn params on each pawn — nothing reads them
   *  here, so they are not stored. */
  peers: Set<number>
  netSim: NetSimParams
  /** Request a fresh authoritative snapshot now (also fires automatically
   *  when hopelessly behind or hash-desynced). */
  resync(): void
  /** A resync request is in flight (HUD: "resyncing…"). */
  resyncing(): boolean
  /** Snapshots re-imported this session (HUD diagnostics). */
  resyncCount(): number
  /** Predictor reconciliation corrections so far — the "my screen jerked"
   *  counter: 0 while prediction is confirmed; climbing means the authority
   *  keeps disagreeing with the local pawn (HUD shows it live). */
  corrections(): number
  reqSpawn(def: string, pos: V3, rot: Q4, params?: SpawnParams): void
  reqDespawn(id: number): void
  reqJoint(
    kind: 'fixed' | 'revolute' | 'spherical',
    a: { ent: number; part: string },
    b: { ent: number; part: string },
    anchorA: V3,
    anchorB: V3,
    axis?: V3,
    mate?: boolean,
  ): void
  reqUnjoint(jointId: number): void
  reqFreeze(id: number, on: boolean): void
  /** Save-as-prefab: the server serializes the island rooted here. */
  reqDefineDef(root: number): void
  /** Server error/notice surface (e.g. prefab rejections) — set by the app. */
  onServerNotice: ((text: string) => void) | null
  /** The connection is GONE (hub restart, timeout after a frozen tab, network
   *  drop). Fired once; the world keeps stepping locally underneath. The app
   *  decides the policy — the kit's default rejoins by reloading, because a
   *  silently-offline tab is a parallel universe that still takes input: the
   *  most confusing failure shape there is, now twice over. */
  onClosed: (() => void) | null
  /** The socket dropped and the session is rejoining AS ITSELF (resume
   *  token, v12) — true when that starts, false when it lands. `onClosed`
   *  only fires if it cannot: the grace ran out, or the hub came back as a
   *  different match. The app shows a banner; nothing reloads. */
  onReconnecting: ((on: boolean) => void) | null
  /** Step the sim to the clock edge, sampling input per tick. Call per frame. */
  update(sampleInput: () => InputFrame): void
  renderAlpha(): number
  behindTicks(): number
  playoutTicks(): number
  heldCount(): number
  /** The continuous clock estimate (the ?smoothdebug probe reads it to
   *  detect render time-base jumps). */
  clockNow(): number
  /** Clock corrections > ¼ tick: count + last signed magnitude (ticks). */
  clockCorrections(): { count: number; last: number }
  /** Smoothed round-trip time to the hub (ms), or null before the first
   *  pong. Measured entirely client-side off the ping's echoed timestamp. */
  rttMs(): number | null
  /** The live adaptive run-ahead (ticks) — RUN_AHEAD_TICKS on a LAN,
   *  climbing with RTT so input frames keep arriving early (ADR 0030). */
  runAheadTicks(): number
  /** The hub's live op stamp margin (ticks; null before the first pong) —
   *  the scheduling delay every broadcast op pays, named so a "pickups feel
   *  late" report can tell a wide margin from a slow link (ADR 0038). */
  opMarginTicks(): number | null
}

export async function connectOnline(
  url: string,
  registry: Registry,
  netSim: NetSimParams,
  onWorldReady: (world: SimWorld) => void,
  /** Client-chosen spawn params for its pawn — sent in the
   *  hello so the HUB spawns the pawn at the right size (the hub owns spawns
   *  online, so the offline-only spawnParams path can't reach it). */
  spawnParams?: SpawnParams,
  /** The manifest's gen-time world content hash — the hub refuses a
   *  mismatch at the door (mixed hub/client builds desync; schizo ADR 0011). */
  worldHash?: string,
  /** Things the APP cares about that the protocol does not. */
  opts: {
    timeoutMs?: number
    /**
     * The hub refused us AT THE DOOR, with its reason — protocol, engine,
     * world content, or capacity. Called before the close that follows, which
     * is otherwise all the caller sees.
     *
     * Every one of those messages is written to be read by a person ("match
     * full (6/6)"), and until this existed every one of them was dropped on
     * the floor here and reported to the player as "server unreachable". A
     * full match and a dead hub are not the same problem and must not read
     * like the same problem.
     */
    onRefused?: (reason: string) => void
    /**
     * Join INTO this world instead of making one: the running solo world is
     * re-pointed at the hub and the welcome's snapshot imported over it
     * (SimWorld.importState announces every removal, so the render pools stay
     * coherent). It is how a title screen enters a match without a reload —
     * and a reload is what costs a phone its fullscreen and landscape lock.
     * Untouched unless the welcome arrives.
     */
    world?: SimWorld
  } = {},
): Promise<OnlineGame | null> {
  // 10 s, not 2.5: a phone on cellular opening a cold match (a Durable Object
  // boot, then a ~190 kB welcome) routinely took longer than 2.5 s, and every
  // miss read as "server unreachable" and started over from nothing.
  const timeoutMs = opts.timeoutMs ?? 10_000
  let sendReliable: (m: ClientMsg) => void = () => {}
  // The MATCH replica leads its stream puppets (ADR 0039): remote bodies are
  // drawn a few eased ticks up their own slope, clawing back part of the
  // transit + playout + send-interval age a puppet always carries. Session
  // policy, not a world default — solo has no puppets and raw-world tests
  // want exact playback. Feel-gated like every lead: watch it live
  // (docs/RULES.md C2) and set 0 here to A/B it away.
  const world = opts.world ?? (await SimWorld.create({ registry, puppetLead: PUPPET_LEAD_TICKS }))

  return new Promise((resolve) => {
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch {
      resolve(null)
      return
    }
    ws.binaryType = 'arraybuffer'
    /** When the hello left — the welcome's arrival time against it is the
     *  first RTT estimate, seeding the run-ahead so a fresh joiner starts
     *  at the right lead instead of rubber-banding while the loop climbs. */
    let helloSentMs = 0
    let settled = false
    const fail = (): void => {
      if (!settled) {
        settled = true
        resolve(null)
        try {
          ws.close()
        } catch {
          /* noop */
        }
      }
    }
    const timer = setTimeout(fail, timeoutMs)
    ws.onerror = fail
    ws.onclose = fail
    ws.onopen = () => {
      helloSentMs = performance.now()
      ws.send(
        encodeMsg({ t: 'hello', version: PROTOCOL_VERSION, engine: ENGINE_VERSION, params: spawnParams, world: worldHash }),
      )
    }

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return
      const msg = decodeServerMsg(ev.data)
      // A refusal arrives as `error` and is immediately followed by the hub
      // closing us, so hand it up before `onclose` turns this into a bare null.
      if (msg.t === 'error') {
        opts.onRefused?.(msg.message)
        return
      }
      if (msg.t !== 'welcome') return
      clearTimeout(timer)
      settled = true
      const early: Array<string | ArrayBuffer> = []
      ws.onmessage = (ev2) => early.push(ev2.data as string | ArrayBuffer)

      // Rebind this replica's identity + authority hooks, then import.
      world.reconfigure({
        localClient: msg.clientId,
        onLocalTake: (entityId) => sendReliable({ t: 'reqClaim', id: entityId }),
        onLocalRest: (entityId, parts, state, rng) => sendReliable({ t: 'reqRest', id: entityId, parts, state, rng }),
        onLocalSeatRequest: (entityId, seat) => sendReliable({ t: 'reqSeat', id: entityId, seat }),
        onLocalUnseat: () => sendReliable({ t: 'reqUnseat' }),
        onLocalGearRequest: (id, slot, item) => sendReliable({ t: 'reqGear', id, slot, item }),
        onLocalRagdoll: (opts) => sendReliable({ t: 'reqRagdoll', ...opts }),
        onLocalHitRequest: (req) => sendReliable({ t: 'reqHit', ...req }),
        onLocalDetach: (id, joint) => sendReliable({ t: 'reqDetach', id, joint }),
        // An adopted solo world arrives with LocalAuthority's settings: a held
        // script's spawns went through ITS sequencer, and it had no puppet
        // lead. A replica routes neither locally.
        ...(opts.world ? { puppetLead: PUPPET_LEAD_TICKS, onHeldScriptSpawn: undefined, onHeldScriptDespawn: undefined } : {}),
      })
      // An adopted world is already wired to the render pools.
      if (!opts.world) onWorldReady(world)
      world.importState(msg.state)
      const driver = new NetDriver(world)
      driver.clockTick = msg.clockTick
      for (const op of msg.ops) driver.scheduleOp(op)
      // Late-op policy attaches AFTER the welcome ops install: relative to a
      // just-imported snapshot "late" can't mean divergence (the snapshot is
      // the base those ops assume). From here on it can — see below.
      driver.onLateOp = () => {
        // v4: a late op just applies next tick. The transient divergence it
        // causes (we ran the op at a different tick than the server) is
        // healed by the continuous snapshot stream — no resync needed.
      }
      const peers = new Set(msg.peers.map((p) => p.client))
      /** The server's snapshot stream (sender 0) through one playout buffer.
       *  Both replaced wholesale on resync — buffered packets and predicted
       *  poses predate the snapshot. */
      /** The buffer's rare-event evidence lane, same precedent as the resync
       *  warns below: a big fast-attack means a stall was just absorbed, and
       *  naming it is how the next "one player twitches" report gets data. */
      const pinLogged = (j: JitterBuffer): JitterBuffer => {
        j.onPin = (from, to, delay, pktTick) =>
          console.warn(`[jitter] playout ${from}→${to}: packet tick ${pktTick} arrived ${delay}t late — stall absorbed`)
        return j
      }
      let jitter = pinLogged(new JitterBuffer())
      let predictor = new Predictor()
      // The join fast-forward + first-render stalls (shader compile, world
      // upload) queue seconds of packets the catch-up then steps past —
      // their delay is our boot, not the network. Same taint the run-ahead
      // gets below, on the buffer that was missing it.
      jitter.taint(world.tick + 120)

      sendReliable = (m: ClientMsg): void => {
        if (ws.readyState === WebSocket.OPEN) ws.send(encodeMsg(m))
      }

      // --- Clock estimate: server-corrected, locally advanced — and
      // C0-continuous: corrections SLEW instead of snapping, so renderAlpha
      // never time-warps a frame (NCP-9; see ClockEstimator).
      const clock = new ClockEstimator(msg.clockTick)
      // --- Adaptive run-ahead (ADR 0030): seeded from the hello→welcome
      // round trip, then driven by the hub's pong `lead` reports. Advanced
      // beside the clock so its slew rides the same wall-time base.
      const runAhead = new RunAhead(performance.now() - helloSentMs)
      let rtt: number | null = null
      /** Latest hub-reported op stamp margin (pong.margin) — diagnostic. */
      let opMargin: number | null = null
      /** Min op-arrival slack since the last ping (ticks; negative = late).
       *  Reported so the hub can widen its op stamp margin — the other half
       *  of running ahead (see OP_STAMP_MARGIN_TICKS). */
      let opSlackMin = Infinity
      /** SELF-INFLICTED catch-up bursts (join fast-forward, tab-back, a
       *  run-ahead ramp) deliver a clump of stamped frames at once — the
       *  clump's earliest frames measure a near-zero lead at the hub that
       *  says nothing about the network. Taint the report window a burst
       *  falls in and skip acting on its pong, or one join burst latches a
       *  permanent +2 of run-ahead nobody needed (the trim band never sees
       *  it again). A genuinely slow network shows up in CLEAN windows too,
       *  so nothing real is masked — confirmation just waits one ping. The
       *  KNOWN jumps taint explicitly (the welcome fast-forward here, the
       *  resync below); the step-count catch is for the rest, with its
       *  threshold high enough that an honestly slow render (2–4 ticks per
       *  frame at 15–30 fps) keeps its adaptation — that clumping is a real
       *  arrival pattern the controller SHOULD compensate. */
      let burstTainted = true
      let leadSkips = 0
      /** Consecutive frames the catch-up guard tripped — distinguishes a
       *  transient stall (taint the buffer) from a chronically slow machine
       *  (its clumped arrivals are honest signal; see the guard below). */
      let slowFrames = 0
      let lastNow = performance.now()
      const advanceClock = (): void => {
        const now = performance.now()
        const dt = (now - lastNow) / 1000
        clock.advance(dt)
        runAhead.advance(dt)
        lastNow = now
      }

      // --- Resync: when the sim is hopelessly behind the clock (a machine
      // that can't hold 60 Hz owes ticks forever; a long tab-hide owes
      // thousands) or the server flags a hash desync, grinding through the
      // backlog is a death spiral — each catch-up burst steals the frame
      // budget that caused the debt. Instead re-import a fresh authoritative
      // snapshot (the late-join path, mid-session): one import heals ALL
      // accumulated lag and divergence.
      const RESYNC_BEHIND_TICKS = 120 // 2 s of debt — normal hiccups stay well under
      const RESYNC_COOLDOWN_MS = 10_000 // needing it more often = deeper problem; don't spam snapshots
      let resyncPending = false
      let resyncSentMs = 0
      let lastResyncReqMs = 0
      let resyncsDone = 0
      const requestResync = (): void => {
        const now = performance.now()
        // resyncPending is a WEDGE if nothing clears it (a dropped reply, a
        // rate-limited request the hub used to ignore silently): the budget
        // throttle below would idle the session at 2 ticks/frame forever.
        // A pending request older than 4 s is presumed lost — retry
        // (NCP-5; the cooldown still bounds the request rate).
        if (resyncPending && now - resyncSentMs > 4000) resyncPending = false
        if (resyncPending || now - lastResyncReqMs < RESYNC_COOLDOWN_MS) return
        resyncPending = true
        resyncSentMs = now
        lastResyncReqMs = now
        sendReliable({ t: 'reqResync' })
      }

      // --- Stepping. The frame loop drives this via update(); in a HIDDEN
      // tab rAF stops entirely, so the message path pumps it instead (WS
      // handlers are not throttled in background tabs) — otherwise a
      // backgrounded client stops streaming what it holds and freezes its
      // entities on everyone else's screen.
      let sampler: (() => InputFrame) | null = null
      const stepToward = (target: number): void => {
        driver.clockTick = target
        const behind = driver.clockTick - world.tick
        if (behind > RESYNC_BEHIND_TICKS) requestResync()
        // While a snapshot is in flight, idle along instead of grinding the
        // backlog — the import will jump the world to the clock edge anyway.
        // The normal budget is deliberately HUMANE: a wake-from-frozen tab
        // used to grind up to 240 ticks (~0.5 s of physics) in ONE frame,
        // stalling the frame it was recovering in — visible as seconds of
        // violent warping right after every tab switch. 24/frame still
        // out-runs any real deficit (a 45 fps machine owes 15 ticks/s and
        // recovers instantly) while a genuinely huge debt crosses the
        // resync threshold and takes the one-import path instead.
        const budget = resyncPending ? 2 : 24
        let guard = 0
        while (world.tick < driver.clockTick && guard++ < budget) {
          const frame = sampler!()
          world.setInput(msg.clientId, frame)
          // One input frame per tick to the authority — the only channel a
          // player has into the server's sim. Latest-wins there, so a frame
          // lost in a catch-up burst just holds the previous one.
          sendReliable({ t: 'input', tick: world.tick + 1, frame })
          driver.tryStep(1)
        }
        // 4+, not 2: a 30 fps render honestly steps 2/frame and its
        // pair-clumped arrivals are a real timing fact the controller should
        // see; 4 in one call only happens on the self-inflicted jumps.
        if (guard > 4) {
          burstTainted = true
          // …and the jitter buffer must go blind across the same burst: the
          // backlog it is about to measure was queued during OUR stall. A
          // GC pause or tab stall otherwise pins playout at its cap, and the
          // stand-down from a false pin was the long-standing "one player
          // keeps twitching" — per-machine, because the stalls are.
          //
          // But only for a TRANSIENT stall. A machine rendering below
          // ~12 fps honestly owes 5+ ticks every frame — re-arming the
          // taint each frame would blind the buffer permanently on exactly
          // the machine most likely to need it (review-caught). Sustained
          // slow stepping is that machine's real arrival pattern, the same
          // reasoning that set the guard threshold above an honest 30 fps.
          if (slowFrames++ < 20) jitter.taint(world.tick + 60)
        } else {
          slowFrames = 0
        }
      }
      const stepToClock = (): void => {
        advanceClock()
        // RUN AHEAD of the hub clock: the input frame for tick K must
        // ARRIVE before the hub steps K, and at equal clocks that is a
        // per-tick coin flip — every lost race applies a one-tick-old
        // frame, which diverges prediction on any input that changes per
        // tick (mouse-look). Running ahead turns the race into a margin;
        // since v9 the margin ADAPTS to the measured arrival lead
        // (net/runahead.ts) instead of assuming LAN latency, and the hub's
        // op stamp margin adapts with it so ops stay future under it.
        stepToward(Math.floor(clock.est + runAhead.ra))
      }
      const pumpIfHidden = (): void => {
        if (!sampler || typeof document === 'undefined' || !document.hidden) return
        advanceClock()
        // Pump BEHIND the clock edge by the op margin: hidden, the WS
        // message path is the only stepper, and binary state packets can
        // arrive AHEAD of op messages queued behind them in the throttled
        // task queue — stepping to the edge turns those ops late (observed
        // 83 ticks late in a throttled tab). Nothing renders while hidden,
        // so trading a margin of stream freshness keeps ops on time.
        const target = Math.floor(clock.est) - OP_EXEC_DELAY_TICKS
        if (target - world.tick > TICK_RATE / 2) stepToward(target)
      }

      /** Last anim word sent per held entity — `heldAnim` goes out on change. */
      const heldAnimSent = new Map<number, number>()
      driver.onPostStep = (tick) => {
        // Record this tick's predicted poses — the pawn AND everything this
        // replica holds (the driven vehicle!) — THEN drain due snapshots: a
        // snapshot for tick T reconciles against the poses predicted at T.
        if (msg.pawnId >= 0) predictor.record(world, msg.pawnId)
        const heldIds: number[] = []
        for (const ent of world.entities.values()) {
          if (ent.id !== msg.pawnId && world.effectiveHolder(ent) === msg.clientId) heldIds.push(ent.id)
        }
        predictor.recordHeld(world, heldIds)
        // The held items' anim lane, up to the hub on change (protocol v12,
        // `heldAnim`): our replica is the only one running their scripts.
        for (const id of heldIds) {
          const ent = world.entities.get(id)
          if (!ent || ent.possessedBy !== null) continue
          const key = ent.animFlags + ent.animAction * 0x10000 + ent.animActionSeq * 0x1000000
          if (heldAnimSent.get(id) === key) continue
          heldAnimSent.set(id, key)
          sendReliable({ t: 'heldAnim', id, flags: ent.animFlags, action: ent.animAction, actionSeq: ent.animActionSeq })
        }
        if (heldAnimSent.size > heldIds.length) {
          for (const id of heldAnimSent.keys()) if (!heldIds.includes(id)) heldAnimSent.delete(id)
        }
        for (const pkt of jitter.drain(tick)) {
          for (const e of pkt.entities) {
            if (e.entityId === msg.pawnId) {
              // A SEATED pawn is derived from its vehicle (the mount-snap
              // pass owns its placement) — reconciling it would drag the
              // capsule against the pin whenever the trucks disagree, at
              // exactly the moment the vehicle lane below is healing that
              // disagreement. One healer per body.
              const pawn = world.entities.get(msg.pawnId)
              if (pawn && world.ownerSeatOf(pawn) === null) predictor.reconcile(world, msg.pawnId, e, pkt.tick)
            } else if (world.entities.get(e.entityId) !== undefined && world.effectiveHolder(world.entities.get(e.entityId)!) === msg.clientId) {
              // Held entities: snapshots skip them in applyEntityState (the
              // holder check) — the vehicle reconcile is their healing lane.
              predictor.reconcileHeld(world, e.entityId, e, pkt.tick)
            } else {
              world.applyEntityState(e.entityId, pkt.sender, e.parts, e.flags, e.aimPitch, e.state, e.action, e.actionSeq, e.tone, e.first)
            }
          }
        }
      }

      const game: OnlineGame = {
        world,
        clientId: msg.clientId,
        pawnId: msg.pawnId,
        peers,
        netSim,
        reqSpawn: (def, pos, rot, params) => sendReliable({ t: 'reqSpawn', def, pos, rot, params }),
        reqDespawn: (id) => sendReliable({ t: 'reqDespawn', id }),
        reqJoint: (kind, a, b, anchorA, anchorB, axis, mate) =>
          sendReliable({ t: 'reqJoint', kind, a, b, anchorA, anchorB, axis, mate }),
        reqUnjoint: (jointId) => sendReliable({ t: 'reqUnjoint', jointId }),
        reqFreeze: (id, on) => sendReliable({ t: 'reqFreeze', id, on }),
        reqDefineDef: (root) => sendReliable({ t: 'reqDefineDef', root }),
        onServerNotice: null,
        onClosed: null,
        onReconnecting: null,
        resync: () => requestResync(),
        resyncing: () => resyncPending,
        resyncCount: () => resyncsDone,
        corrections: () => predictor.corrections,
        update(sampleInput: () => InputFrame) {
          sampler = sampleInput
          stepToClock()
        },
        renderAlpha() {
          return world.tick >= Math.floor(clock.est) ? clock.est - Math.floor(clock.est) : 1
        },
        behindTicks: () => Math.max(0, Math.floor(clock.est) - world.tick),
        playoutTicks() {
          return jitter.playoutTicks
        },
        heldCount() {
          let n = 0
          for (const ent of world.entities.values()) {
            if (world.effectiveHolder(ent) === msg.clientId) n++
          }
          return n
        },
        clockNow: () => clock.est,
        clockCorrections: () => ({ count: clock.corrections, last: clock.lastCorrection }),
        rttMs: () => rtt,
        runAheadTicks: () => runAhead.ra,
        opMarginTicks: () => opMargin,
      }

      /** After a whole-world import (a resync, or a resume's welcome): stale
       *  scheduled ops and buffered packets predate the snapshot — the hub's
       *  pending list replaces the former — and the clock jumps to the hub's. */
      const resetAfterImport = (ops: Parameters<NetDriver['reset']>[0], clockTick: number): void => {
        driver.reset(ops)
        driver.clockTick = clockTick
        clock.reset(clockTick)
        lastNow = performance.now()
        jitter = pinLogged(new JitterBuffer())
        jitter.taint(world.tick + 240) // the rejoin backlog is not signal either
        predictor = new Predictor()
        burstTainted = true // the rejoin fast-forward is not a network signal
        resyncPending = false
        heldAnimSent.clear() // re-announce what we hold to the hub's fresh view
      }

      const handleData = (data: string | ArrayBuffer): void => {
        if (typeof data !== 'string') {
          const pkt = decodeStatePacket(new Uint8Array(data))
          if (pkt) jitter.push(pkt, world.tick)
          pumpIfHidden()
          return
        }
        const m = decodeServerMsg(data)
        switch (m.t) {
          case 'op':
            // How much room did this op arrive with? (ticks until its exec
            // tick; negative = late.) The min since the last ping rides up in
            // the next one — the hub's op-margin feedback (ADR 0030).
            opSlackMin = Math.min(opSlackMin, m.op.execTick - world.tick)
            driver.scheduleOp(m.op)
            break
          case 'pong': {
            const sample = performance.now() - m.sent
            rtt = rtt === null ? sample : rtt * 0.8 + sample * 0.2
            if (typeof m.margin === 'number') opMargin = m.margin
            if (leadSkips > 0) leadSkips--
            else if (m.lead !== null) runAhead.onLead(m.lead)
            break
          }
          case 'join':
            peers.add(m.client)
            break
          case 'leave':
            peers.delete(m.client)
            break
          case 'clock':
            // Catch-up + the never-outrun-the-hub rule, banked as a SLEWED
            // correction (ClockEstimator) — a snap here was the rhythmic
            // ADS hitch under network jitter.
            clock.correct(m.clockTick)
            break
          case 'resync': {
            // Fresh authoritative snapshot: tear down and rebuild (see
            // SimWorld.importState — live-world imports announce every body
            // removal so the render pools stay coherent). Stale scheduled
            // ops and jitter-buffered packets predate the snapshot — drop
            // both; the server's pending list replaces the former.
            // preserveLocalHeldState: the hub's copies of what WE hold froze
            // at our claim — a plain import would wipe our own pawn's script
            // state (dropping the equipped weapon) and every held entity's
            // progress (schizo ADR 0012).
            try {
              world.importState(m.state, { preserveLocalHeldState: true })
            } catch (err) {
              // A half-torn world limps worse than a late retry: surface it,
              // clear the pending flag (the 4 s timeout would anyway), and
              // ask again — the next snapshot re-runs the full teardown.
              console.error('resync import failed — retrying:', err)
              resyncPending = false
              game.onServerNotice?.('resync failed — retrying')
              requestResync()
              break
            }
            resetAfterImport(m.ops, m.clockTick)
            resyncsDone++
            console.warn(`resynced with server at tick ${world.tick}`)
            game.onServerNotice?.('resynced with server')
            break
          }
          case 'error':
            console.error('server:', m.message)
            game.onServerNotice?.(m.message)
            break
          case 'welcome':
            break
        }
        pumpIfHidden()
      }

      // --- Inbound net-condition simulator: delay + jitter on everything,
      // loss on the unreliable (binary state) lane only. The RELIABLE lane
      // must keep its FIFO order even under jitter — the whole protocol
      // assumes it (a reordered op delivered after the resync that
      // supersedes it would be dropped forever → artificial desyncs in the
      // very tool used to test desyncs) — so string deliveries are
      // monotonic; only the drop-tolerant binary lane reorders.
      let lastStringDeliverMs = 0
      const dispatch = (data: string | ArrayBuffer): void => {
        if (netSim.lagMs <= 0 && netSim.jitterMs <= 0 && netSim.lossPct <= 0) {
          handleData(data)
          return
        }
        if (typeof data !== 'string' && Math.random() * 100 < netSim.lossPct) return
        const delay = netSim.lagMs + Math.random() * netSim.jitterMs
        if (typeof data === 'string') {
          const at = Math.max(performance.now() + delay, lastStringDeliverMs)
          lastStringDeliverMs = at
          setTimeout(() => handleData(data), Math.max(0, at - performance.now()))
        } else {
          setTimeout(() => handleData(data), delay)
        }
      }

      for (const data of early) dispatch(data)
      early.length = 0
      // --- Liveness + RESUME (protocol v12). The hub talks constantly — a
      // clock every half second, a pong every second, snapshots at 20 Hz —
      // so silence while visible means the socket is dead even if the browser
      // has not said so: a phone hopping Wi-Fi→cellular leaves a half-open
      // TCP connection that can take a minute to report `close`. Either way
      // the session rejoins AS ITSELF with the welcome's token: same client,
      // same pawn, the world re-imported exactly as a resync does. No reload,
      // so a phone keeps its fullscreen and its landscape lock. `onClosed`
      // (the app's last resort) fires only when that is impossible.
      let lastRecvMs = performance.now()
      let token = msg.resume ?? null
      let ping: ReturnType<typeof setInterval> | null = null
      let reconnecting = false
      let gaveUp = false
      let lostAtMs = 0
      const giveUp = (why: string): void => {
        if (gaveUp) return
        gaveUp = true
        reconnecting = false
        console.warn(`server connection lost for good — ${why}`)
        game.onServerNotice?.('connection lost')
        game.onReconnecting?.(false)
        game.onClosed?.()
      }
      const live = (sock: WebSocket): void => {
        sock.onmessage = (ev2) => {
          lastRecvMs = performance.now()
          dispatch(ev2.data as string | ArrayBuffer)
        }
        sock.onclose = () => lost('socket closed')
        sock.onerror = null
        // 1 s, not the old 2: the ping is the v9 feedback cadence (RTT sample,
        // lead report, op-slack report), and both adaptation loops converge in
        // a couple of cycles — still a rounding error of bandwidth.
        if (ping !== null) clearInterval(ping)
        ping = setInterval(() => {
          const visible = typeof document === 'undefined' || !document.hidden
          if (visible && performance.now() - lastRecvMs > STALL_MS) {
            lost(`no word from the hub for ${STALL_MS / 1000}s`)
            return
          }
          if (burstTainted) {
            burstTainted = false
            leadSkips++
          }
          sendReliable({
            t: 'ping',
            sent: performance.now(),
            ...(Number.isFinite(opSlackMin) ? { opSlack: opSlackMin } : {}),
          })
          opSlackMin = Infinity
        }, 1000)
      }
      const lost = (why: string): void => {
        if (ping !== null) clearInterval(ping)
        ping = null
        // Silence the dead socket for good: a half-open one may still cough
        // up a late frame or a late close, and neither may touch this session.
        const dead = ws
        dead.onmessage = null
        dead.onclose = null
        dead.onerror = null
        try {
          dead.close()
        } catch {
          /* already gone */
        }
        if (gaveUp || reconnecting) return
        if (token === null) return giveUp('the hub offered no resume')
        // Keep the world stepping locally underneath so the scene never
        // freezes; the resume's import jumps it back to hub truth.
        reconnecting = true
        lostAtMs = performance.now()
        console.warn(`server connection lost (${why}) — resuming`)
        game.onReconnecting?.(true)
        void resumeLoop(0)
      }
      const resumeLoop = async (attempt: number): Promise<void> => {
        if (gaveUp) return
        if (performance.now() - lostAtMs > RESUME_WINDOW_MS) return giveUp('the hub did not take us back in time')
        if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** (attempt - 1), 3000)))
        const verdict = await resumeOnce()
        if (verdict === 'retry') void resumeLoop(attempt + 1)
      }
      const resumeOnce = (): Promise<'done' | 'retry'> =>
        new Promise((done) => {
          let sock: WebSocket
          try {
            sock = new WebSocket(url)
          } catch {
            done('retry')
            return
          }
          sock.binaryType = 'arraybuffer'
          let settled = false
          let refusal: string | null = null
          const fail = (): void => {
            if (settled) return
            settled = true
            try {
              sock.close()
            } catch {
              /* noop */
            }
            // A refusal at the door (a new deploy changed the world, or the
            // protocol) will refuse every retry the same way.
            if (refusal !== null) {
              giveUp(refusal)
              done('done')
            } else done('retry')
          }
          const timer = setTimeout(fail, timeoutMs)
          sock.onerror = fail
          sock.onclose = fail
          sock.onopen = () => {
            sock.send(
              encodeMsg({
                t: 'hello',
                version: PROTOCOL_VERSION,
                engine: ENGINE_VERSION,
                params: spawnParams,
                world: worldHash,
                resume: token ?? undefined,
              }),
            )
          }
          sock.onmessage = (ev) => {
            if (typeof ev.data !== 'string') return
            const m = decodeServerMsg(ev.data)
            if (m.t === 'error') {
              refusal = m.message
              return
            }
            if (m.t !== 'welcome') return
            clearTimeout(timer)
            settled = true
            if (gaveUp) {
              sock.close()
              done('done')
              return
            }
            if (m.clientId !== msg.clientId || m.pawnId !== msg.pawnId) {
              // Taken in as somebody NEW — the match we left is gone (the grace
              // ran out, or the hub restarted). Our identity cannot be carried
              // over, so hand the seat back and let the app decide.
              try {
                sock.send(encodeMsg({ t: 'bye' }))
                sock.close()
              } catch {
                /* noop */
              }
              giveUp('the match we were in has ended')
              done('done')
              return
            }
            try {
              world.importState(m.state, { preserveLocalHeldState: true })
            } catch (err) {
              console.error('resume import failed — retrying:', err)
              sock.close()
              done('retry')
              return
            }
            resetAfterImport(m.ops, m.clockTick)
            ws = sock
            token = m.resume ?? token
            peers.clear()
            for (const p of m.peers) peers.add(p.client)
            lastRecvMs = performance.now()
            live(sock)
            reconnecting = false
            console.warn(`resumed as client ${m.clientId} at tick ${world.tick}`)
            game.onReconnecting?.(false)
            done('done')
          }
        })
      // A tab coming back from the background may hold a queue of frames the
      // OS sat on; give them a moment to land before calling the socket dead.
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (!document.hidden) lastRecvMs = performance.now()
        })
      }
      live(ws)
      // Best-effort goodbye: the hub frees our seats/holds NOW instead of
      // holding them through the resume grace (no ghost "2 online").
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => sendReliable({ t: 'bye' }))
      }
      resolve(game)
    }
  })
}
