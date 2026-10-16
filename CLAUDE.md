# dead — agent & contributor guide

A game starter kit: Three.js WebGPU + deterministic Rapier + an active
ragdoll + authoritative multiplayer, in the simplest shape we know —
**packages** (the machinery), **content** (the things, folder-per-thing,
copy-portable, including the world itself), **site** (the one thin shell).
Distilled from fy → tapestry → schizo (docs/decisions/0001). Those repos
are not public; every ancestor ADR this code cites is copied into
docs/decisions/ancestors/, so citations resolve without them.

**Read [docs/RULES.md](docs/RULES.md) before writing sim code.** The
determinism rules are not style preferences — violating them desyncs
multiplayer silently, with no error message.

## The altitude rule — read this first

**`content/` is the safe zone.** Creating and changing things there (plus
the three recipe files — `site/manifest.sim.ts`, `site/manifest.client.ts`,
`site/config.ts` — and docs) is the normal, frictionless workflow.

**Everything else is the framework**, and edits there are deliberately
high-friction: a committed guard hook asks a HUMAN to approve any file
write outside the safe zone, with a warning. (For a planned stretch of
framework work, `npm run guard:off` stands it down and `npm run guard:on`
restores it — `npm run check` reminds you on every run meanwhile. The
altitude rule still holds while it is off; it just stops asking.) Do not route around it, and
do not treat the prompt as noise — before proposing a framework edit,
answer three questions in your own reasoning: *could this be content
instead? which seam does it hang off ([docs/architecture.md](docs/architecture.md))?
which gates does it touch (determinism, goldens, CONTENT stamp,
runtime-agnostic server)?* The A-rules in [docs/RULES.md](docs/RULES.md)
are the contract; `packages/CLAUDE.md` and `site/CLAUDE.md` brief you when
you're standing there.

## Commands

```bash
npm test            # engine + client + body + server + site suites
npm run probe       # what a frame SUBMITS, at five stations, at every tier
npm run typecheck   # tsc across packages + the site
npm run check       # determinism / portability / CONTENT stamp — the linter
npm run dev         # solo site on vite (WebGPU browser needed) — and /studio/
npm run dev:server  # the match hub; then open ?net=match tabs
npm run build       # site/dist — static, deployable
npm run preview     # serve the build through workerd, as production will
```

**Multiplayer is ON (2026-10-16), and a match has NO zombies** — the hub seeds
sandbox at zero bodies (`site/hub-config.ts`), and the title's Play list hosts
one. To park it again: `MULTIPLAYER = false` in `site/config.ts` forces
solo, refuses `?net=match` and `?match=CODE`, and hides the Multiplayer tab
([ADR 0053](docs/decisions/0053-multiplayer-is-parked-not-deleted.md)). Nothing
is deleted: the netcode, `packages/server`, the Durable Object and the
`site/test/*-online.test.ts` suite are all still here and still green, and that
suite is precisely what keeps un-parking a flag flip. Flip it to `true` and
everything below works again — until then, both loops need that first.

Multiplayer locally, two ways — and they test different things:

- **Fast iteration:** `npm run dev` + `npm run dev:server`, two tabs at
  `localhost:5173/?net=match`. Node hosts the hub; it keeps a save.
- **The real shape:** `npm run preview` (build + `wrangler dev`), two tabs at
  `localhost:8788/?match=TEST`. The hub is a Durable Object on workerd, which
  is what production runs ([ADR 0029](docs/decisions/0029-a-match-is-a-durable-object.md)).
  Note what this *cannot* check: workerd locally advances timers regardless of
  I/O, and deployed it does not.

**Green means all three:** `npm test`, `npm run typecheck`, `npm run check`.

## Working with other people

**Push to GitHub; the pipeline deploys.** `main` → deadaxe.com, `akuma` →
akuma.deadaxe.com, both gated on `npm run green` running before the build
([docs/platform.md](docs/platform.md)). **Nobody needs a Cloudflare account or
`wrangler login` to ship** — no shared tokens, no deploy keys on five laptops.
`npm run deploy` by hand still works and is for emergencies; it silently
overwrites whatever the pipeline last shipped.

### Branches are ordinary branches

`akuma` is a normal git branch. Cloudflare only *watches* it — it holds no git
privileges, rewrites nothing, locks nothing. Merge, rebase, revert and
force-push all behave exactly as they always did. All four are verified:

| On `akuma` | Result |
|---|---|
| merge `main` in, push | build green → deployed |
| revert a commit | build green → redeployed |
| **force-push** (rewritten history) | build green → redeployed |
| push something red | **build fails → NOT deployed**, previous version held |

The single difference is that **a push is a deploy**. So the direction matters:
pulling `main` into `akuma` only ever touches akuma.deadaxe.com, but merging
`akuma` into `main` **ships the public game** — that is the one to be
deliberate about.

Branches other than `main` and `akuma` build nothing at all. Push a feature
branch freely; just know it gets no CI either, so run `npm run green` yourself
before it goes anywhere.

**Config follows the branch.** The pipeline deploys using the `wrangler.jsonc`
*on the branch it built*. So `env.akuma` matters on `akuma`, the top-level
block matters on `main`, and tuning one on the wrong branch is a change that
quietly does nothing until it is merged across.

Three things that will bite a second person:

1. **The CONTENT stamp conflicts on every cross-branch merge that touches sim
   code, and must never be hand-merged.** Both branches restamp, so both edit
   the same line in `site/config.ts` — a guaranteed, visible conflict. Resolve
   it the same way every time: take **either** side, run `npm run check`, paste
   the value it prints. Never split the difference by eye.
2. **Re-run `npm run check` after the merge even so.** Two independently-green
   branches merge into a tree whose correct stamp matches *neither* of them —
   it is a hash of the combined sources. Picking a side and moving on leaves a
   stale stamp. The build catches that and refuses to deploy, so the cost is a
   red build rather than a broken game; `npm run check` is the only authority.
3. **`akuma` is one developer's branch** — force-pushed freely, expected to
   drift from `main`, and its deploys prove nothing about `main`.

There is no branch protection: `0Dhin/dead` is private on a free GitHub
account, where the feature is unavailable. A red commit can therefore *land* on
`main` — it just cannot *deploy*, because the build runs the tests first.

## The five things that will bite you

1. **No `Math.sin`/`atan2`/`Date.now`/`Math.random` in sim code.** Use
   `dSin`/`dCos`, `ctx.tick`, `ctx.rng`. The check catches it; the desync
   it prevents would not have announced itself. (D1–D3)
2. **Edited sim code? `npm run check` will demand a new CONTENT stamp.**
   Paste it — and restart `dev:server` + reload tabs; the hello door
   refuses stale builds on purpose. (N4–N5)
3. **Sim must not import view.** No `three`, no `*.view.ts`, no assets
   from `entity.ts` or anything it reaches. One direction, forever. (S1)
4. **Content imports only `@schizo/*` + its own folder.** Reaching into a
   sibling folder or the site breaks copy-portability and fails the
   check — share via a category `kit.ts` beside the folders. (P1–P3)
5. **The goldens are byte-exact.** A refactor that flips
   `golden-pose`/`golden-scenarios` changed behavior, full stop; only a
   deliberate feel change re-baselines (`vitest -u`), and says so. (G1–G2)

## Where to look

| Question | Doc |
|---|---|
| What must not break? | [docs/RULES.md](docs/RULES.md) |
| Where does code live? The seams? | [docs/architecture.md](docs/architecture.md) |
| How do I add a thing / flip to match / ship? | [docs/RECIPES.md](docs/RECIPES.md) |
| How does multiplayer work? | [docs/netcode.md](docs/netcode.md) |
| How do I add a readout, tab, setting or keybind? | [docs/ui.md](docs/ui.md) |
| A controller isn't working. Where do I start? | [docs/controllers.md](docs/controllers.md) |
| Does this pose actually look good? | [docs/weapon-hold.md](docs/weapon-hold.md) — the loop, and why tests can't answer it |
| How do I make it read as FAST? What are the marks? | [ADR 0115](docs/decisions/0115-a-speed-line-is-a-stamp-not-a-trail.md) — speed lines: the three devices, why a stroke is a stamp, and when NOT to draw them. The knobs are `content/fx/speedlines.view.ts` |
| **I need to SEE it — a pose, a motion, a placement, a shape** | **[docs/studio.md](docs/studio.md) — the four tools. Start at "Driving it from a script"; it is written for you** |
| Somebody pasted me a POSE EDIT block. Now what? | [docs/studio.md](docs/studio.md) — "Reading a block back"; constants paste as values ([ADR 0075](docs/decisions/0075-studio-poses-with-constants-and-a-cheap-scrub.md)) |
| **What colour is anything? How do I make a SECOND environment?** | **`content/world/palette.view.ts` — the biome as data (the ground's and the water's colours, and the numbers inseparable from them); `content/world/mood.view.ts` — the LIGHT as data. A biome is a literal in the first; a vibe or an hour is a literal in the second ([ADR 0127](docs/decisions/0127-a-biome-owns-its-water-and-the-air-stops-thickening.md), [ADR 0054](docs/decisions/0054-a-mood-is-a-table-the-clock-reads.md))** |
| Why is this weird thing this way? | [docs/decisions/](docs/decisions/) — cited from code |
| Cloudflare, now and next? | [docs/platform.md](docs/platform.md) |
| **Will this run on a phone? What is it allowed to cost?** | **[docs/performance.md](docs/performance.md) — the per-device budgets, the two governors, the five stations, and the four ways a reading lies. `npm run probe` is the counts golden** |
| Where are we right now? | [STATUS.md](STATUS.md) — the present only |
| What is left to do? | [PLAN.md](PLAN.md) — the backlog, pointers only |

Start at [docs/README.md](docs/README.md) if you're new — it's the map.

## Working here

**Before sim code:** the determinism domain is D1–D7; deterministic
equivalents live in `engine/src/math.ts`.

**Before adding a thing:** the recipe is a folder + 2 manifest lines + a
CONTENT re-stamp. If you're editing the engine to add content, you're at
the wrong altitude.

**Before guessing at something you could look at: use the studio.**
`npm run dev`, then `/studio/` — four dev-only tools over the real sim
([docs/studio.md](docs/studio.md), whose "Driving it from a script" section is
addressed to agents). It is often the *faster* path, not the thorough one:
reaching a pose in the game means playing to it, and reaching it here is a URL.

| Ask | Tool |
|---|---|
| Does this motion read right? Which tick does it go wrong on? | `/studio/anim/` — a real scenario, scrubbed by reset-and-replay |
| Is this pose what the animator made? | `/studio/clip/` — the baked table, raw beside retargeted |
| How big is this, where is that socket, do the colliders match the model? | `/studio/model/` — one def on a bench, plus `studio.facts()` / `studio.checks()` |
| Where does this go, and what does moving it break? | `/studio/world/` — the map as data, and it writes `layout.ts` back |

Three things that make it usable from here: every tool is a **URL** that is its
whole state (`?scenario=jump%20arc&t=157` names a frame precisely enough to put
in an ADR); every tool exposes **`globalThis.studio`** for reading numbers back
out of a live frame; and the model blueprint runs **with no browser at all**
(`MODEL_BLUEPRINT=rifle … test/model-blueprint.test.ts` emits an SVG + JSON).

And the limit, which matters as much: **a number from the studio is
trustworthy, a screenshot is evidence, and neither is a verdict on feel.**
Headless GPU is SwiftShader and lies. The studio gets a human to the right
frame in one click — it does not replace them (RULES C2/C3), and it draws no
particle emitters at all today.

**When you finish a change:**

- [ ] `npm test` · `npm run typecheck` · `npm run check` all green
- [ ] New invariant? It has a test. (A rule in a comment rots.)
- [ ] Non-obvious decision? ADR written and cited from the code.
- [ ] New source folder? [docs/architecture.md](docs/architecture.md)'s map lists it.
- [ ] [STATUS.md](STATUS.md) reflects *now* — replace, don't append.
- [ ] Visual change? **Look at it on real hardware** — headless GPU is
      SwiftShader and lies, and the studio is usually the quickest way to the
      frame that settles it ([docs/studio.md](docs/studio.md)). Feel-relevant
      change? Feel-test it live; tests don't feel, and neither does a still.
      Say so plainly when you haven't.

## Conventions

- Tunables are `SCREAMING_CASE` at the top of the file, each with a
  *why-this-value* comment. One definition for any sim↔render shared
  number. Comments say why, not what. ([docs/conventions.md](docs/conventions.md))
- Sim code is headless and vitest-testable in node. View code is
  `view.ts`/`*.view.ts` and exempt from the determinism domain.
- `packages/server` stays runtime-agnostic (no `node:`, no sockets, no
  clock of its own); `site/server.ts` is the only file that touches ws/fs.
