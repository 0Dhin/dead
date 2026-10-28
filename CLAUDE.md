# dead — agent & contributor guide

A game starter kit: Three.js WebGPU + deterministic Rapier + an active ragdoll +
authoritative multiplayer, in the simplest shape we know — **packages** (the machinery),
**content** (the things, folder-per-thing, copy-portable, including the world itself),
**site** (the one thin shell). Distilled from fy → tapestry → schizo ([ADR 0001](docs/decisions/0001-distilled-from-schizo.md));
those repos are not public, and every ancestor ADR this code cites is copied into
[docs/decisions/ancestors/](docs/decisions/ancestors/), so citations resolve without them.

**Read [docs/RULES.md](docs/RULES.md) before writing sim code.** The determinism rules
are not style preferences — violating them desyncs multiplayer silently, with no error.

## The altitude rule — read this first

**`content/` is the safe zone.** Creating and changing things there (plus the three
recipe files — `site/manifest.sim.ts`, `site/manifest.client.ts`, `site/config.ts` —
and docs, meaning any `.md`) is the normal, frictionless workflow. Adding a thing is
a folder + 2 manifest lines (+1 with a view) + a CONTENT re-stamp (C1); if you are
editing the engine to add content, you are at the wrong altitude.

**Everything else is the framework**, and edits there are deliberately high-friction:
a committed guard hook (`.claude/hooks/content-guard.mjs`) asks a HUMAN to approve any
Write/Edit outside the safe zone. `npm run guard:off` / `npm run guard:on` stand it down
for a planned stretch of framework work (`npm run check` reminds you while it is off);
the rule still holds, it just stops asking. **Do not route around it** — no framework writes through
Bash, and keep the session at the repo root: the hook resolves paths against its own
cwd, so from a subdirectory it can silently stop asking. Before a framework edit, answer
in your own reasoning: *could this be content instead? which seam does it hang off
([docs/architecture.md](docs/architecture.md))? which gates does it touch (determinism,
goldens, CONTENT stamp, runtime-agnostic server)?* The A-rules in RULES.md are the
contract; `content/`, `packages/`, `packages/engine/`, `packages/client/src/render/`
and `site/` each carry a CLAUDE.md brief.

## The five things that will bite you

1. **No `Math.sin`/`cos`/`tan`/`atan2`/`exp`/`log`/`pow`/`random`, `Date.now`,
   `performance.now` or `new Date` in sim code.** Use `dSin`/`dCos` (`packages/engine/src/math.ts`),
   `ctx.tick`, `ctx.rng`; the full list is `BANNED` in `packages/engine/src/det-guard.ts`.
   `// det-ok: <reason>` is the escape the check honors (D7): that line is skipped, so the
   reason must be a real one. The check catches the rest; the desync would not have. (D1–D4)
2. **Edited sim code? `npm run check` will demand a new CONTENT stamp** — paste it into
   `site/config.ts`. It hashes path + bytes of the sim closure (`site/manifest.sim.ts`,
   non-view `content/**/*.ts` and their relative imports) plus `packages/engine/src/{sim,entity,body.ts,math.ts}`
   and `packages/body/src`, so a comment change or a rename moves it too. In a match, restart `dev:server` + reload tabs; the hello door refuses stale
   builds on purpose. (N4–N5)
3. **Sim must not import view.** No `three`, no `*.view.ts`, no assets from
   `entity.ts` or anything it reaches; from `@schizo/client` only `/def` and
   `/config`. One direction, forever. (S1–S2)
4. **Content imports only `@schizo/*` + its own folder.** Reaching into a sibling
   folder or the site breaks copy-portability and fails the check — share via a
   category `kit.ts` beside the folders. (P1–P3)
5. **The goldens are byte-exact.** A refactor that flips `golden-pose`/
   `golden-scenarios` changed behavior, full stop; only a deliberate feel change
   re-baselines (`vitest -u`), and the commit says so. (G1–G2)

## Build and run

```bash
npm ci                 # Node >= 24 (engines; `check` runs .ts under plain node). No .nvmrc
npm run dev            # vite → localhost:5173, the solo game (WebGPU browser) — and /studio/
npm run dev:server     # tsx site/server.ts — the node match hub on :8787; it keeps a save
npm run build          # vite build site → site/dist (static; the studio is never in it)
npm run preview        # build + wrangler dev: dist + Worker + Durable Object on workerd, as prod
npm run deploy         # build + wrangler deploy --env=""  → deadaxe.com        ⚠ emergency only
npm run deploy:akuma   # build + wrangler deploy -e akuma  → akuma.deadaxe.com  ⚠ emergency only
```

**Nobody deploys by hand — the pipeline does (below).** `npm run deploy` needs
`npx wrangler login` on the owner's Cloudflare account and silently overwrites whatever
the pipeline last shipped; agents never run it. **Judge looks on `build`/`preview`, not a
cold `dev`:** a cold dev reload recompiles every TSL pipeline (~20–30 s at 2–4 fps).

**Multiplayer is PARKED on `main`** — `MULTIPLAYER = false` in `site/config.ts` forces
solo, refuses `?net=match` and `?match=CODE`, and hides the Multiplayer tab ([ADR 0053](docs/decisions/0053-multiplayer-is-parked-not-deleted.md)).
Nothing is deleted: the netcode, `packages/server`, the Durable Object and the
`site/test/*-online.test.ts` suite are still here and still green, which keeps
un-parking a flag flip (`akuma` has it `true`). With it on, two loops: **fast** —
`npm run dev` + `npm run dev:server`, two tabs at `localhost:5173/?net=match`; **the real
shape** — `npm run preview`, two tabs at `/?match=TEST` on the port `wrangler dev`
prints, the hub a Durable Object on workerd ([ADR 0029](docs/decisions/0029-a-match-is-a-durable-object.md)).
What it cannot check (ADR 0029): local `wrangler dev` advances timers regardless of I/O, so it cannot reproduce a freeze; deployed Workers may freeze `Date.now()` between I/O, and a populated match usually keeps it moving.

## Test

**Green means all three, and `npm run green` runs them in order:** `typecheck` (tsc
in every workspace incl. `stage`, then `site/` incl. the studio) → `check` → `test`.
It is the deploy pipeline's gate, not the whole pipeline: only a green push to `main` or `akuma` deploys.

`npm test` is six vitest suites in node, back to back: `engine`, `client`, `body`,
`server`, `ui` (each over its own `test/**/*.test.ts`), then the site
(`-c site/vitest.config.ts` over `site/test/`). `packages/stage` has no suite; the
goldens exercise it. What carries the weight:

| Gate | Where |
|---|---|
| Determinism canary, replay, the ban list | `packages/engine/test/{determinism,replay,determinism-guard}.test.ts` |
| Client↔hub parity over the wire; the hello door | `packages/server/test/{parity,door}.test.ts` |
| The goldens (snapshots), doll parity | `packages/client/test/{golden-pose,golden-scenarios}.test.ts`; `packages/body/test/golden-parity.test.ts` |
| Parked multiplayer stays alive | `site/test/*-online.test.ts`, `site/test/multiplayer-off.test.ts` |
| Every content folder registered | `site/test/registered.test.ts` |

```bash
npm run test -w @schizo/engine              # one package's suite (runs inside packages/engine)
npm run test -w @schizo/engine -- replay    # files matching "replay"; add -t "<name>" for one test
npm run test -w @schizo/client -- golden -u # re-baseline the goldens — a deliberate feel change ONLY
npx vitest run -c site/vitest.config.ts test/water.test.ts   # one site file (its root is site/)
```

Package configs set no `root`, so reach them through `-w`. Benches and dev tools are
env-gated and never run in `npm test` or the pipeline: `HORDE_BENCH=1` (read ratios —
[performance.md](docs/performance.md) §3), `NET_BENCH=1`, `NET_PROBE`/`NET_SWEEP`,
`MODEL_BLUEPRINT=…`, `AXE_SURVEY=1`; grep `process.env` in the test folders for more.

**What is missing — know it before you trust a green:**

- **No GitHub Actions CI.** The one workflow, `discord-notify.yml`, posts `main`
  pushes to Discord and runs nothing. A PR or feature branch gets **no checks at
  all** — run `npm run green` yourself.
- **The only gate is Cloudflare Workers Builds, on `main` and `akuma` only, after the
  push.** No branch protection (private repo, free plan): a red commit can *land* on
  `main`; it just cannot deploy.
- **Nothing boots the game in a browser automatically** — no E2E, no render test, no
  screenshot diff, in CI or in `npm test`. `npm run probe` is run by hand.
- **The probe golden does not re-probe.** `npm test` sanity-checks the committed
  `site/test/probe-baseline.json` only (`PROBE=1` adds just "a baseline exists"). The
  comparison is yours: `npm run probe` rewrites the file; read its `git diff`.
- **No performance test, by design** (headless milliseconds are SwiftShader's), and look
  and feel are never automated (C2/C3). No linter or formatter config, no pre-commit hook.

## Looking at it — the studio, the probe, and the limits

**Before guessing at something you could look at: use the studio.** `npm run dev`, then
`/studio/` — four dev-only tools over the real sim ([docs/studio.md](docs/studio.md); its
"Driving it from a script" is addressed to you). Reaching a pose in the game means
playing to it; here it is a URL.

| Ask | Tool |
|---|---|
| Does this motion read right? Which tick goes wrong? | `/studio/anim/` — a real `@schizo/stage` scenario, scrubbed by reset-and-replay |
| Is this pose what the animator made? | `/studio/clip/` — the baked table, raw beside retargeted |
| How big is it, where is that socket, do the colliders match? | `/studio/model/?def=<key>` — plus `studio.facts()` / `studio.checks()` |
| Where does this go, and what does moving it break? | `/studio/world/` — writes `content/world/layout.ts` and `terrain.ts` back |

Every tool is a **URL that is its whole state** (`?scenario=jump%20arc&t=157` names a
frame precisely enough for an ADR) and exposes **`globalThis.studio`** for numbers
out of a live frame. A hidden tab gets no animation frames; `studio.render(1 / 60)` in
a loop draws the anim tool anyway.

**There is no video or screenshot recorder in this repo.** What does exist:

- **The model blueprint, no browser** — an orthographic SVG (+ JSON) of a def's
  COLLIDERS, from node (the drawn rig needs a GPU):
  `MODEL_BLUEPRINT=rifle MODEL_OUT=/tmp/rifle.svg MODEL_FACTS=1 npx vitest run -c site/vitest.config.ts test/model-blueprint.test.ts`
- **`npm run probe`** (`scripts/probe.mjs`) — reuses or starts the dev server on 5173,
  launches headless `chromium` (or `CHROME=<binary>`) with SwiftShader WebGPU flags,
  drives it over raw CDP (:9333) at `?gfx=<tier>&fps=off&mode=sandbox&horde=0`, calls
  `__schizo.probe()` at the five stations in `content/world/probe.view.ts`, and
  **overwrites the baseline** with draws, triangles, passes, buffers and page errors —
  milliseconds stripped. `npm run probe -- --gfx=low` prints one tier without writing
  (add `--write` to write); `--keep` leaves server and browser up. No screenshots.
  On a no-GPU box `CHROME=/usr/bin/google-chrome npm run probe -- --gfx=low` printed
  counts but did not exit on its own (2026-10-28) — kill it and its vite server.
- **`window.__schizo`** (`packages/client/src/createApp.ts`): `probe()`,
  `hitches.all()` (`?hitch` logs live), `faults()`, plus the dev panel on the
  backtick key. `?record` + `__schizo.replay()`/`verify(rec)` captures a solo session
  as a deterministic Replay JSON — a reproducible bug report, not pixels, and nothing
  plays one back on screen. `?netcap` dumps ~5 s of net playback state (meaningful
  only in a match).

**The hard limits:**

- **WebGPU only** ([schizo ADR 0015](docs/decisions/ancestors/schizo-0015-webgpu-only-rendering.md));
  no `navigator.gpu` gets a "needs WebGPU" door. A WebGL port was tried and reverted (`2ebd1da`).
- **No GPU means SwiftShader**, which lies about time and look but not about counts.
  Heavy tiers can take its tab down, and the classifier names it
  `laptop/0 — google/swiftshader`, so ask for the tier you want with `?gfx=`.
- **A no-GPU box captures evidence, never a verdict.** A studio or probe number is
  trustworthy; a frame you grab yourself (CDP `Page.captureScreenshot`) is evidence
  of what was drawn; neither says how it looks, feels, or costs on hardware. Say so (C2/C3).
- **An unfocused or hidden tab pauses rAF** — the sim stops, and a reading from it is
  not a reading ([performance.md](docs/performance.md) §3, "the four ways a reading lies").
- **The studio draws no particle emitters** — plumes, muzzle flash, smoke, blood.

## The shape, in brief

| Where | What | Read |
|---|---|---|
| `packages/engine` | the deterministic sim: `SimWorld`, ops, `EntityDef` + the `ctx` sandbox, det math, replay, the wire, the `check` script | [its CLAUDE.md](packages/engine/CLAUDE.md), [architecture.md](docs/architecture.md), [determinism.md](docs/determinism.md) |
| `packages/body` | pawn assembly, movement, **the active ragdoll** — a motorized 13-part doll riding the pawn, hits turning physical through replicated muscle tone ([ADR 0006](docs/decisions/0006-tone-is-replicated.md)) — and the get-up | [ragdoll.md](docs/ragdoll.md), [getup.md](docs/getup.md) |
| `packages/client` | `createSchizoApp`: the **WebGPU-only renderer** (three r185, TSL node materials, instanced pools), rig, VRM avatars, audio, camera shots, device profile, both governors, the pipeline warm | [src/render/CLAUDE.md](packages/client/src/render/CLAUDE.md), [animation.md](docs/animation.md), [camera.md](docs/camera.md) |
| `packages/server` | `createHub` — authoritative, runtime-agnostic: node in dev, a Durable Object in production | [netcode.md](docs/netcode.md), [platform.md](docs/platform.md) |
| `packages/ui` | the in-scene UI mechanism; the look is `content/ui/` ([ADR 0017](docs/decisions/0017-the-ui-draws-itself-last.md)) | [ui.md](docs/ui.md) |
| `packages/stage` | the offline scenario harness — the goldens digest it, the studio draws it; never imported by the game | [studio.md](docs/studio.md) |
| `content/` | every thing, incl. `content/world/` — map, terrain recipe, look, graphics presets | [content/CLAUDE.md](content/CLAUDE.md), [RECIPES.md](docs/RECIPES.md) |
| `site/` | the shell: `main.ts`, manifests, `config.ts`, `worker.ts` + `match-do.ts` (Cloudflare), `server.ts` (the node hub: `ws`, fs), `studio/` + `studio-write.ts` (dev-only vite plugin, `node:fs`/`child_process`, never ships); `packages/server` uses neither (N6) | [site/CLAUDE.md](site/CLAUDE.md) |

**The sim/view split is by filename:** `entity.ts` and everything it reaches is the
determinism domain; `view.ts`/`*.view.ts` is render, free to use `Math` and three, and
headless sim code is vitest-testable in node. **Graphics tiers** are `off`/`low`/`medium`/
`high` (`content/world/quality.view.ts`); a device picks its own and a tier is a pixel budget ([ADR 0116](docs/decisions/0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md));
a load governor sheds CPU and a resolution governor repairs GPU overload ([ADR 0117](docs/decisions/0117-resolution-is-a-governor-and-it-only-ever-repairs.md)).

## Branches, deploys, and other people

*Verified with git on 2026-10-28 — re-check with `git log` before relying on it.*

| Branch | State | Deploys |
|---|---|---|
| `main` | the default; branch from here | **deadaxe.com** (Worker `dead`) |
| `akuma` | `main` + 7 commits, mostly multiplayer (head `ae83bc5`, 2026-10-16), `MULTIPLAYER = true`; a clean fast-forward of `main`; its deploys prove nothing about `main` | **akuma.deadaxe.com** (`dead-akuma`) |
| `dhin` | stale ancestor of `main` (`8c91845`, 2026-09-12; 6 behind, 0 ahead) — the owner's earlier working branch, which is why STATUS.md and some ADRs still say "branch `dhin`" | nothing |
| `backup/*` | snapshots — **do not touch** | nothing |
| `codex/*`, `mp-horde-improvements` | old side branches | nothing |

There is no `dev` branch in this repo.
**Agents: branch from `main`, open PRs against `main`, and never merge, force-push or
delete a branch.** A push to `main` or `akuma` *is* a deploy, and merging into `main`
**ships the public game**.

**The pipeline:** Cloudflare Workers Builds watches `0Dhin/dead` once per Worker, runs
`npm run green && npm run build`, then `npx wrangler deploy --env=""` (`main`) or `-e akuma`.
Green is the gate, run **before** the build: only a green push to `main` or `akuma`
deploys; a red one fails and the previous version stays live. Every other branch builds nothing ([docs/platform.md](docs/platform.md)). **Config
follows the branch:** the deploy uses the `wrangler.jsonc` *on the branch it built*, so
`env.akuma` matters on `akuma`, the top-level block on `main`, and tuning one on the
wrong branch quietly does nothing until merged across.

**The CONTENT stamp conflicts on every cross-branch merge or rebase that touches sim
code — never hand-merge it.** Both sides restamp the same line of `site/config.ts`. Take
**either** side, run `npm run check`, paste what it prints — and run it even when nothing
conflicted: two green branches merge into a tree whose stamp matches *neither*.

## Invariants beyond the five

Where a test or the check enforces a rule, *that* is the authority; changing a rule
is an ADR, not an edit ([RULES.md](docs/RULES.md)).

- **Sim.** Rapier is the exact-pinned deterministic build, imported only by
  `engine/src/sim/physics.ts` (D6); same seed + ops + inputs ⇒ bit-identical worlds
  (D5) — but replica-vs-hub `world.hash()` parity is not claimed for trimmed doll parts
  ([ADR 0032](docs/decisions/0032-the-doll-is-not-on-the-wire.md); `trimPose` defaults off). The engine never names a def (`packages/engine/CLAUDE.md`). No learned motion
  in the sim ([ADR 0004](docs/decisions/0004-no-learned-motion-in-the-sim.md)). A
  setting the sim reads is a desync — presets are render-only (`quality.test.ts`).
  World-scoped content state keys a `WeakMap` on `ctx.worldKey`, never a module global
  ([ADR 0027](docs/decisions/0027-world-scoped-content-services-key-on-worldkey.md)).
- **Net.** Render derives and never mutates the sim outside the intent lanes (S3);
  never stream what a replica can derive (S4). Solo ships zero netcode (N2); gameplay
  never branches on solo-vs-match (N3); `packages/server` has no `node:`, ws, fs or
  clock (N6); interest filters the state lane, never the op lane ([ADR 0028](docs/decisions/0028-interest-is-a-filter-on-the-state-lane.md)).
- **Render.** A light is built once and dimmed, never added or removed
  ([ADR 0011](docs/decisions/0011-a-light-is-built-once-and-dimmed.md)); the look
  moves uniforms in `Environment.update` and the post graph is built once
  ([ADR 0016](docs/decisions/0016-the-look-reacts-but-the-pipeline-is-built-once.md)).
  `View.render()` is the frame call, never `renderer.render`; `THREE.Points` is 1 px
  on WebGPU — use sprites. A new render system arrives tiered: a `Quality` field gates
  it, the cheap version is *built* rather than the dear one multiplied by zero, the
  frame path allocates nothing, the probe is re-baselined (RECIPES, "Add a render
  system"). A governor reads only what it can shed ([ADR 0126](docs/decisions/0126-a-governor-may-only-read-what-it-can-shed.md));
  detection never writes a setting (ADR 0116); the frame cap is not a tier
  ([ADR 0043](docs/decisions/0043-the-frame-cap-is-not-a-graphics-tier.md)).
  `packages/ui` names no colour, panel, tab or key ([ADR 0017](docs/decisions/0017-the-ui-draws-itself-last.md)).
- **Studio and data.** No colour literal under `site/studio/` — `shared/theme.css` or
  `palette.ts` only ([ADR 0055](docs/decisions/0055-the-studio-wears-the-games-ink.md));
  studio work never moves the stamp or a golden — if it did, stop and look. A scenario
  for the eye sets `studioOnly: true` or it joins the goldens. `layout.ts` is one
  placement per line, order load-bearing ([ADR 0056](docs/decisions/0056-the-map-is-a-table-the-studio-edits.md)).
- **Process** (C2–C6) is the checklist below.

## Where to look

| Question | Doc |
|---|---|
| What must not break? Where does code live? | [docs/RULES.md](docs/RULES.md) · [docs/architecture.md](docs/architecture.md) |
| How do I add a thing, a mode, a gun, a render system? | [docs/RECIPES.md](docs/RECIPES.md) — its "Ship it" predates the pipeline; deploys are above |
| Multiplayer? A readout, tab, setting or keybind? A pad? | [docs/netcode.md](docs/netcode.md) · [docs/ui.md](docs/ui.md) · [docs/controllers.md](docs/controllers.md) |
| Does this pose actually look good? | [docs/weapon-hold.md](docs/weapon-hold.md) — the loop, and why tests can't answer it |
| How do I make it read as FAST? | [ADR 0115](docs/decisions/0115-a-speed-line-is-a-stamp-not-a-trail.md) — knobs in `content/fx/speedlines.view.ts` |
| **I need to SEE it — a pose, a motion, a placement, a shape** | **[docs/studio.md](docs/studio.md) — start at "Driving it from a script"** |
| Somebody pasted me a POSE EDIT block | [docs/studio.md](docs/studio.md), "Reading a block back" ([ADR 0075](docs/decisions/0075-studio-poses-with-constants-and-a-cheap-scrub.md)) |
| **What colour is anything? A SECOND environment?** | **`content/world/palette.view.ts` (the biome) + `mood.view.ts` (the light) — [ADR 0127](docs/decisions/0127-a-biome-owns-its-water-and-the-air-stops-thickening.md), [ADR 0054](docs/decisions/0054-a-mood-is-a-table-the-clock-reads.md)** |
| **Will this run on a phone? What may it cost?** | **[docs/performance.md](docs/performance.md) — budgets, governors, stations, the four ways a reading lies** |
| Why is this weird thing this way? Cloudflare? Assets? | [docs/decisions/](docs/decisions/) (a `schizo ADR` is in `ancestors/`) · [docs/platform.md](docs/platform.md) · [ASSETS.md](ASSETS.md) |
| Where are we right now? | [STATUS.md](STATUS.md) — last rewritten 2026-09-12 on `dhin`; `git log` has what landed since |
| What is left to do? | [PLAN.md](PLAN.md) — pointers only. `.hermes/plans/` is pre-work argument, never the record |

**When you finish a change** (new here? start at [docs/README.md](docs/README.md), the map):

- [ ] `npm run green` (typecheck · check · test) — nothing else will run it on a PR
- [ ] New invariant? It has a test. Non-obvious decision? ADR, cited from the code. (C4)
- [ ] Changed what draws? `npm run probe`, and the baseline delta is in the commit.
- [ ] New source folder? [docs/architecture.md](docs/architecture.md)'s map lists it. (C6)
- [ ] [STATUS.md](STATUS.md) reflects *now* — replace, don't append. (C5)
- [ ] Visual change? **Look at it on real hardware** — headless GPU is SwiftShader and
      lies; the studio is usually the quickest way to the frame that settles it.
      Feel-relevant? Feel-test it live; tests don't feel, and neither does a still.
      Say so plainly when you haven't. (C2/C3)

**Conventions** ([docs/conventions.md](docs/conventions.md)): tunables are
`SCREAMING_CASE` at the top of the file, each with a *why-this-value* comment; one
definition for any sim↔render shared number; comments say why, not what.
