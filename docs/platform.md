# Platform — Cloudflare, now and next

## Now: one worker, two halves

`npm run build` → `site/dist/`; `npm run preview` serves it through
workerd exactly as production will; `npm run deploy` ships it (needs
`npx wrangler login` first — interactive, yours).

**Solo is still static files, and still the cheap half**: the sim runs in
the player's browser and static asset requests are free and unlimited, so
hosting N solo players costs the $5/month Workers Paid minimum, total.
The Worker script exists only for `/match/*` and `/account/*`, carved out
by `assets.run_worker_first` — every other path is served without running
code at all. `/account/*` is the wallet login and the shared-gold read
([ADR 0049](decisions/0049-a-wallet-is-the-account.md)); it does not mint
a Durable Object.

That single-worker shape buys one thing worth naming: **the client and the
hub ship in the same deploy**, so a player cannot be served one build and
dial another. The CONTENT-stamp mismatch the hello door exists to catch is
impossible in production; it survives only in local dev, where the hub and
the browser are two processes you restart by hand.

Ceilings worth knowing: static assets cap at 25 MiB PER FILE. A model or
audio file over that is the signal for an R2 asset store, not for
splitting files. (Today's largest is `body.vrm` at 3.3 MB; `site/dist` is
7.3 MB whole.)

## Now: two branches, two Workers, no hands

The game is live at **https://deadaxe.com**, and **nobody deploys it by hand
any more.** Cloudflare Workers Builds watches `0Dhin/dead` — twice, once per
Worker:

| | Worker `dead` | Worker `dead-akuma` |
|---|---|---|
| Branch | `main` | `akuma` |
| Serves | deadaxe.com + www | akuma.deadaxe.com |
| Build | `npm run green && npm run build` | same |
| Deploy | `npx wrangler deploy --env=""` | `npx wrangler deploy -e akuma` |
| Root dir | `/` | `/` |
| Non-production branch builds | off | off |

`npm run green` is the repo's own bar — typecheck, check, then the full suite
— and it runs **before** the build, so the gate is real: a red push fails the
build and the deploy step never runs. The live site can only ever be a commit
that was green. That protection lives in the ordering of those two commands,
not in any GitHub setting, which is what makes it dependable.

**Until 2026-08-17 none of this existed.** Workers Builds had never been
connected — 0 GitHub check runs, 0 deployments, every Cloudflare deployment
`Source: Unknown (deployment)` — which is exactly how `e482552` reached `main`
with a stale CONTENT stamp and a failing typecheck. The pipeline was described
in this file for weeks before it was true. It is true now; `npm run deploy`
stays for emergencies and silently overwrites whatever the pipeline last
shipped.

### Why akuma is a second WORKER and not a branch preview

Because Cloudflare says it cannot be, twice:

> "Preview URLs are not generated for Workers that implement a Durable Object"

> "You cannot currently configure Preview URLs to run on a subdomain other
> than workers.dev."

We are a Durable Object host and we wanted a subdomain. `wrangler.jsonc`'s
`env.akuma` therefore builds a whole second Worker, and the block repeats
itself because wrangler does not inherit bindings into an environment (the
file says which and why).

The consolation is worth having: a separate Worker is a separate **Durable
Object namespace**, so `akuma.deadaxe.com/?match=ABCD` and
`deadaxe.com/?match=ABCD` are two different worlds that cannot see each other
— verified, not assumed. No client change makes that true; `site/main.ts`
derives the hub from `location.host`.

Two consequences of the single-config shape worth remembering:

- **`/wrangler.jsonc` is at the repo root, not in `site/`.** Workers Builds
  reads the Worker name from the config in the directory it installs in,
  and that has to be the directory holding `package.json` and the lockfile.
  One config at the root serves both, and keeps the dashboard off any `-c`
  path that could drift. Note the deploy command is `--env=""`, not bare:
  once any environment exists, a bare `wrangler deploy` is ambiguous and
  warns, and production is the last place to leave that standing.
- **The custom domain is config, not a dashboard click.** The
  `routes: [{ pattern: "deadaxe.com", custom_domain: true }, …]` entries make
  wrangler own the DNS records and the certificates — a fresh account
  reproduces the whole deployment from this file. `deadaxe.com` is registered
  through Cloudflare Registrar, so its zone was already in the account and the
  apex was ours to claim outright. `www` is a second custom domain rather than
  a redirect rule, to keep the whole deployment in one file; swap it for a
  Redirect Rule the day one canonical host matters more than that.
  **`dead.dhin.dev` is retired**, not redirected. Cloudflare does not document
  what happens to a custom domain dropped from the config, so it was checked:
  `wrangler deploy` REMOVES it, DNS record included — the old hostname went
  NXDOMAIN on the deploy that dropped it, with no dashboard step.

Node: the build image defaults to 24.x, which satisfies `engines.node`.
There is deliberately no `.node-version` file — it would also retarget
local toolchains, and pinning belongs in a `NODE_VERSION` build variable
if it is ever needed.

## Now: matches run in a Durable Object

**One match = one DO, addressed by its code** — `getByName(code)` routes
everyone holding it to the same live instance, anywhere. That is the whole
matchmaker; there is no directory ([ADR 0029](decisions/0029-a-match-is-a-durable-object.md)).

```
deadaxe.com/?match=PARTY7   →  wss://deadaxe.com/match/PARTY7
                            →  site/worker.ts    (code, auth seam, rate limit)
                            →  site/match-do.ts  (sockets, clock, the hub)
```

| File | Job |
|---|---|
| `site/worker.ts` | The front door. `/account/*` is the wallet/gold door (ADR 0049). `/match/*` validates the code, resolves the player (`resolvePlayer` — still anonymous per match), rate-limits, routes to the DO. |
| `site/match-do.ts` | One match. Hibernatable sockets → `hub.connection`, a 4 ms pump loop → `hub.pump`, the cap, `persist: null`. |
| `site/hub-config.ts` | The world's policy, shared by the DO and the node entry so they cannot drift into different games. |
| `site/rapier-workerd.ts` | The wasm shim below. |
| `site/server.ts` | Still the LOCAL loop: node + `ws`, and a save file. The only place `node:`/`ws` appear. |

Two things a reader should not have to discover:

- **A match is fresh and ends when the last player leaves.** No persistence,
  so no storage bill and no retention policy — and a DO restart mid-match ends
  that match. Stated cost, not a bug.
- **The clock is the DO's own, not the wall's.** Workers freeze `Date.now()`
  between I/O, and `wrangler dev` does NOT reproduce that — so `pump()` takes
  the real delta when it moves and the nominal period when it does not, and
  logs a one-shot probe saying which it got. **Measured in production:**
  `250 pumps, wall 996 ms, nominal 1000 ms` — the clock advances fine, because
  input frames are constant I/O. The fallback is insurance, not the norm.
  See ADR 0029.

Local: `wrangler dev` → two tabs at `localhost:8788/?match=TEST`. Or
`npm run dev` (vite, 5173) + `npm run dev:server` and `?net=match` with no
code, which stays the fast iteration path.

### What the spike proved first

(2026-08-07, wrangler dev) The REAL world — engine + full site content via
`site/manifest.sim.ts` — inside a Durable Object:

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

The fix — alias the compat package to the ~20-line
[`site/rapier-workerd.ts`](../site/rapier-workerd.ts), which instantiates the
bundler build by hand and hands the exports back to its own glue. Both
packages are pinned at the SAME version in package.json (0.19.3), which is
what makes the wasm byte-identical to the glue that expects it.

The engine's loader (`engine/src/sim/physics.ts`) calls `init({})` only if
present, so the shim needs no engine changes. `xxhash-wasm` already ships
a `workerd` export condition — no work there.

## What a match costs

A DO bills 128 MB of assumed memory × wall-clock, plus **incoming** WebSocket
messages at a 20:1 ratio. Outbound is free; so is bandwidth.

| | per match-hour, 6 players |
|---|---|
| Duration | 3600 s × 0.125 GB = 450 GB-s → **$0.0056** |
| Requests | 6 × 60 Hz input = 360 msg/s ÷ 20 = 64,800/h → **$0.0097** |
| **Total** | **≈ 1.5¢ per match-hour** |

Included monthly: 400,000 GB-s (≈888 match-hours) and 1M requests
(≈15 match-hours). **Requests bind first**, and the 60 Hz input lane is why.
At 1,000 match-hours/month the bill is roughly $10 over the $5 base. Empty
matches cost nothing — the loop stops when the last player leaves.

The lever, when it ever matters: batching input to 20 Hz sends (three frames
per message) cuts the request cost ~3×.

## Which Cloudflare services this uses, whole

| Service | Why |
|---|---|
| **Workers Paid** ($5/mo) | The floor. Everything rides on it. |
| **Static Assets** | The game client. Free and unlimited. |
| **Durable Objects** (SQLite classes) | The match. Included in Workers Paid. |
| **Rate Limiting binding** | `MATCH_LIMIT`, 100/min per IP on `/match/*`. No accounts means nothing else brakes match creation. Per-COLO, not global — a speed bump, not a wall. |
| **Workers Builds** | The green-gated deploy from `main`. |
| **Registrar + DNS** | `deadaxe.com`. |

**Deliberately unused, so nobody adds them "just in case":** R2 (the largest
asset is 3.3 MB against a 25 MiB cap), KV, D1, Queues, Hyperdrive. A
quick-play directory would have wanted a second DO class; match codes mean it
does not exist. Shared gold does not use Hyperdrive either — it is a read of
Axe's existing Postgres through `https://axe.schizod.io/api/account/me`
(ADR 0049), so two games cannot dual-write one balance.

`HELIUS_KEY` is a Worker secret (`wrangler secret put HELIUS_KEY`), used by
the hybrid RPC pool for Schizodio DAS verification. Without it, login still
works and holder reads false.

## Explicitly out of scope (documented, not built)

Accounts, cloud saves, matchmaking, shared R2 assets, a portal — the
platform layer from schizo PLAN.md Part 7. Local-first design keeps the
door open; nothing in the kit assumes an account exists.

**Accounts are a wallet, not Privy** ([ADR 0049](decisions/0049-a-wallet-is-the-account.md)).
`/account/*` verifies Sign-In-With-Solana, checks the Schizodio NFT, and
reads shared gold from Axe. `resolvePlayer()` is still the match-join seam
and still anonymous — binding a socket to the wallet is a later cut of that
function, not a second join path.
