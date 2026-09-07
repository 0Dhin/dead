# RECIPES — the files you touch, per kind of change

## Add a thing (an entity)

1. `mkdir content/<category>/<thing>` — pick the category it belongs to
   (`weapons/`, `creatures/`, `vehicles/`, `scenery/`), or add one. Sim in
   `entity.ts` (default-exports the def), looks in `view.ts`, animation in
   `anim/*.view.ts`, audio beside them. Trivial data things join a
   single-file category instead (`content/props.ts` exports `defs` +
   `views`). Code the category shares lives in its `kit.ts`, beside the
   folders — never inside one of them (P1/P3).
2. Register it — two lines in `site/manifest.sim.ts` (import + key), one
   more in `site/manifest.client.ts` if it has a view. Keys sorted.
3. `npm run check` — it will fail with the new CONTENT value; paste it
   into `site/config.ts`. (That stamp is the hello door: a hub and client
   running different sim code refuse each other instead of drifting.)
4. Green means all three: `npm test`, `npm run typecheck`, `npm run check`.
   `site/test/registered.test.ts` is the enforcer on step 2 — it names any
   folder with no manifest line, which nothing used to catch.
5. Multiplayer needs nothing: the entity picks a lane by its def shape
   (docs/netcode.md, "what just works").
6. **Look at it**: `npm run dev` → `/studio/model/?def=<your key>` puts it
   alone on the bench — drawn prims against the colliders the sim can hit,
   with `studio.facts()` for its bounds, mass and sockets and
   `studio.checks()` for gaps, symmetry and parts drawn over. Then
   `/studio/world/` to place it. Skipping this is how a thing ships with a
   collider that does not match what a player sees ([docs/studio.md](studio.md)).

Content may import ONLY `@schizo/*` packages and its own folder's files —
that's what makes the folder copyable into another site built on this kit.
Code two things share goes BESIDE their folders (a category `kit.ts`),
never inside one.

## Change the ground (the terrain, ADR 0094)

The ground is a RECIPE, not a mesh: `content/world/terrain.ts` — a seed,
the field and rim dials, and a list of stamps (`flatten` / `raise`, disc or
box, each with a skirt). Every replica generates the same floats from it.

1. `npm run dev`, then `/studio/world/` → the **Terrain** section. Dials and
   stamps apply live (the ground re-spawns in ~200 ms); a selected stamp is
   dragged on the gizmo; `+ flatten` / `+ raise` add one at the view centre.
   The Facts section reports the worst grade in the horde's band against the
   flow gate — keep it under half.
2. `ctrl+S` writes the changed lines into `terrain.ts` (and `layout.ts` if
   the map moved too). The notice shows the CONTENT stamp to paste.
3. Or edit the file by hand: one line per dial, one per stamp — the format
   `site/test/terrain.test.ts` pins. Then `npm run check` for the stamp.
4. A NEW LEVEL is a new `seed` with the same plaza stamp. Everything built on
   the plaza was written against y = 0, and the stamp guarantees it.
5. WATER is a `pool` stamp ([ADR 0105](decisions/0105-the-water-is-a-level-not-a-mesh.md)):
   `+ pool` in the Terrain section digs a basin at the view centre and fills
   it to `h`; `depth` is how far the bowl goes under the surface. Everything
   else — the volume the sim floats you in, the surface, the reeds, the wet
   bank, the deep middle the horde routes round — follows from the line. The
   inspector's `pool N spill` must stay at or under zero: water standing
   above the ground past the skirt is water the sim believes in and nothing
   draws, and `site/test/water.test.ts` refuses it. Re-stamp as for any
   ground change.
5. The scatter (`content/world/scatter.ts`) follows the ground: trees and
   rocks re-place themselves off the plaza and off the steep. Its recipe is
   edited by hand today.

## Add a weapon (a gun)

The general recipe above, plus the weapon seams. Copy the closest existing
gun's folder (`content/weapons/deagle` for a pistol, `rifle` for a long gun)
and change what differs — the mechanisms are all kit- or framework-owned, so
a new gun is numbers and assets, not engineering.

**`entity.ts` (sim — the determinism domain):**

- `export const FIRE: FireSpec` and `export const MAG: MagSpec` — the
  ballistic and magazine identity, whole and exported (a stats/loadout UI
  reads these objects, so keep them the one definition).
- `wieldable`: muzzle, grips, `mount`/`viewmodel` (how it is held — sweep in
  the studio, docs/weapon-hold.md), `reloadFlag`/`pointFlag`/`fireAction`
  (which replicated bits/ids mean reload/point/shot — ADR 0031/0066).
- In `onUse`: publish `st.spread` every tick (the honest crosshair reads
  it), fire with `fireShot(ctx, w, muzzle, { ...FIRE, cone: st.spread })`,
  bank it with `recordShot(st, ctx.tick, res)`, announce it with
  `ctx.triggerAnim(ACTION_FIRE)`. The magazine is `askReload`/`tickReload`/
  `startReload` — kit mechanism, your numbers.
- State: spread `...shotState()` into the factory. The kit's `ShotState` is
  the read contract the framework client (`WeaponStateView`) and the HUD
  depend on — do not rename its fields.

**`view.ts` (render):**

- Looks: a prim `rig` or a GLB `model`; moving parts via
  `weaponParts({ fire, reload, cycle, mag })` (ADR 0058).
- `audio`: `fire`/`reload` one-shots on your own action ids; give fire
  `alts` + `rateJitter` when you have takes (ADR 0068).
- `shot` (ADR 0066/0067 — the whole feedback chord as data): `flash`,
  `light`, `kick` (or a `pattern` for autos), `rumble`, `casing`, `hole`,
  `confirm`. Absent fields keep framework defaults.

**Arrives free, from those declarations:** hitmarker + kill confirm, honest
crosshair bloom, surface-keyed impacts + bullet holes, teammates seeing the
kick/flash/reload/slide, ammo HUD, aim assist.

**Acceptance is your eyes** (docs/weapon-hold.md): the hold in the studio,
the chord on real hardware. Tests pin mechanism, never feel —
`site/test/shot-feedback.test.ts` is where a new gun's declarations get
their line.

## Copy a thing from another site (including this one)

Copy the folder into `content/`, add its manifest lines, re-stamp. The
portability check guarantees the folder carried everything it needs.
The world itself follows the same recipe — `content/world/` is a folder
like any other.

## Change the world (the curated scene)

**Easiest: `npm run dev` → `/studio/world/`.** Drag a thing, or type its
coordinates, then *save to layout.ts* — the tool writes the changed LINES and
prints the CONTENT value to paste ([ADR 0056](decisions/0056-the-map-is-a-table-the-studio-edits.md)).
It also draws what you cannot otherwise see about a change: the nav raster the
horde walks (which re-derives the instant you let go of a drag), the boxes no
body may spawn inside, and where a mode seeds.

By hand it is `content/world/layout.ts` — a table of `{ def, pos, yaw?, params?,
exclude?, note? }`, drained in order by `world.ts` through the SpawnSubmitter.
Two rules the file states and `site/test/layout.test.ts` pins: **order is
load-bearing** (two suites take the first match by def name, so the platform's
opening guns precede the loot copies), and **one placement per line** (that is
what lets the tool write back without a TypeScript parser).

`exclude` is a closed shell's no-spawn box, RELATIVE to its `pos` so it moves
with the building. Never re-type it anywhere else: `world.ts` derives the
world-space boxes and hands them to whichever mode owns the population, which
hands them to the Director as a spawn param. That replaced three hand-typed
copies of the warehouse's footprint.

Who is standing on the map belongs to a game mode (below). The look lives in
`content/world/environment.view.ts` (sky palette, lights) and
`mood.view.ts` (the mood table); control hints in `help.view.ts`.
Sim change → re-stamp.

## Add a game mode

A mode owns the POPULATION layer — who is out there and who decides how
many — and declares which HUD it wants
([ADR 0042](decisions/0042-a-game-mode-declares-its-world-and-its-hud.md)).
The map is not a mode's to place.

1. `content/modes/<name>.ts` — export a `seed<Name>(s, total)` that spawns
   whatever owns the population. It gets the submitter and an
   already-defaulted count; the `MODES` entry is what names it `seed`.
2. Register it: add the id to `MODE_IDS` and a `MODES` entry in
   `content/modes/kit.ts`.
3. `content/modes/kit.view.ts` — a `MODE_LABEL` (the title's Play list builds
   its rows from these, in `MODE_IDS` order), a `MODE_BLURB` (the line under
   it) and a `MODE_UI` row saying which readouts this mode has. All three
   records are keyed by `ModeId`, so a mode you forget to name is a type
   error rather than a blank row.
4. `npm run check` → paste the CONTENT value into `site/config.ts`.

`site/test/modes.test.ts` sweeps every registered mode, so a new one is
held to the invariants for free — one population authority, no
unregistered defs, the same map underneath.

**Exactly one mode seeds, and two authorities over one population is the
bug this seam exists to prevent** — if a mode wants both waves *and*
hand-placed bodies, it places all of them itself and spawns no Director.
A mode that needs to TICK becomes `content/modes/<name>/entity.ts` and is
then a copy-portable folder nothing may import into (P1).

The mode is picked ON THE TITLE SCREEN, which seeds the running world in
place ([ADR 0119](decisions/0119-the-game-opens-on-the-world-and-play-seeds-it.md)
— `bootstrapGround` at boot, `seedPopulation` through `SchizoApp.seed` on
Play). There is no settings row for it any more: which population owns a LIVE
world is decided once, so changing it later means a reload (`?mode=`), for
the reason hosting a match reloads
([ADR 0029](decisions/0029-a-match-is-a-durable-object.md)).
A mode is never a live `settings` key — a setting the sim reads is a
desync (`content/world/quality.view.ts`). A match always runs the
default; `?mode` is refused there and says so.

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

> **Multiplayer is PARKED.** `MULTIPLAYER = false` in `site/config.ts` forces
> solo and hides the Multiplayer tab
> ([ADR 0053](decisions/0053-multiplayer-is-parked-not-deleted.md)). Nothing
> is deleted — the netcode, the hub and the `*-online` tests are all still
> here and still green. **Set it back to `true` and everything below works
> again.** While it is false, `?net=match` and `?match=CODE` are refused and
> the steps below do nothing.

- Turn it on: `MULTIPLAYER = true` in `site/config.ts`.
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

**Six things that make it arrive already tiered.** The frame has budgets now
([performance.md](performance.md) §1) and a machine picks its own preset
([ADR 0116](decisions/0116-a-device-picks-its-own-tier-and-a-tier-is-a-pixel-budget.md)),
so a system that only knows how to run at full price is a system that has to
be retrofitted later, from a bug report, on somebody else's phone.

1. **Name the `Quality` field that gates it**, and take a `setTier(q)`. If it
   needs a new field, `site/test/quality.test.ts`'s key-set assertion will fail
   until you have said out loud which side of the render/sim line it falls on —
   that is the test working, not the test being annoying. **A number the sim
   reads is a desync, not a setting.**
2. **Build the cheap version, do not multiply the expensive one by zero.** The
   water shipped one fragment graph whose tier scaled its *outputs*, so every
   machine paid for caustics, sparkle and a full drawing-buffer copy and the
   low tiers threw the results away. Two prebuilt materials and a swap costs
   one pipeline at boot and nothing after. **A node that is built runs**, even
   when nothing reads it.
3. **Declare `castShadow` / `receiveShadow` / `frustumCulled` on purpose, with
   a comment.** `frustumCulled = false` means the shadow pass draws it from
   anywhere on the map; it is right for virtual bone instances, which have no
   bounds, and wrong for almost everything else.
4. **Allocate nothing in the frame path.** Hoist to construction, memoise pure
   functions of a stable input, and route a full-entity walk through the
   shared near-body gather rather than adding a fifth one.
5. **Gate a scan on what can change it.** If the answer cannot move without a
   sim tick, run it only on a frame that stepped one.
6. **Re-baseline the probe** (`npm run probe`) and put the delta in the commit,
   then take a `gpuMs` before and after at a station — one page load, focused
   window, `?fps=off`. The counts are the automated half; the millisecond and
   the look are yours.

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
