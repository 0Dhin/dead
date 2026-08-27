/**
 * The site's few constants, single-sourced so the browser client and the
 * server entry cannot drift apart. Dependency-free on purpose: the server
 * imports this in node, the client through vite.
 */

/** Hub WebSocket port. Must equal the engine's DEFAULT_PORT (protocol.ts) —
 *  the client's default dial uses that constant. */
export const WS_PORT = 8787

/** 'solo' ships zero netcode (static-asset hosting); 'match' dials the hub.
 *  Overridable per-tab with ?net=solo|match for local testing — unless
 *  MULTIPLAYER below is false, which outranks all of it. */
export const NET: 'solo' | 'match' = 'solo'

/**
 * WHETHER THIS SITE HAS MULTIPLAYER AT ALL (ADR 0053) — the one switch, and
 * the reason there is only one.
 *
 * False PARKS it: `site/main.ts` forces solo and refuses `?net=match` and
 * `?match=CODE`, and `content/ui/hud/hud.view.ts` drops the Multiplayer tab
 * and the Home tab's Session row. Nothing is deleted — not the netcode, not
 * `packages/server`, not the Durable Object in wrangler.jsonc, and above all
 * not `site/test/*-online.test.ts`, which is the thing that keeps a parked
 * feature from rotting into a rewrite. Flip this back to true and it is a
 * match again.
 *
 * DELIBERATELY NOT a third `NET` mode. `NET` answers "where does authority
 * live for a tab that boots normally"; this answers "is that question even
 * askable". Folding them would make `NET: 'match'` mean two different things
 * depending on a second constant, which is exactly the shape that ships a
 * game with a dead Host button.
 *
 * IT FOLLOWS THE BRANCH, like everything else in this file: `main` deploys
 * deadaxe.com, so multiplayer is only public-off once this reaches `main`.
 *
 * WHAT THIS DOES NOT CLOSE, on purpose: `/match/*` still routes to the hub
 * (site/worker.ts). Nothing dials it — the client cannot be talked into it by
 * any URL — but the door is a deployment concern, and shutting it means a
 * `deleted_classes` migration to undo later for no saving. See ADR 0053.
 */
// Annotated `boolean` rather than left to infer `false`, which is not style:
// a literal type here narrows `net` to `'solo'` at every read site, and every
// `net === 'match'` in the codebase becomes a "no overlap" compile ERROR. The
// parked paths must keep type-checking — that is half of what makes flipping
// this back a flip. Same reason `NET` is annotated above.
export const MULTIPLAYER: boolean = false

/**
 * The world content stamp, gated at the hello door: a hub and client
 * running different sim code refuse each other AT THE DOOR instead of
 * desyncing later. `npm run check` recomputes the digest over the
 * sim-domain sources and FAILS with the paste-ready value when this
 * constant is stale — edit sim code, run check, paste. (Replaces the old
 * codegen-time worldHash.)
 */
export const CONTENT = '4ab7f0256224a395'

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
