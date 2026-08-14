# RECIPES — the files you touch, per kind of change

## Add a thing (an entity)

1. `mkdir content/<thing>` — sim in `entity.ts` (default-exports the def),
   looks in `view.ts`, animation in `anim/*.view.ts`, audio beside them.
   Trivial data things join a single-file category instead
   (`content/props.ts` exports `defs` + `views`).
2. Register it — two lines in `site/manifest.sim.ts` (import + key), one
   more in `site/manifest.client.ts` if it has a view. Keys sorted.
3. `npm run check` — it will fail with the new CONTENT value; paste it
   into `site/config.ts`. (That stamp is the hello door: a hub and client
   running different sim code refuse each other instead of drifting.)
4. Green means all three: `npm test`, `npm run typecheck`, `npm run check`.
5. Multiplayer needs nothing: the entity picks a lane by its def shape
   (docs/netcode.md, "what just works").

Content may import ONLY `@schizo/*` packages and its own folder's files —
that's what makes the folder copyable into another site built on this kit.
Code two things share goes BESIDE their folders (a category `kit.ts`),
never inside one.

## Copy a thing from another site (including this one)

Copy the folder into `content/`, add its manifest lines, re-stamp. The
portability check guarantees the folder carried everything it needs.
The world itself follows the same recipe — `content/world/` is a folder
like any other.

## Change the world (the curated scene)

`content/world/world.ts` spawns by def name through the SpawnSubmitter.
The look lives in `content/world/environment.view.ts` (sky palette,
lights); control hints in `help.view.ts`. Sim change → re-stamp.

## Tune the pawn

`content/pawn/tuning.ts` is the site's feel table (SCREAMING_CASE, each
value with a why-comment). The machinery stays in `packages/body`; the
feel is yours. Golden suites pin the rig — an intended feel change
re-baselines deliberately (`vitest -u`) and says so.

## Give a character a different size

Pass a `morph` in the spawn op's params
([ADR 0007](decisions/0007-bodies-come-in-sizes.md)) — everything else follows
from it:

```ts
{ t: 'spawn', id, def: 'player', pos, rot, owner,
  params: { morph: { height: 1.4, girth: 1.2 } } }
```

`height` and `girth` are global; `torso`/`arm`/`leg`/`head`/`hand`/`foot` each
take `{ len, wid }` for a lanky, stocky or long-armed body. Everything omitted
is 1, every axis is clamped to `MORPH_RANGE` (0.5–2.0), and the identity morph
is byte-identical to a default pawn.

It is authoritative sim state, not a re-skin: the capsule, the mass, the
standing doll, the get-up, the drawn skeleton, the seat mount and the VRM fit
all derive from it. `LocomotionFeel.naturalness` on `resolvePawnTuning` is the
one dial worth knowing — 1 (default) makes a big body genuinely faster by
Froude's √height, 0 keeps every size at the same speed for a competitive mode.

## Flip to multiplayer

- Per tab, for a quick test: run `npm run dev:server`, open
  `localhost:5173/?net=match` in two tabs.
- For the site: set `NET = 'match'` in `site/config.ts`.
- After editing sim code: restart `dev:server` and reload tabs — the door
  refuses stale builds by CONTENT stamp, on purpose.
- Nothing in content changes. That is the Authority seam's whole job.

## Add a mechanism every entity could use

`packages/engine` — generic only (no def names, no content branches). New
op variant? `applyOp` is exhaustive: the compiler walks you to every site.
Sim-domain engine edits change the CONTENT stamp — check will tell you.

## Add a render system

`packages/client` render systems derive from replicated state. Materials
via TSL node factories (`ViewDef.material`); everything draws through the
instanced pools.

## Add a HUD readout, a menu tab, a setting, or a keybind

All four are content, and all four have a worked recipe in
[ui.md](ui.md) — plus the constraints that bite (panels must not overlap,
nothing reflows, a tilted panel grows past its own margin). The one that
is *not* content: a genuinely new sim verb needs a new `Buttons` bit, which
is engine altitude and moves the stamp.

## Make a design call

Non-obvious decision → an ADR in [decisions/](decisions/), cited from the
code (`// ADR 0002: …`), in the same change. Prehistory (fy/tapestry/
schizo ADRs) is cited by repo+number — see decisions/README.md.

## Ship it

`npm run build` → `npm run preview` (workerd serving `site/dist` exactly
as production) → `npm run deploy` (after `npx wrangler login`). Solo
hosting is static files — free at any traffic. Match hosting today is the
Node entry; the Durable Object path is documented in docs/platform.md.
