# Platform — Cloudflare, now and next

## Now: the solo site is static files

`npm run build` → `site/dist/`; `npm run preview` serves it through
workerd exactly as production will; `npm run deploy` ships it (needs
`npx wrangler login` first — interactive, yours). There is no Worker
script and no backend on purpose: a solo game is the sim running in the
player's browser, and static asset requests are free and unlimited —
hosting N solo sites costs the $5/month Workers Paid minimum, total.

Ceilings worth knowing: static assets cap at 25 MiB PER FILE. A model or
audio file over that is the signal for an R2 asset store, not for
splitting files.

## Now: main ships itself to dead.dhin.dev

The game is live at **https://dead.dhin.dev**. Nobody deploys it by hand:
**Cloudflare Workers Builds** watches `main` on `0Dhin/dead` and runs

```
build:  npm run green && npm run build
deploy: npx wrangler deploy
```

`npm run green` is the repo's own bar — typecheck, check, then the full
suite — and it runs BEFORE the build, so the gate is real: a red push
fails the build and the deploy never happens. The live site can only ever
be a commit that was green. Non-`main` branches take the stock
`npx wrangler versions upload` instead, which yields a preview URL without
touching production.

Two consequences of that shape worth remembering:

- **`/wrangler.jsonc` is at the repo root, not in `site/`.** Workers Builds
  reads the Worker name from the config in the directory it installs in,
  and that has to be the directory holding `package.json` and the lockfile.
  One config at the root serves both, and keeps the dashboard on the stock
  `npx wrangler deploy` with no `-c` path to drift.
- **The custom domain is config, not a dashboard click.** The
  `routes: [{ pattern: "dead.dhin.dev", custom_domain: true }]` entry makes
  wrangler own the DNS record and the certificate — a fresh account
  reproduces the whole deployment from this file. `dhin.dev` and
  `www.dhin.dev` belong to an unrelated worker; a subdomain custom domain
  neither reads nor disturbs them.

Node: the build image defaults to 24.x, which satisfies `engines.node`.
There is deliberately no `.node-version` file — it would also retarget
local toolchains, and pinning belongs in a `NODE_VERSION` build variable
if it is ever needed.

## Now: matches run on the Node entry

`npm run dev:server` (tsx `site/server.ts`) + tabs at `?net=match`. That
file is deliberately the ONLY place `node:`/`ws` appear — the hub itself
(`@schizo/server`) takes an injected transport, clock, and persistence.

## Next: the MatchDO — everything is already proven

The spike (2026-08-07, wrangler dev) ran the REAL world — engine + full
site content via `site/manifest.sim.ts` — inside a Durable Object:

| Measured | Result |
|---|---|
| Bundle | 2.5 MiB raw / **908 KiB gzip** (10 MiB limit — 11× headroom) |
| Boot (registry + world + bootstrap + wasm) | 47 ms |
| Step, 319 bodies incl. ragdoll dolls | **1.98 ms/tick** (16.7 ms budget — 8× headroom) |
| Determinism | `world.hash()` after 600 ticks **bit-identical** to the same run in Node: `5bea2945d7d3a073` |

That last row is the important one: a DO hub and browser clients compute
the same trajectories exactly, so prediction stays exact on Cloudflare.

### The Rapier-on-workerd recipe (the spike's hard-won part)

Neither stock Rapier build works as-is in workerd:

1. `@dimforge/rapier3d-deterministic-compat` compiles inline base64 at
   runtime — forbidden ("Wasm code generation disallowed by embedder") —
   and its exported `init()` IGNORES `module_or_path` in favor of the
   embedded bytes.
2. `@dimforge/rapier3d-deterministic` (bundler build) ESM-imports its
   `.wasm`, which workerd resolves to a bare `WebAssembly.Module`, so its
   `__wbg_set_wasm(namespace)` wiring gets garbage
   (`wasm.rawintegrationparameters_new is not a function`).

The fix — alias the compat package to this ~20-line shim in the DO
worker's wrangler config (`"alias": { "@dimforge/rapier3d-deterministic-compat": "./rapier-workerd.ts" }`;
both packages are already pinned at the same version in the root
package.json, so the wasm is byte-identical to what the glue expects):

```ts
// rapier-workerd.ts — Rapier for workerd
// @ts-expect-error — wrangler compiles .wasm imports to WebAssembly.Module
import wasmModule from '@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.wasm'
import * as bg from '@dimforge/rapier3d-deterministic/rapier_wasm3d_bg.js'
export * from '@dimforge/rapier3d-deterministic/rapier.js'

export async function init(_opts?: object): Promise<void> {
  const instance = new WebAssembly.Instance(wasmModule as WebAssembly.Module, {
    './rapier_wasm3d_bg.js': bg,
  })
  ;(bg as unknown as { __wbg_set_wasm(e: unknown): void }).__wbg_set_wasm(instance.exports)
}
```

The engine's loader (`engine/src/sim/physics.ts`) calls `init({})` only if
present, so the shim needs no engine changes. `xxhash-wasm` already ships
a `workerd` export condition — no work there.

### The MatchDO wrapper itself (~100 lines, unwritten)

One Durable Object = one match; `idFromName(matchId)` routes globally to
one live instance. The recipe, validated in production by an earlier
project of ours running the same shape:

1. **Substep, don't trust the timer** — already how `hub.pump(nowMs)`
   works: call it from an alarm/interval loop and the accumulator runs N
   fixed-DT substeps regardless of wake jitter.
2. **Hibernatable sockets**: `ctx.acceptWebSocket(ws)`, per-connection
   state via `serializeAttachment` (≤16 KB), wire each socket to
   `hub.connection(send, close)`.
3. **`ensureAlive()` on every wake**: an eviction kills the loop — rebuild
   hub + membership on any wake, driven by inbound messages AND a durable
   alarm watchdog.
4. **Stop the loop when the last player leaves** — the DO hibernates and
   populated matches are all you pay for (~1.4¢/match-hour at 8 players).
5. **Persistence**: implement `HubPersist` over `ctx.storage` instead of
   the fs adapter in `site/server.ts`.

## Explicitly out of scope (documented, not built)

Accounts, cloud saves, matchmaking, shared R2 assets, a portal — the
platform layer from schizo PLAN.md Part 7. Local-first design keeps the
door open; nothing in the kit assumes an account exists.
