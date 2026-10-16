import { DurableObject } from 'cloudflare:workers'
import { createHub, type Hub, type HubConnection } from '@schizo/server'
import { matchHubConfig } from './hub-config'

/**
 * ONE MATCH = ONE DURABLE OBJECT (ADR 0029, docs/platform.md).
 *
 * `idFromName(code)` routes every player holding the same code to the same
 * live instance, anywhere on earth. That is the entire matchmaker — there is
 * no directory, no lobby service, and nothing to keep consistent.
 *
 * This file is the DO half of what `site/server.ts` is for node: transport,
 * clock, persistence. The world's policy is neither's — it lives once in
 * `site/hub-config.ts` so the two entries cannot drift into different games.
 * The hub itself never learns which one is hosting it (RULES N6).
 *
 * The 2026-08-07 spike proved the hard part before a line of this existed:
 * the real world, engine plus full site content, boots in 47 ms inside a DO,
 * steps 319 bodies in 1.98 ms against a 16.7 ms budget, and hashes
 * bit-identical to the same run in node after 600 ticks. Determinism survives
 * the move, so client prediction stays exact against a hub on Cloudflare.
 */

export interface Env {
  MATCH: DurableObjectNamespace<MatchDO>
  /** Per-IP brake on match creation — see wrangler.jsonc. */
  MATCH_LIMIT: RateLimit
  /** Optional. DAS NFT verify + hybrid RPC prefer Helius when present. */
  HELIUS_KEY?: string
  HELIUS_API_KEY?: string
  HELIUS_RPC_URL?: string
  SOLANA_RPC_URLS?: string
  SOLANA_RPC_URL?: string
  SOLANA_READ_FANOUT?: string
  /** Axe origin for the shared gold read. Defaults in site/account/gold.ts. */
  AXE_ACCOUNT_URL?: string
  SCHIZODIO_COLLECTION?: string
}

/** ms — the pump interval, matching site/server.ts. It is deliberately far
 *  below the 16.7 ms tick: `hub.pump` derives its target from elapsed time and
 *  substeps a fixed DT, so an over-eager caller costs nothing and a late one
 *  is caught up. Four keeps wake jitter well under one tick. */
const PUMP_MS = 4

/** Pumps before the one-shot clock probe logs (≈1 s). See `pump()` — this is
 *  how we find out, from production logs, which clock we actually got. */
const CLOCK_PROBE_PUMPS = 250

/** ms an emptied match is kept alive for a resuming player: the hub's 40 s
 *  RESUME_GRACE_MS plus a margin, and still under a DO's ~70 s idle eviction. */
const MATCH_HOLD_MS = 45_000

export class MatchDO extends DurableObject<Env> {
  private hub: Hub | null = null
  private booting: Promise<Hub> | null = null
  private readonly conns = new Map<WebSocket, HubConnection>()
  private loop: ReturnType<typeof setInterval> | null = null
  /** The emptied match's pending end — see `drop`. */
  private endTimer: ReturnType<typeof setTimeout> | null = null

  /** The clock handed to `hub.pump` — monotonic, ours, and not necessarily
   *  the wall clock. See `pump()`. */
  private clockMs = 0
  private lastRealMs = 0
  private pumps = 0
  private probeRealMs = 0

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    // WOKEN FROM EVICTION WITH SOCKETS STILL ATTACHED. Hibernatable sockets
    // outlive the isolate; the world does not, and a match keeps no save
    // (`persist: null` below), so there is nothing to resume INTO — those
    // players are holding a pipe to a world that no longer exists.
    //
    // Say so and hang up. The client's `onClosed` reloads and rejoins, which
    // starts a fresh match — jarring, and honest, and the stated cost of
    // choosing no persistence. Silently accepting their input frames into a
    // world rebuilt underneath them would be the same event with the truth
    // removed.
    //
    // On the first `fetch` of a cold DO there are no sockets yet, so this
    // costs nothing in the normal case. A live match cannot reach here at
    // all: the loop below is a running timer, and a DO with a timer pending
    // is never evicted.
    for (const ws of ctx.getWebSockets()) ws.close(1012, 'the match ended — rejoin to start a new one')
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected a websocket upgrade', { status: 426 })
    }
    // NO CAPACITY CHECK HERE, deliberately. The hub's hello door owns the
    // player cap (`maxClients`, site/hub-config.ts) and is the only thing that
    // should: it counts ADMITTED clients, it covers the node entry too, it has
    // a test, and it answers with a sentence a player can read.
    //
    // A 409 here looked like a cheap optimisation and was a second definition
    // of "full" with a hole in it — `getWebSockets()` counts every accepted
    // socket, hello or not, so six connections that never introduce themselves
    // would lock a match its friends are trying to join. The saving was one
    // round trip. (The socket a refused player opens is still closed by the
    // hub, with the reason, which the client now shows.)

    // Somebody came back (or arrived) inside the hold: the match stays.
    if (this.endTimer !== null) clearTimeout(this.endTimer)
    this.endTimer = null
    const hub = await this.ensureHub()
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]

    this.ctx.acceptWebSocket(server)
    // The Privy seam's far end: the worker resolved who this is, and it rides
    // the socket rather than our memory so it survives hibernation. Nothing
    // reads it yet — see `resolvePlayer` in site/worker.ts for the plan.
    server.serializeAttachment({ playerId: request.headers.get('x-player-id') ?? null })

    this.conns.set(
      server,
      hub.connection(
        (data) => {
          // A send can land on a socket the runtime has already torn down;
          // that is a closed connection, not an error worth unwinding a tick
          // for. `webSocketClose` does the bookkeeping.
          try {
            server.send(data)
          } catch {
            /* gone */
          }
        },
        () => {
          try {
            server.close(1000, 'closed by the hub')
          } catch {
            /* already gone */
          }
        },
      ),
    )
    return new Response(null, { status: 101, webSocket: client })
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    const conn = this.conns.get(ws)
    // No connection for a live socket means the constructor's eviction path
    // just closed it. Drop the message rather than booting a world for it.
    if (!conn) return
    // THE LOOP STARTS HERE, not on connect, and the difference is a bill.
    // A timer is what keeps a Durable Object resident, so starting one the
    // moment a socket is accepted means anything that opens a connection and
    // then says nothing holds this match — and its ~0.56¢/hour — open
    // indefinitely. The hub's own idle sweep cannot help: it drops ADMITTED
    // clients, and a socket that never said hello never became one.
    //
    // Starting on the first inbound message needs no second timeout policy to
    // go stale beside the hub's. It is also just the truer statement: the sim
    // should run because somebody is playing, not because somebody connected.
    // The hello itself is handled synchronously inside `conn.message` below,
    // so a client is welcomed on this very call — the loop only advances the
    // world, and there is no world worth advancing for an empty room.
    this.startLoop()
    conn.message(typeof message === 'string' ? message : new Uint8Array(message))
  }

  webSocketClose(ws: WebSocket): void {
    this.drop(ws)
  }

  webSocketError(ws: WebSocket): void {
    this.drop(ws)
  }

  private drop(ws: WebSocket): void {
    const conn = this.conns.get(ws)
    if (!conn) return
    this.conns.delete(ws)
    conn.closed()
    // LAST ONE OUT ENDS THE MATCH. Stopping the timer is what lets the DO
    // hibernate, and hibernation is why only POPULATED matches cost anything
    // (~1.5¢ per match-hour at six; an empty code is free). It is also the
    // "every match is fresh" rule in code: the world goes with the last
    // player, so returning to the same code later starts a new one.
    //
    // …BUT NOT ON THE SPOT (protocol v12). A phone that locks its screen or
    // hops Wi-Fi to cellular drops its socket and comes back seconds later
    // with a resume token; if it was the only one here, ending at once threw
    // away the world it was coming back to. The hub holds an away player's
    // seat for its grace window, so the match is held just past it.
    if (this.conns.size === 0) {
      if (this.endTimer !== null) clearTimeout(this.endTimer)
      this.endTimer = setTimeout(() => {
        this.endTimer = null
        if (this.conns.size === 0) this.endMatch()
      }, MATCH_HOLD_MS)
    }
  }

  private ensureHub(): Promise<Hub> {
    if (this.hub) return Promise.resolve(this.hub)
    // Two players can race the 47 ms boot. Latching the PROMISE rather than
    // the hub is what makes the second one wait for the first one's world
    // instead of building a second one over it.
    if (!this.booting) {
      this.booting = createHub(
        // No save, by design: a match is one run against the horde, and its
        // base is the thing you defend for that run. Nothing here writes to
        // ctx.storage, so a match has no storage bill and no retention
        // problem — and a DO restart ends the match (see the constructor).
        matchHubConfig({ persist: null }),
      )
        .then((hub) => {
          this.hub = hub
          return hub
        })
        .catch((err: unknown) => {
          // Clear the latch, or a single failed boot is permanent: every later
          // join would await this same rejected promise and get the same error
          // until the DO happens to be evicted. Rare — this is wasm init and
          // world bootstrap — but "this match code is broken forever" is not a
          // failure mode to leave to chance.
          this.booting = null
          throw err
        })
    }
    return this.booting
  }

  private startLoop(): void {
    if (this.loop !== null) return
    this.clockMs = 0
    this.lastRealMs = 0
    this.pumps = 0
    this.probeRealMs = 0
    this.loop = setInterval(() => this.pump(), PUMP_MS)
  }

  private endMatch(): void {
    if (this.loop !== null) clearInterval(this.loop)
    this.loop = null
    this.hub?.stop()
    this.hub = null
    this.booting = null
  }

  /**
   * THE CLOCK, which is the one thing about this file that is not obvious.
   *
   * Workers freeze `Date.now()` between I/O as a Spectre mitigation: it
   * returns the time of the last I/O and does not advance while code runs.
   * `hub.pump` derives its tick target from elapsed time, so a frozen clock
   * would not make the sim slow — it would make it STOP, with every client
   * connected and nothing moving.
   *
   * In practice a populated match is a firehose of inbound I/O (every client
   * sends an input frame every tick), so the clock should advance. But "should"
   * is not a foundation for a fixed-timestep sim, and it is specifically not
   * something local development can check: under `wrangler dev` timers advance
   * regardless of I/O, which is why the 2026-08-07 spike could not have caught
   * this and did not.
   *
   * So the clock we hand the hub is OURS. It takes the real delta whenever the
   * wall clock actually moved, and the interval's nominal period whenever it
   * did not. Correct under either runtime behaviour, and the failure mode of
   * the fallback is the right one for a deterministic co-op sim: everyone runs
   * slow together, nobody desyncs. `hub.pump` clamps its own catch-up, so a
   * long stall cannot spiral into a grind.
   *
   * The probe below answers the question from production logs rather than
   * leaving it open: one line per match, ~1 s in, saying which clock we got.
   */
  private pump(): void {
    const hub = this.hub
    if (!hub) return

    const real = Date.now()
    const delta = this.lastRealMs === 0 ? PUMP_MS : real - this.lastRealMs
    this.lastRealMs = real
    this.clockMs += delta > 0 ? delta : PUMP_MS

    if (this.pumps === 0) this.probeRealMs = real
    if (++this.pumps === CLOCK_PROBE_PUMPS) {
      const wall = real - this.probeRealMs
      const nominal = CLOCK_PROBE_PUMPS * PUMP_MS
      console.log(
        `[match] clock probe: ${CLOCK_PROBE_PUMPS} pumps, wall ${wall} ms, nominal ${nominal} ms, sim ${this.clockMs} ms` +
          (wall === 0 ? ' — FROZEN, running on the nominal fallback' : ''),
      )
    }

    hub.pump(this.clockMs)
  }
}
