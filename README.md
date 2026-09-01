# dead

A game starter kit: Three.js **WebGPU** + deterministic **Rapier** + an
**active ragdoll** + **authoritative multiplayer** — in the simplest shape
we know. Build things in `content/`, and the rendering, physics,
determinism, and netcode just work.

Distilled from three earlier attempts (fy → tapestry → schizo); the
decisions that shaped it are in [docs/decisions/](docs/decisions/).

## The one rule that matters

```
├── content/     ← THE SAFE ZONE. Create here. Folder-per-thing, copy-portable.
├── packages/    ⚠ the machinery (engine · client · body · server)
├── site/        ⚠ the one shell that hosts content
└── docs/        the map, the rules, the recipes, the decisions
```

**`content/` is where things get made.** A thing is a folder — sim in
`entity.ts`, looks in `view.ts`, assets beside them — that imports only
`@schizo/*` packages and its own files, so it can be copied into any other
site built on this kit and just work. Multiplayer needs nothing extra:
every entity picks a lane by its def shape ([docs/netcode.md](docs/netcode.md)).
The world itself is content too (`content/world/`).

**Everything outside `content/` is the framework.** Changes there alter
the kit for every thing built on it and demand framework-altitude thinking
— read [docs/RULES.md](docs/RULES.md) and
[docs/architecture.md](docs/architecture.md) first, and expect a human to
look at the diff. This is machine-enforced three ways:

- `npm run check` — content can't import outside `content/` or reach into
  a sibling's folder, sim code can't use nondeterministic math, and the
  CONTENT stamp can't go stale.
- A committed Claude Code hook (`.claude/settings.json`) forces an
  explicit **human approval** for any agent file-write outside `content/`,
  docs, and the three add-a-thing files.
- The golden suites pin the rig and doll byte-exact; the parity test pins
  client/server determinism bit-exact.

## Quickstart

```bash
npm ci
npm run dev          # solo, http://localhost:5173 (WebGPU browser)
                     # …and the dev tools at /studio/ — docs/studio.md
npm run dev:server   # the match hub (see the multiplayer note below)
npm test             # 1,632 tests across six suites
npm run check        # determinism / portability / CONTENT stamp
```

**Multiplayer is PARKED in this site** — `MULTIPLAYER = false` in
`site/config.ts` forces solo and refuses `?net=match`
([ADR 0053](docs/decisions/0053-multiplayer-is-parked-not-deleted.md)). None of
it is deleted: the hub, the netcode and the whole `*-online` suite are still
here and still green on every `npm test`, which is what keeps un-parking a flag
flip rather than a project.

Add a thing: `mkdir content/<category>/<thing>` → `entity.ts` + `view.ts` →
two lines in `site/manifest.sim.ts` (+1 in `manifest.client.ts`) →
`npm run check` and paste the new CONTENT stamp it prints. Then look at it on
the bench: `/studio/model/?def=<key>`. Full recipes in
[docs/RECIPES.md](docs/RECIPES.md).

## What's inside

- **Engine** — deterministic sim: fixed-tick world, ops, entity `ctx`
  sandbox, `dSin`/`dCos` math, replay recording. Same hash on every
  machine, browser, and (proven) inside a Cloudflare Durable Object.
- **Client** — WebGPU-only renderer (TSL materials, instanced pools),
  procedural biped rig, VRM avatars, positional audio, camera/HUD slots.
- **Body** — character machinery incl. the active ragdoll: a motorized
  13-part doll rides the pawn; hits turn physical through muscle tone;
  crashes tumble and get up on their own.
- **Server** — the authoritative hub (~1,250 lines, runtime-agnostic: Node
  in dev, a Durable Object in production — numbers and recipe in
  [docs/platform.md](docs/platform.md)). Clients predict; determinism
  makes prediction exact when nothing surprises it.
- **UI** — COLD LIGHT: an in-scene interface on angled glass, composited
  after the world's grade so nothing in the look can reach it. Bone-white and
  achromatic by rule. Working guide: [docs/ui.md](docs/ui.md).
- **Hosting** — Cloudflare, and **a push is the deploy**: `main` →
  deadaxe.com, `akuma` → akuma.deadaxe.com, each gated on `npm run green`
  running in CI first. Nobody needs a Cloudflare account or a token to ship
  ([docs/platform.md](docs/platform.md)); `npm run deploy` by hand still works
  and is for emergencies.

## Where to read next

Start at [docs/README.md](docs/README.md) — the map. Agents start at
[CLAUDE.md](CLAUDE.md) — the contract. Before judging anything visual, open
the dev tools: [docs/studio.md](docs/studio.md). What the bundled avatar and
audio files are, and where they came from: [ASSETS.md](ASSETS.md).
