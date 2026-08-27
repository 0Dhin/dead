# The world tool — a fourth studio tool, and the map as data

*Plan, 2026-08-26, branch `dhin`. Follows `docs/studio.md` ("Add a fourth
tool") and `docs/RECIPES.md` ("Change the world"). Reviewed before building.*

**The ask.** A studio page for the world: move things, place things, change
settings on things.

**The short version.** The tool is the easy half. The hard half is that
**the map's coordinates have no single home** — the warehouse footprint is
hand-typed in five files and the office in three, and an editor that moves a
building without fixing that is an editor that silently breaks the horde's
navigation. So this plan is two changes that need each other: `content/world/
layout.ts` (the map as data) and `/studio/world/` (the thing that edits it).

---

## 1. Where we actually are (verified 2026-08-26, not recalled)

| Piece | State |
|---|---|
| `content/world/world.ts` | 61 lines. **25 hand-typed `s.spawn()` calls**, then one `seedMode`. Every rotation is `qIdent()` or a ±90° yaw |
| `PlaceTool` (`packages/client/src/tools/place.ts`) | **Works, and ships.** Wheel cycles a palette DERIVED from `paletteHints`, R rotates 45°, T cycles paint, LMB spawns at a surface-snapped ghost. `SNAP = 0.25` |
| `buildPalette(defs, views)` | Exported. Auto-computes each ghost's footprint from the sim parts. Adding a placeable is content-only |
| `GrabTool` / `DeleteTool` / `ToolController` | Live in the game behind the `build` input context (`buildMode`, "Build tools (dev)") |
| `FlowDebug` (`client/src/render/flow-debug.ts`) | Works. Paints the nav raster's BLOCKED cells. Reachable from the studio by relative path |
| `PhysDebug` + `showGhosted` | Works. `showGhosted` exists **only** because the model bench asked for it |
| `world.raycast(origin, dir, maxDist, …)` | Returns `{ ref: { ent, part }, point, normal, distance }` — enough to select by |
| `Orbit` (`studio/shared/scene.ts`) | Yaw / pitch / dist / follow / fp. **No pan. No orthographic. No persistence** |
| `shell()` / `chrome.ts` / `theme.css` / `url.ts` | All four free to a fourth tool (ADR 0055) |
| `MOODS` + `TOD_PHASES` (`mood.view.ts`) | Six moods × five times of day, as data (ADR 0054). Already a settings row in-game |
| `environment(view)` (`environment.view.ts`) | Takes the client `View` — the same one `bootView()` returns. Studio-callable as-is |
| The studio's camera memory | **None.** `docs/studio.md` "what is still owed" names it |
| The model bench's write-back | **None.** Same doc: *"the tune live, copy TS idiom for geometry is not [built]"* |

## 2. The finding that reshapes this

The world's coordinates are copied by hand into the code that has to agree
with them. Grepped, not remembered:

**The warehouse footprint `x ∈ (−22, 22), z ∈ (−62, −22)` — five copies:**

| File | Line | Domain |
|---|---|---|
| `content/world/world.ts` | `s.spawn('warehouse', [0, 0, -40], …)` | sim — the source |
| `content/creatures/director/entity.ts:63` | `(x > -22 && x < 22 && z > -62 && z < -22)` | **sim** |
| `content/modes/sandbox.ts:199` | `if (x > -22 && x < 22 && z > -62 && z < -22) continue` | **sim** |
| `site/test/buildings.test.ts:190` | the same four literals | test |
| `site/test/modes.test.ts:208` | the same four literals again | test |

…plus `[0, 0, -40]` re-typed in `site/test/flow.test.ts`, `[40, 0, 36]`
(office) re-typed in `director/entity.ts` and `site/test/zombie-rays.test.ts`,
and `[-56, 0, 22]` (carpark) re-typed in `buildings.test.ts`.

The director's own comment is honest about it: *"P1: these literals are
duplicated from world.ts + the entity plans on purpose."* P1 is real — an
entity folder may not import a sibling — so the duplication was the correct
call **given that the world is a function**. It stops being the only call once
the world is data that lives beside the folders.

**Why it matters for an editor specifically.** Drag the warehouse ten metres
north and nothing goes red. The building moves; the director keeps refusing to
spawn in the hole where it used to be, and starts spawning inside where it now
is. `docs/architecture.md` calls that class of failure out on the platform:
*"the navigation dies map-wide, with nothing to see and nothing to catch it."*
An editor without the data file is a tool for producing exactly that bug,
faster than before.

**The second finding, smaller.** Spawn ORDER is load-bearing and undocumented
outside one comment. `world.ts` says *"Opening guns stay first so
platform.test's `find()` still lands on the deck"* — both tests find entities
by `defName` and take the first match. A generated file that sorts its output
breaks two suites. The array preserves order; the emitter must never reorder.

## 3. The shape

```
content/world/
├── layout.ts              NEW — the map as data. Sim domain, pure literals
└── world.ts               becomes a loop over LAYOUT + seedMode

site/studio/world/         NEW — the tool
├── index.html             a mount point (a head, <div id="app">, a script)
├── main.ts                the shell, the layers, the changes panel
├── stage.ts               boots the REAL bootstrap into a SimWorld + renderers
├── select.ts              raycast pick, the selection, the outline
├── gizmo.ts               the monochrome translate/yaw handle
├── layers.ts              flow · colliders · exclusions · mode rings · bands
└── emit.ts                LAYOUT → layout.ts text, and the change list

site/studio/shared/scene.ts   Orbit gains pan + a plan (top-down) mode
site/vite.config.ts           NEW dev-only write endpoint  ⚠ framework
site/studio/index.html        a fourth card
```

### 3.1 `content/world/layout.ts` — the data

```ts
export interface Placement {
  def: string
  pos: V3
  /** Radians about +Y. Every rotation this world has ever needed is a yaw. */
  yaw?: number
  params?: SpawnParams
  /** Why this is here, in the author's own words. The editor round-trips it
   *  untouched — it is the one field a generator must never invent. */
  note?: string
}

export const LAYOUT: readonly Placement[] = [
  { def: 'ground',   pos: [0, 0, 0] },
  { def: 'platform', pos: [0, 0, 6],   note: 'under the spawn circle' },
  { def: 'deagle',   pos: [-1.6, 3.3, 5.2], note: 'platform deck — opening gun' },
  …
  { def: 'exitsign', pos: [32.75, 2.75, 36], yaw: -1.5708,
    note: 'office, west door, face plaza' },
]
```

**What it costs, stated plainly.** `PLATFORM_DECK_TOP + 0.3` becomes `3.3`,
`6.4 + 0.3` becomes `6.7`. The arithmetic that said *why* is gone from the
call site — that is what `note` is for, and it is a genuine downgrade in
readability that the round-trip buys.

**What it does not cost: coverage.** `site/test/platform.test.ts` never pinned
the literal. It fires a ray straight down onto the deck and asserts the guns
rest on what it finds — its own comment says the world *"carries the deck
height as a literal, so something has to pin the two together, and this is
it."* That pin is geometric and survives untouched.

### 3.2 `content/world/world.ts` — the loop

```ts
export function bootstrap(s: SpawnSubmitter, opts?: {…}): void {
  for (const p of LAYOUT) {
    s.spawn(p.def, p.pos, p.yaw ? qAxisAngle(UP, p.yaw) : qIdent(), 0, p.params)
  }
  seedMode(s, opts?.mode, opts?.horde)
}
```

The header comment — the split between the GROUND and the POPULATION — moves
up here intact. It is the file's real content and it is not per-line.

### 3.3 `/studio/world/` — the tool

**One question, like the other three:** *where does everything go, and does
the map still work?*

| | anim | clip | model | **world** |
|---|---|---|---|---|
| unit | a scenario | a table at a normalised time | one def | **the map** |
| harness | `@schizo/stage` | none | `model/bench.ts` | **the real `bootstrap`** |
| time | scrubbed | scrubbed | stopped | **stopped** |
| deck | scrubber | scrubber | none | **none** |

Booted at `bootstrap(s, { horde: 0 })` — the shipped map with no population —
then settled and stopped, the way the bench does. Same `SimWorld`, same
`RigRenderer`, same `PrimPools`. No second render path (ADR 0055's standing
rule).

**Editing is despawn-and-respawn, and that is the good news.** There is no
`move` op and this plan invents none. A drag moves a GHOST (the place tool's
own idiom); releasing commits `despawn` + `spawn` at the new position. The
side effect is the point: `FlowField.raster` is keyed on `entitiesRev`, so
**the nav raster rebuilds the moment you let go** — "did I just seal that
doorway with the 1 m grid?" answers itself, on release, with no button.

**The gizmo is monochrome**, drawn from `shared/palette.ts`'s ink tiers: idle
arrows at `--ink-faint`, the hovered or dragged axis at full `--ink` with a
letter cap. `three/addons/controls/TransformControls.js` is available and is
deliberately not used — it ships red/green/blue axes and yellow highlights,
which is a second colour language on a screen where `--threat` is supposed to
be the only chroma and to mean *wrong*. Rank and weight carry the active axis
instead, which is the game's own `STATE` table.

**The camera is the one shared file this touches.** An orbit around a fixed
target is right for a character and wrong for a 150 m map. `Orbit` gains, all
opt-in so the other three tools are unaffected:

- **pan** (middle-drag / shift-drag), moving `target` in the camera's own plane;
- **a plan mode** — top-down orthographic, which is the single most useful
  view a level editor has and which no tool here can currently produce;
- **`F`** to frame the selection;
- **persistence in the URL** — `?cam=yaw,pitch,dist,tx,ty,tz`.

That last one closes a named gap: *"Only the model bench remembers the camera,
and only as a preset… no tool remembers an arbitrary yaw/pitch/dist"*
(`docs/studio.md`, what is still owed). The world tool is where it is least
optional, and it becomes the pattern the other three adopt.

**The room is the WORLD's, not the studio's — and this is a deliberate
inversion.** `studioEnvironment()` exists because a character's silhouette must
be judged against a neutral sweep. The world tool's subject *is* the world, and
a map judged under a lighting rig nobody ships is a map judged wrong. So it
calls `environment(view)` — the game's own mood table, post chain, volumetrics
and god rays — and offers `?look=studio` to fall back to the neutral room when
the question is geometry rather than atmosphere. The chrome stays studio ink;
only the 3D changes. This wants a line in the new ADR, because it reads as a
contradiction of `docs/studio.md` until you see that that section is about
looking at a *character*.

**Layers** (every one already built, none ever composed on one screen):

| Layer | Source | Answers |
|---|---|---|
| flow | `FlowDebug` | which cells the horde cannot walk. A kerb that wrongly blocks; a doorway the 1 m raster sealed |
| colliders | `PhysDebug`, `showGhosted` | what the sim can actually hit, vs. what is drawn |
| exclusions | the two `inClosedShell` copies, drawn as boxes | **whether the director's hand-copied AABBs still match the buildings.** Today unverifiable by eye |
| mode | `sandbox.ts`'s `R_IN` 26, the √n field, the horde band; `survival`'s ring | where bodies arrive, against where you just put a wall |
| bands | the walker band 0.35–2.0 m, the deck's reach ceiling | why an overhang blocks and a kerb does not |
| interest | ADR 0028's 100/115 m radii | the pair that *"await the live two-tab check"* |

**Settings on things.** `SpawnParams` is `Record<string, unknown>` — untyped,
by design, because it crosses the wire as JSON. So the inspector is three
tiers, cheapest first, and no framework change in any of them:

1. **`paletteHints.variants`** — already there, already cycles paint jobs, and
   the pick already rides spawn params (the truck has four).
2. **`morph`** — a real editor for the one param shape the engine *does* type
   (`BodyMorph`, ADR 0007): height, girth, and the six per-limb pairs, clamped
   to `MORPH_RANGE`.
3. **Everything else as a JSON field**, validated on blur, with the def's own
   `num(params, key, dflt)` call sites listed beside it as a hint. Honest about
   being untyped rather than pretending a schema exists.

A declared param schema on `ViewDef` is the obvious fourth tier and is
deliberately **not** in this plan: it is a framework change (A2/A3) that should
be designed against evidence from tiers 1–3, not ahead of them.

**The look.** A mood picker over `MOOD_IDS` and the five `TOD_PHASES`, written
to the URL. The tool's own rows, never `schizo.setting.*` — `shared/shell.ts`
already states why, and the Avatars/Prims incident (`16e984f`) is the scar.

### 3.4 The write endpoint ⚠ framework altitude

`site/vite.config.ts` gains a plugin, `apply: 'serve'` so it cannot reach a
build. `POST /__studio/layout` writes **exactly one path** —
`content/world/layout.ts` — and nothing else.

Then it shells out `node packages/engine/src/check/main.ts` and returns what
that printed. It does **not** re-implement the stamp: `check/main.ts` ends in
`process.exit(main())`, so importing it would kill the dev server, and a second
implementation of the CONTENT digest is exactly the drift the stamp exists to
prevent. Shelling out also means a save that introduces a determinism or
portability violation is caught **at save time**, in the tool, by the real
linter.

**A world edit moves the CONTENT stamp.** That is true today — `world.ts` is
sim domain — and stays true; nothing gets worse. What changes is that the tool
can *say so*: a readout that reads `stamp · stale` in `--threat` until you
paste, with the paste-ready value beside it.

## 4. Phases

Each phase is green on its own and reviewable on its own.

### Phase 1 — the map becomes data *(content only, no new tool)*

1. `content/world/layout.ts`: the `Placement` type + `LAYOUT`, transcribed
   from the 25 spawns by hand. Every arithmetic expression becomes a literal
   and its reason becomes a `note`.
2. `content/world/world.ts`: the loop. The header comment stays.
3. A test pinning **order** — the platform's guns precede the loot guns — so
   the invariant that was a comment becomes an enforcer (C4).
4. `npm run check` → paste the stamp.

**Gate:** all three green with **zero test edits**. If `platform.test.ts`,
`buildings.test.ts`, `modes.test.ts` or `flow.test.ts` needs touching, the
transcription is wrong — every one of them measures geometry or counts
entities, and none should notice.

### Phase 2 — the tool, read-only

`index.html`, `stage.ts`, `main.ts`, the shell, the layers, the URL, the
camera. Select by raycast; read def, position, yaw, params, bounds, mass. Move
nothing. This is already worth having: it is the first screen in the repo that
can show the flow raster, the colliders and the director's exclusion boxes on
the same map at the same time.

**Gate:** `npm run check` must **not** ask for a new stamp. The studio touches
no sim code — if it does, something was edited that should not have been
(`docs/studio.md`, standing gates).

### Phase 3 — the tool, writing

The gizmo, drag-to-move with `SNAP = 0.25`, yaw, palette add, delete, the
changes panel, the inspector (tiers 1–3), and the vite endpoint. Save writes
`layout.ts` and reports the linter.

**Gate:** move a building in the editor, save, reload the GAME, and the
building is where you put it.

### Phase 4 — derive the duplicated footprints *(content, and the payoff)*

`layout.ts` exports `footprints()` — AABBs computed from `LAYOUT` +
`resolveFactory` + the engine's `geomHalfExtents` (all sim-safe; the client's
`entityBounds` is off-limits under S2). `world.ts` passes the closed-shell set
to the director as a **spawn param**, and `sandbox.ts` reads it directly.

Two of the five hand-copies die. The director stays copy-portable — it never
imports the world, it is *told*. The three test copies stay and should: a test
that derived its expectation from the code under test asserts nothing.

**Gate:** `director.test.ts` and `modes.test.ts` green unchanged; the editor's
exclusion layer now draws boxes that cannot disagree with the buildings,
because they are computed from them.

### Phase 5 — the record

- **ADR 0056**, covering the three calls a reader will otherwise re-litigate:
  the map is data; the world tool wears the world's own environment rather than
  the studio's room; the gizmo is monochrome and why the RGB convention was
  refused.
- `docs/studio.md`: the fourth row in the tool table, its URL parameters, its
  `globalThis.studio` surface, and the camera gap ticked off "what is still
  owed".
- `docs/architecture.md`: a row for `site/studio/world/`, and
  `content/world/layout.ts` named in the `content/world/` row (C6).
- `docs/RECIPES.md`: "Change the world" now points at the tool.
- `STATUS.md`: replaced, not appended (C5).

## 5. What must not break

| Gate | Why it is the right gate here |
|---|---|
| `golden-pose` / `golden-scenarios` byte-identical | The tool adds no `SCENARIOS` entry, exactly as the model bench does not. If a golden flips, sim code was edited |
| `npm run check` silent in phases 2–3 | The studio touches no sim code. Phases 1 and 4 move the stamp on purpose |
| `site/test/studio-theme.test.ts` | **No colour literal anywhere** under `site/studio/`, in CSS spelling or `0xRRGGBB`. The gizmo takes its ink from `shared/palette.ts` |
| `npm run build` emits no `studio/` | Nothing in the game entry may reach the tool. The write endpoint is `apply: 'serve'` |
| Spawn order preserved | Both `platform.test.ts` and `buildings.test.ts` find by `defName` and take the first match |
| A moved building fails `buildings.test.ts` | **Deliberately.** Those literals are the test's independent expectation; updating them is the reviewable record that the map changed |

## 6. Risks, and what I would check first

1. **`environment(view)` in the studio is unproven.** It calls `applyPost`,
   which rebuilds `view.post.outputNode` and expects `view.scenePass` — both
   exist on `makeView()`'s result, which is what `bootView()` returns, so it
   *should* work. Untested. Cheap probe, and `?look=studio` is the fallback if
   it fights.
2. **The world's environment is expensive** — volumetrics, god rays, dust,
   the full post chain — over a map with every building in it and no
   population. It is the honest picture and it may not be a comfortable
   editing framerate. The `look` toggle is the mitigation.
3. **Despawn-and-respawn during a drag** would thrash the flow raster and the
   physics world. Hence ghost-while-dragging, commit-on-release. If a live
   preview is wanted later, that is when a `move` op earns its ADR — not
   before.
4. **`site/vite.config.ts` is framework** (A2). It needs explicit human
   approval and it is the only file outside `content/` + `site/studio/` this
   plan touches. Phases 1, 2 and 4 need none of it.
5. **Transcribing 25 spawns by hand is where a typo hides.** Mitigated by the
   phase-1 gate: the four suites that read `bootstrap` must pass untouched, and
   they measure the deck by raycast, count the exit signs, ray the carpark
   decks and check `flowReaches` on the plaza. A transposed digit fails at
   least one.

## 7. What this deliberately does not do

- **No `move` op.** Structural change stays structural.
- **No declared param schema on `ViewDef`.** Framework, and unearned until
  tiers 1–3 say what is missing.
- **No terrain, no procedural generation, no brush.** `docs/horde-procgen.md`
  is a separate argument and this tool is the thing that would eventually
  *view* its output, not the thing that makes it.
- **No editing of the mode seeds.** A mode owns the population and the map is
  not a mode's to place (ADR 0042). The tool draws the seed field; it does not
  move it.
- **No in-game build-mode changes.** `PlaceTool` is reused and left alone.
