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
export const CONTENT = '1d7f666e4d0ab8bd'

/** World seed for the solo/local sim. */
export const SEED = 7

/**
 * Players per match. Six is the game's own shape — a co-op survival run where
 * everybody can be named out loud and the base has one defensible perimeter —
 * not a platform ceiling: the DO measured 1.98 ms/tick at 319 bodies, so the
 * hub is nowhere near its limit.
 *
 * Enforced in exactly ONE place — the hub's hello door, via
 * `site/hub-config.ts` → `HubConfig.maxClients`. It counts admitted clients,
 * covers the node entry as well as the Durable Object, and refuses with a
 * sentence the client shows the player. Raising it is one edit here, but read
 * ADR 0028's note on interest radii first: the filter is sized to enclose the
 * horde's population band, not the player count.
 */
export const MAX_PLAYERS = 6

/** Hub save path (relative to the repo root), used by the server entry. */
export const PERSIST = 'site/data/world.json'
