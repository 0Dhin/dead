/**
 * THE WORKERD SURFACE THE MATCH ENTRY USES — declared here, narrowly, on
 * purpose.
 *
 * WHY NOT `@cloudflare/workers-types`. That package is a GLOBAL script, not a
 * module: the only way to use it is `"types"`, and it then redefines Request,
 * Response, WebSocket and friends for the whole program. Our worker entry
 * reaches the sim graph (site/worker.ts → match-do.ts → hub-config.ts →
 * manifest.sim.ts), and that graph type-only-imports the client barrel by way
 * of `@schizo/body`'s index — so it needs the DOM lib, and DOM plus
 * workers-types in one program is a pile of duplicate-identifier errors.
 * Splitting it into a second tsconfig does not help: the split falls exactly
 * where the sim graph is, which is the part both programs need.
 *
 * So: DOM stays, and this file adds the handful of things workerd has that a
 * browser does not. The two runtimes agree on everything else we touch
 * (Request, Response, Headers, URL, WebSocket, crypto.randomUUID, the timers),
 * which is why the list is this short.
 *
 * WHAT THIS IS NOT: a safety net. Wrangler bundles with esbuild and does not
 * typecheck at all, so nothing here was ever what made the deploy correct —
 * `wrangler dev` and the deployed match are. Treat a mismatch between this
 * file and workerd as a bug in this file, and keep it to the surface actually
 * used: every line added here is a line that can drift.
 */

/** One match's Durable Object context — the subset match-do.ts calls. */
interface DurableObjectState {
  /**
   * Hand a socket to the runtime instead of holding it ourselves. The socket
   * then survives eviction of this isolate, which is what lets an idle DO
   * hibernate and stop billing (docs/platform.md). Messages arrive at the
   * class's `webSocketMessage` rather than an event listener.
   */
  acceptWebSocket(ws: WebSocket, tags?: string[]): void
  /** Every socket the runtime is holding for us, hibernation included. */
  getWebSockets(tag?: string): WebSocket[]
}

interface DurableObjectStub {
  fetch(request: Request): Promise<Response>
}

/** The Workers rate-limiting binding. `success: false` means over the limit. */
interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

/** `getByName(code)` is the whole matchmaker: one code, one live instance,
 *  globally. The type parameter names the class for readers; it carries no
 *  checking, because the stub's surface here is just `fetch`. */
interface DurableObjectNamespace<_T = unknown> {
  getByName(name: string): DurableObjectStub
}

/** `new WebSocketPair()` → [client, server]. The client half is returned to
 *  the browser in the 101; the server half is ours. */
declare const WebSocketPair: {
  new (): { 0: WebSocket; 1: WebSocket }
}

declare module 'cloudflare:workers' {
  export abstract class DurableObject<E = unknown> {
    constructor(ctx: DurableObjectState, env: E)
    protected ctx: DurableObjectState
    protected env: E
  }
}

// --- Augmentations of DOM types that workerd extends.

interface ResponseInit {
  /** The 101 handshake's other half. Browsers have no equivalent. */
  webSocket?: WebSocket | null
}

interface WebSocket {
  /** Per-connection state that survives hibernation, since our own memory
   *  does not. Structured-cloneable, and capped at 16 KiB by the runtime. */
  serializeAttachment(value: unknown): void
  deserializeAttachment(): unknown
}
