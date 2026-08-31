# 0076 — The studio is the level editor; the game has no build mode

**Status:** accepted, 2026-08-31 (branch `dhin`)
**Supersedes** the `build`-is-a-mode half of
[0021](0021-a-mode-owns-its-inputs.md) — the context, the tool switcher's
digit row, and the kit's `flyToggle` binding.
**Extends** [0056](0056-the-map-is-a-table-the-studio-edits.md) (the map is a
table the studio edits) by making it the *only* editor, and
[0071](0071-the-reticle-reads-everywhere.md) (the brackets), whose `beam` and
`carry` states this retires from play.

**Where:** `packages/client/src/tools/` (deleted),
`packages/client/src/render/palette.ts` and `net/authority.ts` (the two
relocations), `createApp.ts`, `input/stock.ts`, `input/actions.ts`,
`pawn-state.ts`, `api.ts`, `packages/body/src/{pawn,state,tuning}.ts` and
`abilities/grab.ts`, `content/gear/jetpack/`, `content/pawn/entity.ts`,
`content/ui/bindings.view.ts`, `content/ui/hud/flight.view.ts`.

**Pinned by:** `site/test/jetpack.test.ts` (the grant seam, the tank, and a
source scan over `createApp` for the deleted wiring),
`site/test/ui-controller.test.ts` (no action carries a `build` context; every
non-`fixed` sim verb is pad-reachable), `packages/client/test/place-palette.test.ts`
(the derivation survived its move).

## The problem — four spellings of one question

`createApp` could answer "is the player building?" four different ways, and
nothing kept them agreeing:

| Spelling | Where |
|---|---|
| `input.actions.contexts.has('build')` | the `B` toggle |
| `tools.activeId !== 'grab'` | whether a click placed something |
| `AimSystem`'s `opts.grab` | whether the target box appeared |
| nothing at all | fly, the wheel, the palette, delete |

Every leak came out of that drift, and all four were live in the shipped
game:

1. **The place tool survived leaving build mode.** `contexts.pop('build')`
   never reset `activeId`, so LMB kept spawning crates during play — and
   because the tool keys were *themselves* gated on the build context, `1`
   could not take you back to grab. You were stuck placing.
2. **The wheel cycled the palette instead of zooming.** The claim at
   `createApp.ts:468` was gated on `drivingId` alone, under a comment that
   read *"the tools are inactive, so the wheel always zooms (as the HUD
   says)"* — true only while the grab tool happened to be selected.
3. **Fly was bound in `gameplay`.** `stock.ts`'s `FOOT` was
   `['gameplay', 'build']`, so `X` hovered the pawn mid-fight, in every game
   built on this kit. The label said "(dev)". Nothing enforced it.
4. **The target box was on everything.** `beam`/`carry` need only an empty
   hand and a dynamic body, which is the default state on foot — so the
   bracket and the hover tint fired on every crate, corpse and wheel, and the
   states that actually matter (`equip`/`wear`/`board`/`interact`) were
   competing with them.

**And underneath all four: there were two editors.** `site/studio/world/`
(ADR 0056) already picks by sim-raycast, outlines, drags a gizmo, filters
layers, inspects, and writes `content/world/layout.ts` back through
`studio-write.ts`. The in-game tools could do none of that and never would —
they place into a world that forgets on reload.

## The decision

**The studio is the level editor. The game ships no build mode. The
capabilities the tools rode on are kept, and become things a player is
GRANTED.**

### 1. Delete the tools, relocate what was load-bearing

`packages/client/src/tools/` is gone: `ToolController`, `Tool`,
`ToolActions`, `PlaceTool`, `deleteTool`, `grabTool`, the
`SchizoAppOptions.tools` seam, the client-side `protectedDefs`, and
`HudState.toolStatus`. So is the `build` context, the `buildMode` action, and
its `B`.

Two things in that folder were not tools and had to move first — and finding
them is the whole reason this was two commits rather than one:

- **`ExternalRef`** (`tools/tool.ts`) is the type on `Authority.joint` and
  `Authority.hitch`. It is what the truck's **tow coupling** runs on. It moved
  to `net/authority.ts`, its real home.
- **`buildPalette`** (`tools/place.ts`) is read by the **studio's world
  tool**, which marks the defs carrying an authored ghost footprint. It moved
  to `render/palette.ts`, beside the `entityBounds` that does the derivation.
  `ViewDef.paletteHints` stays exactly as it is; only its reader changed.

`SchizoAppOptions.tools` was a documented extension point, and deleting it is
the one call here that is cheap to reverse. It goes because after this nothing
constructs a `Tool`: an extension point with no consumer is a claim the repo
cannot back, and this ADR is a list of what happened to the last one.

### 2. A capability is GRANTED, not global — `'always' | 'granted'`

Fly and the grab beam are not deleted. Both are real mechanisms with real
tests behind them — `client/test/fly-intent.test.ts` pins the hover pose
against a measured bug (−58° of arm through an entire climb), and the beam is
a spring-damper with carry classification and mass-scaled throw. What was
wrong was that everyone had them, always.

`PawnEntityOptions` gains two words each:

```ts
pawnEntity(TUNING, { fly: 'always' | 'granted', grab: 'always' | 'granted' })
```

`'always'` is the default and is what the kit has always done — a lean sandbox
pawn that flies and beams. `'granted'` waits for `PlayerState.canFly` /
`canGrab`, which the pawn resolves onto **state** every tick rather than
keeping as a local. That is deliberate: the client reads the same field, so
the crosshair's bracket and the GRAB input mask ask the sim instead of keeping
a second copy of its rules — which is the failure `AimSystem`'s own header
warns about.

**The default direction is not symmetric and was chosen for it.** Defaulting
to `'granted'` would silently ground every pawn in every game built on this
kit, with the fly code still there and no error to read. Defaulting to
`'always'` keeps the kit's promise and makes the restriction something a world
asks for out loud.

**The gate is re-read every tick, not captured at the toggle.** Drop the pack
in mid-air and the flight ends where you are. A permission checked once would
leave a pawn hovering on a grant it no longer holds.

### 3. dead's grant is a thing you wear — the jetpack

`content/gear/jetpack/` is a box with an `attach: { fits: ['pack'] }` and **no
script at all**. Wearing it is the engine's ordinary gear pin. The rule that
joins it to flight is one expression in `content/pawn/entity.ts`, beside the
regen rule already there, and it is the same composition that file's header
already defends: *the body machinery owns the mechanism, this file owns the
rule.*

So `pawnEntity` never hears the word "jetpack", the jetpack has no opinion
about flight, and the one line that knows both is a world rule you can read in
one place. Content may know a def name; that is the whole difference between
`content/` and `packages/`.

It also lights up two things that had been built and never exercised: the
`back` slot (dead shipped no wearable at all), and `PLAYER_SLOTS.sling`'s
`whenWorn` rule, which straps a slung rifle to a worn pack's side.

A **tank** comes with it — burn while flying, refill on the ground, empty cuts
the flight — because the alternative is a noclip key with a costume on. The
mechanism is in `packages/body` and the numbers are in `PawnTuning`, which is
the split every other movement number here already uses. `'always'` pawns burn
nothing: a dev toggle that runs out is a bug.

### 4. The verb is dead's, and it cost a pad button

The kit no longer binds flight at all. `flyToggle` was `fixed` and labelled
"(dev)", which is exactly how a dev affordance ships as a player verb; the
kit keeps the capability and a world declares the verb. dead declares
`jetpack` on the same bit — ADR 0021's *"a bit means whatever the possessed
thing says it means"*, one layer out, and `flipUpright` already does it from
the driver's seat.

Declaring it honestly had a price worth recording. `site/test/ui-controller.test.ts`
requires every non-`fixed` sim verb to be reachable on a pad; the old toggle
escaped that by being `fixed`, and a real verb cannot. `stock.ts` twice
describes the pad as full.

The button came from this same change. `reachIn`/`reachOut` on RB/LB push and
pull a **beamed** object, and dead has no beam any more — two rows in the
Controls screen bound to verbs that could not fire. They are dropped from
dead's scheme and the jetpack takes RB. **When a beam item exists, reach needs
a home again**, and the answer then is ADR 0021's escalating pair rather than
another eviction.

## Consequences

- **The `beam`/`carry` brackets are gone from play, and bare-hand telekinesis
  with them.** That is the visible change a player would notice, and it is the
  intended one: the box now appears only for things you can pick up or use.
  The moment an item grants the beam, the bracket follows it with no change in
  `createApp` — the gate reads `canGrab`.
- **The kit is unchanged for anyone else.** Default options, default scheme:
  a stock pawn still flies and still beams. What another game loses is a `B`
  key and three tools it did not ask for.
- **Two lines re-open the beam** for a "gravity gun": grant `canGrab` from
  whatever holds it, exactly as the pawn grants `canFly` from what it wears.
  `abilities/grab.ts` still requires empty hands, which a wielded gravity gun
  would need to reconsider — that condition is the seam, and it is named here
  so the next person does not have to find it.
- **`ViewDef.paletteHints.variants` went with the tool that read it.** The
  place tool's `T` key was the only thing that could select a paint job, so the
  field, its copy on `PaletteItem`, and the truck's five-entry `TRUCK_PAINTS`
  were a dead chain the moment the tool left. The MECHANISM is untouched — a
  spawn param `colors` still overrides `colorSlots` — so a studio variant
  picker needs the data back, not the plumbing, and `git show` has the values.
- **`Authority.spawn`/`despawn` lose their only in-app caller.** They stay:
  they are the op lane, exercised by the net suites over the wire, and the
  hub's `reqSpawn`/`reqDespawn` are unchanged. Which leads to —
- **The multiplayer debt is now smaller but not gone.** `reqSpawn`/`reqDespawn`
  are still validated only against `HubConfig.protectedDefs`. Nothing in the
  shipped client sends them, so the exposure is theoretical while
  MULTIPLAYER is parked (ADR 0053) — but un-parking should add
  `HubConfig.mayBuild(clientId)` rather than rediscover this.
- **The goldens do not move.** Nothing here touches pose. The CONTENT stamp
  DOES move: `packages/body/src` and `content/` are both in its closure.

## What this does NOT do, on purpose

Building in-game was never going to be the way this map is edited, so the
things a real in-game builder would owe are **not** owed:

- Runtime spawns do not update the flow field (ADR 0013), so a thing placed at
  runtime is not navigation. ADR 0020 records how that fails: *"the navigation
  dies map-wide, with nothing to see and nothing to catch it."*
- Runtime spawns declare no `exclude` box (ADR 0056), so creatures do not
  avoid them.
- Nothing placed at runtime survives a reload.

All three are correct for a game whose editor is the studio, and all three
would have been bugs to fix in a game that shipped a builder. **That is the
saving this decision buys**, and it is larger than the code it deleted.
