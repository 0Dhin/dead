/**
 * The site's few constants, single-sourced so the browser client and the
 * server entry cannot drift apart. Dependency-free on purpose: the server
 * imports this in node, the client through vite.
 */

/** Hub WebSocket port. Must equal the engine's DEFAULT_PORT (protocol.ts) —
 *  the client's default dial uses that constant. */
export const WS_PORT = 8787

/** 'solo' ships zero netcode (static-asset hosting); 'match' dials the hub.
 *  Overridable per-tab with ?net=solo|match for local testing. */
export const NET: 'solo' | 'match' = 'solo'

/**
 * The world content stamp, gated at the hello door: a hub and client
 * running different sim code refuse each other AT THE DOOR instead of
 * desyncing later. `npm run check` recomputes the digest over the
 * sim-domain sources and FAILS with the paste-ready value when this
 * constant is stale — edit sim code, run check, paste. (Replaces the old
 * codegen-time worldHash.)
 */
export const CONTENT = '8ed9f18ae56604dd'

/** World seed for the solo/local sim. */
export const SEED = 7

/** Hub save path (relative to the repo root), used by the server entry. */
export const PERSIST = 'site/data/world.json'
