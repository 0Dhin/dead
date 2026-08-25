import { handleAccount, isAccountPath } from './account/handle'
import { MatchDO, type Env } from './match-do'

/**
 * THE WORKER ENTRY — matches, and the account door.
 *
 * Scoped by `run_worker_first: ["/match/*", "/account/*"]` in wrangler.jsonc.
 * Everything else is static assets, served without running this, which is
 * why hosting the solo game stays free. A path that is neither is a
 * mistake and gets a 404 — never a Durable Object.
 *
 * That single-worker shape has a property worth naming, because it deletes a
 * whole class of bug: the client and the hub SHIP IN THE SAME DEPLOY. A
 * player can no longer be served one build and dial another, so the CONTENT
 * stamp mismatch the hello door exists to catch cannot happen in production.
 * It survives only in local dev, where `npm run dev:server` and the browser
 * are two processes you restart by hand.
 */

/**
 * Match codes. Uppercase, and drawn from an alphabet with no `0/O` and no
 * `1/I`, because the failure mode of a code is somebody reading it out loud
 * over voice chat. Four to eight characters; the client mints four.
 *
 * The code IS the routing key — `getByName(code)` resolves to one live
 * Durable Object anywhere on earth — so it is also the entire security model
 * for now. Guessing a short code and landing in a stranger's match is a real
 * (if minor) hazard; it is what Phase 4's rate limit is for, and later a
 * wallet-bound `resolvePlayer` (ADR 0049). Worth remembering before this is
 * advertised as private.
 */
const MATCH_PATH = /^\/match\/([^/]+)\/?$/
const CODE = /^[A-Z2-9]{4,8}$/

/** Who is asking. Anonymous per match today; a `wallet:<address>` later. */
export interface PlayerRef {
  id: string
}

/**
 * THE AUTH SEAM for a MATCH JOIN. Wallet login (ADR 0049) is a different
 * door — `/account/*` — because a match is still a fresh world that ends
 * when the last player leaves, and the gold is already shared without
 * binding the socket. When that lands, this reads the proof off the
 * request, returns `wallet:<address>`, and the 401 path below is already
 * wired. Until then: mint an anonymous id, refuse nobody.
 */
async function resolvePlayer(_request: Request, _env: Env): Promise<PlayerRef | null> {
  return { id: crypto.randomUUID() }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const pathname = new URL(request.url).pathname
    if (isAccountPath(pathname)) return handleAccount(request, env)

    const path = MATCH_PATH.exec(pathname)
    if (!path) return new Response('not found', { status: 404 })

    const code = path[1].toUpperCase()
    if (!CODE.test(code)) {
      return new Response('bad match code — 4-8 characters, A-Z and 2-9', { status: 400 })
    }
    // Checked HERE as well as in the DO so a stray GET never spins up a
    // Durable Object (and a world) just to be told it wanted a socket.
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected a websocket upgrade', { status: 426 })
    }
    // The last gate before a request can CREATE a world (wrangler.jsonc's
    // ratelimits). Keyed by address because there is nothing better to key by
    // yet — that is the same gap `resolvePlayer` below is shaped to close.
    // `?? ''` buckets every address-less caller together, which is the right
    // way round: local dev shares one bucket, and so would anything spoofing
    // its way out of one.
    const limited = await env.MATCH_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') ?? '' })
    if (!limited.success) {
      return new Response('too many match joins — wait a minute', { status: 429 })
    }

    const player = await resolvePlayer(request, env)
    if (!player) return new Response('unauthorized', { status: 401 })

    const headers = new Headers(request.headers)
    headers.set('x-player-id', player.id)
    return env.MATCH.getByName(code).fetch(new Request(request, { headers }))
  },
}

export { MatchDO }
