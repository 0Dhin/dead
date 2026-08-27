# 0056 — The map is a table, and the studio edits it

**Status:** accepted, 2026-08-26 (branch `dhin`)
**Supersedes nothing. Extends** [0055](0055-the-studio-wears-the-games-ink.md)
(the studio's dialect), [0042](0042-a-game-mode-declares-its-world-and-its-hud.md)
(a mode owns the population, not the map),
[0054](0054-a-mood-is-a-table-the-clock-reads.md) (the look is data).

## The problem, and it was not "there is no editor"

`content/world/world.ts` was twenty-two hand-typed `s.spawn(...)` calls. That
is a perfectly good way to describe a map and it was never the thing that hurt.
What hurt is that **the map's coordinates had no single home**, and the code
that has to agree with them kept its own copies. Grepped, not recalled:

| The warehouse footprint `x ∈ (−22, 22), z ∈ (−62, −22)` | |
|---|---|
| `content/world/world.ts` | the spawn — the source |
| `content/creatures/director/entity.ts:63` | **sim**, re-typed |
| `content/modes/sandbox.ts:199` | **sim**, re-typed again |
| `site/test/buildings.test.ts:190` | test |
| `site/test/modes.test.ts:208` | test |

Plus `[0,0,-40]` re-typed in `flow.test.ts`, the office's `[40,0,36]` in
`director/entity.ts` and `zombie-rays.test.ts`, and the car park's
`[-56,0,22]` in `buildings.test.ts`.

The director's own comment was honest about it — *"P1: these literals are
duplicated from world.ts + the entity plans on purpose"* — and it was the
**correct call at the time**. P1 makes an entity folder a copy-portable unit,
so `director/entity.ts` may not reach into a sibling to ask where the warehouse
is, and while the world was a *function* there was nothing else to reach for.

The consequence only becomes visible when you try to build an editor. Drag the
warehouse ten metres and **nothing goes red**: the building moves, the director
goes on refusing to spawn in the hole where it used to be, and starts spawning
inside where it now is. `docs/architecture.md` names that class of failure on
the platform — *"the navigation dies map-wide, with nothing to see and nothing
to catch it."* An editor without this fix is a tool for producing exactly that
bug, faster than before.

## The decision, in four parts

### 1. The map is a table — `content/world/layout.ts`

`LAYOUT: readonly Placement[]`, and `world.ts` is a loop over it. A placement
is `{ def, pos, yaw?, params?, exclude?, note? }`.

Two properties are load-bearing and both were comments before:

- **Order.** Two suites find entities by `defName` and take the first match, so
  the platform's opening guns must precede the loot copies. Pinned by
  `site/test/layout.test.ts`.
- **One placement per line**, opening `  { def:` and closing `},`. That is a
  file-format contract, and it is what lets the write-back replace lines by
  index without a TypeScript parser.

**What it costs, stated plainly:** an entry the tool rewrites arrives as pure
literals, so `DECK_TOP + STAGE_LIFT` becomes `3.3`. Only the entry you actually
moved, and correctly so — a gun dragged off the deck is no longer at deck
height. The arithmetic was never the pin either: `platform.test.ts` fires a ray
straight down onto the deck and asserts the guns rest on what it finds.

### 2. A closed shell is a property of a placement, and travels as data

`Placement.exclude` is the no-spawn box **relative to `pos`**, so it moves with
the building — which is the whole point and is what makes dragging one safe.
`closedShells()` derives the world-space boxes; `world.ts` hands them to
`seedMode`, which hands them to whichever mode owns the population, which hands
them to the Director as a **spawn param**.

That keeps every folder copy-portable. The director never learns where the
warehouse is — it is *told* where not to spawn, and params replicate with the
op, so every replica refuses the same ground.

Two of the five hand-copies die. **The three in tests stay, and should**: a
test that derived its expectation from the code under test asserts nothing.

**The values were transcribed, not re-derived**, so this change moves no body.
Measuring them afterwards found a real gap, recorded rather than fixed — see
*What this deliberately does not do*.

### 3. A fourth studio tool — `/studio/world/`

*Where does everything go, and does the map still work?* It boots the game's
own `bootstrap`, not a copy. Time does not advance (the model bench's rule),
so what you see is the world **as spawned** — which is what the table says, and
which keeps the gizmo and the mesh in the same place. Editing is
despawn-and-respawn: no `move` op is invented, and the side effect is the
point, because `FlowField.raster` is keyed on `entitiesRev` and therefore
re-derives the instant you let go.

It composes six overlays that all existed and could never be drawn together:
the flow raster, the colliders, the closed shells, a mode's seed rings, the
selection, and the handle.

### 4. Two departures from the studio's own conventions, both deliberate

**It wears the WORLD's light, not the studio's room.** `studioEnvironment()`
exists so a character's silhouette can be judged against a neutral sweep, and
that is right for the three tools whose subject is one thing. This tool's
subject is the world, and a map judged under a lighting rig nobody ships is a
map judged wrong. So it calls `environment(view)` — the game's sky, moods, post
chain and volumetrics — with `?look=studio` as the fallback for when the
question is geometry rather than atmosphere. **The chrome is unchanged studio
ink either way**; ADR 0055 is about the interface, and this is the room.

Three things had to give, and all three are measured rather than assumed:

- **It pins the mood as well as the time**, and that one is a trap rather than
  a preference. `bootMood()` falls back to the REMEMBERED setting when `?mood`
  is absent, and the studio shares an origin with the game in dev — so a mood
  the player last chose in the menu drove the editor's sky while the sidebar's
  picker, reading only the URL, went on saying `deadlight`. Caught live:
  `schizo.setting.mood` was `1`, the map was lit for golden hour, and the panel
  disagreed with the window. `shell.ts` states half of this rule already ("a
  dev tool never writes into a key the game reads"); this is the other half,
  which is that it must not silently READ one either.
- **It opens at Noon.** The game's default is the live day cycle, which for an
  editor means the light changes under you and roughly half of it is a night in
  which the plan view is very close to a black rectangle (`?tod=0.12` from
  140 m up: outlines and nothing else). The tool pins `?tod` to Noon unless the
  URL says otherwise, using the game's own parameter so a link still means the
  same thing in the game.
- **The plan view takes the weather off.** `fogFarFor(look)` is 562 m at noon
  and 150 m at night — correct for a player at eye height, and the reason a
  whole-map view came out as grey ghosts. A plan is a diagram, so while it is
  up the fog band is pushed past the camera AND a mist tier's `scene.fogNode`
  is lifted off, by reference, and put back on leaving. Two material-cache
  invalidations per toggle — the same cost as switching graphics tier. (The
  first cut flattened only `scene.fog`, which a mist tier overrides entirely:
  at `gfx=3` the plan view was a white sheet with the buildings barely in it.)

**The gizmo is monochrome.** `three/addons/controls/TransformControls.js` is in
the tree and is not used: it ships red / green / blue axes and a yellow
highlight, and chroma here means *something is wrong*. A gizmo wearing three
saturated hues would put a second colour language on the thing your eye is
already locked to, and `--threat` would stop being the only coloured mark in
frame — which is the entire mechanism by which it works. So the axes rank by
ink tier and weight (the game's own `STATE` table), and a letter cap says which
axis it is, because with colour gone that is the one job RGB was actually
doing.

**The one chroma that remains is not ours.** `FlowDebug` paints blocked cells
in its own red. It is the framework's overlay, reused rather than reskinned, so
that what the editor shows is byte-for-byte what `?flowdebug` shows in the
game. Reskinning it for the studio would have created the second render path
ADR 0055 exists to prevent.

## The write-back

`POST /__studio/layout` in a vite plugin marked `apply: 'serve'`, writing
exactly one path. It carries a **plan**, not source text:
`{ replace: {index: line}, append: [...], remove: [...], count }`.

**The plan is computed against ORIGINS, not indices**, and that turned out to
be the difference between the write-back being trustworthy and being a hazard.
The stage keeps, beside its working table, which FILE LINE each entry came from
(`null` for one the tool added). Diffing by index instead — the first cut —
means a deletion re-describes everything after it: removing the sixth of
twenty-two placements reported **seventeen changes**, because working entry 6
was being compared against file line 5. The change list was merely noisy; the
plan was not. It would have rewritten seventeen lines — flattening the
arithmetic and the notes on entries nobody had touched — to express one
removal. With origins, that same deletion is one removed line and nothing else.
Verified on the real file: a move, an add and a delete in one save produce a
three-line diff.

- The author's file survives — named constants, section comments and every
  untouched entry stay byte-identical. Verified: moving one building produced a
  **one-line diff**.
- A stale tab cannot clobber. `count` is what the tool believes the file holds,
  and a mismatch is refused by name.
- The **linter is the authority and is run, not reimplemented**. After writing,
  the plugin shells out to `node packages/engine/src/check/main.ts` and returns
  what it printed. Importing it would take the dev server down (`main.ts` ends
  in `process.exit(main())`) and a second implementation of the CONTENT digest
  is precisely the drift the stamp exists to prevent. Running the real checker
  also means a save that introduces a determinism or portability violation is
  caught at the moment it is made.

A layout edit is a sim edit and moves the CONTENT stamp — as editing `world.ts`
always did. What changes is that the tool can *say so* and hand over the
paste-ready value.

## What this deliberately does not do

- **No `move` op.** Structural change stays structural.
- **No declared param schema on `ViewDef`.** `SpawnParams` is
  `Record<string, unknown>` by design — it crosses the wire as JSON. The
  inspector is honest about that: paint variants and `morph` are real editors,
  everything else is a JSON field that refuses to write what the sim cannot
  read. A schema is a framework change and should be designed against evidence
  from using this, not ahead of it.
- **No fix to the warehouse's exclusion box.** Measured against the real
  geometry: the office's box covers its shell with ~0.8 m of margin all round;
  the warehouse's misses **1.70 m of the plaza-facing end** while over-reaching
  6.85 m of open ground behind the building. The overhang is real — a spawn
  roll landing in that strip puts a body against the north face — and widening
  the box moves where the horde arrives, which is a feel change that wants eyes
  rather than a refactor's side effect (RULES C2). `layout.test.ts` asserts the
  overhang does not GROW; PLAN carries the fix.
- **No editing of a mode's seeds.** The tool draws the seed rings; it does not
  move them. A mode owns the population and the map is not a mode's to place.
- **No reordering.** Order is load-bearing, so the tool offers move, add,
  delete and nothing that permutes the table.

## Two things the review pass added, both because the tool is meant to be used

**Undo (ctrl+Z), as inverse operations rather than snapshots.** An editor
without one is an editor you are afraid of, and this one deletes on a single
keypress. Restoring a snapshot of the table would re-spawn all twenty-two
entities and re-raster the flow field to reverse a change that touched one; the
inverse of a move is one more move. `remove` returns what it took out —
placement AND origin — so undo puts a thing back at its index with the file
line it belongs to, which order being load-bearing makes necessary rather than
tidy.

**The unsaved state is DERIVED, never a flag.** It was a `dirty` boolean set by
every mutating path and cleared by `save`, which is one place to forget per
path and, worse, unfixable by undo: undoing back to the original map left the
panel still claiming unsaved work. The change list already computes the truth
every frame, so the tag reads that — and the list rows carry a mark from the
same answer, computed and repainted in the same place, because the two were
briefly separate and the mark ran an edit behind.

## Consequences

- Moving a building is now one gesture and one save, and the code that has to
  avoid that building follows it.
- `sandbox.ts` exports `R_IN`, `PACK_SPREAD`, `DENSITY_REF` and `fieldRadius`
  so the seed overlay draws the field the mode actually places rather than a
  picture of a number. Same argument `CURATED_COUNT` already carried.
- `Orbit` gained pan, a plan view and `frame()` — all opt-in, so the three
  older tools are unaffected — and the world tool remembers an arbitrary
  camera in its URL, which `docs/studio.md` had listed under *what is still
  owed* for all of them.
- The studio now writes to `content/`. It writes to exactly one file, through
  one endpoint, that cannot exist in a build.
