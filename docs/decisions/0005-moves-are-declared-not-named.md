# 0005 — Movement states declare what they suppress; the driver stops naming them

**Status:** accepted · 2026-08-09
**Supersedes, in this repo:** the fy-era "five deliberate insertions in
`pose()`" recipe (carried into `render/CLAUDE.md`)

## Context

`rig.ts` named its movement states **37 times**: in the blend lifecycle, in the
FK dispatch, in the arm passes, and — the expensive part — in about a dozen
scattered exclusion predicates (`!climbing`, `!vaulting`, `|| wallrunning`).
The file's own recipe listed five insertions for a new state, the fifth being
*"sweep the entanglement gates: does crouch / momentum / plant / reach /
idle-breaks / actions need to exclude the new state?"*

Two consequences, both bad for a kit whose pitch is that you take only what you
need:

1. **A game cannot drop a state.** A top-down shooter carries hang, mantle,
   vault and wallrun because the driver mentions them by name in conditions
   other states read. Deleting `states/wallrun.ts` breaks the build in six
   places that have nothing to do with wallrunning.
2. **Adding one means editing the most golden-pinned file in the repo** —
   1,437 lines, byte-exact digests over 18 scenarios.

## Decision

A move is a **module that declares what it switches off**, and the driver
composes. `render/rig/moves.ts` holds the type, the capability bits and
`moveFrame(moves, animState)` — one lookup per frame yielding the aggregates
the driver used to compute from state names. The stock modules live next door
in `stock-moves.ts`, for the reason in "Declared by content" below.

```ts
export const WALLRUN_MOVE: MoveModule = {
  name: 'wallrun',
  states: [AnimState.WALLRUN],
  suppresses: Suppress.HOVER,   // NOT BODY — it composes over a real run
  keeps: Keep.BOB,
  overGait: true,
  update, targets, rootTilt, freeArm,
}
```

The registry lives on **`RigDef.moves`**, not in a global. "Can this thing
vault?" is a property of the character, and content already declares its own
view. **Omitting the field means no moves at all** — the driver's default is
`NO_MOVES`, because a default that quietly reinstated the stock set would put
the modules back in every game's import graph.

This is not a new idea — it is the existing one, finished. `rig.ts` already
carried a comment on `climbing` calling it *"THE single gate the overlay,
action, plant, and reach exclusions below consult … so a new climbing-class
state is added here once, not in ~8 scattered predicates."* That was the right
instinct expressed as a local variable. This is the same instinct as data.

## What stays in the driver, and why

`seated`, `hovering`, `airborne` and `RAGDOLL`. The first three are physical
conditions, not authored states — a body is in the air whether or not the game
has a vault. RAGDOLL is the doll blend, and every game with a physics body has
one. Putting them in the registry would imply they were droppable.

## The bug it produced immediately, and the rule that came out of it

First run, one scenario diverged — `wallrun R`, in the fourth decimal. Two
hooks (`rootTilt`, `freeArm`) had been dispatched **only for the active
module**, where the old code called them unconditionally every frame. Both
self-gate on `inst.wallrun.blend`, so the old call let the tilt and the palm
*decay out* after the state ended; active-only dispatch cut them dead and left
the body a fraction tipped.

Hence the contract, now written on the interface: **every hook runs every
frame and the module self-gates on its own blend — except `arms`, which is
dispatched only for the active move** because it competes with wield/carry for
the same bones, and two modules reaching for an arm is not a decay, it is a
fight.

That distinction is the whole subtlety of this refactor, and the goldens are
what found it. A 4th-decimal drift in one of eighteen scenarios is not
something review catches.

## Declared by content, and what that is worth in bytes

A registry alone only buys a runtime flag. For a game to actually SHIP smaller,
nothing in its import graph may reach the modules it turned off — so the split
is in three parts:

- `moves.ts` holds the type, the capability bits and `moveFrame`. It imports no
  state module. `rig.ts` imports only this, and its fallback is `NO_MOVES`.
- `stock-moves.ts` holds the three modules.
- **`content/pawn/view.ts` declares `moves: STOCK_MOVES`** — not
  `pawnView()`.

That last line is the whole thing, and it was got wrong first. With
`pawnView()` declaring the stock set, a game overriding `moves: []` still
pulled hang, vault and wallrun in *through `pawnView()` itself*: measured, the
"slimmed" build came out **27 bytes bigger**. Moving the declaration into
content makes it the line a game deletes:

| | bundle |
|---|---|
| `moves: STOCK_MOVES` (stock content) | 3,819,512 B |
| `moves: []` | 3,813,227 B |

**6,285 bytes and every `wallrun` symbol gone.** Two tests pin the chain: the
driver must not import `stock-moves`, and `pawnView()` must not name
`STOCK_MOVES`.

Note what this did NOT require: moving the state modules into `content/`. That
was the original plan and it is the wrong lever — an early attempt typechecked
clean while inverting the dependency (`packages/client` importing `content/`).
Where a module's SOURCE lives is cosmetic; what matters is who imports it.

## Consequences

- `rig.ts` contains **zero** references to HANG / MANTLE / VAULT / WALLRUN, and
  a test asserts it stays that way (`test/moves.test.ts`). If it fails,
  someone added a fifth insertion back; the fix is a declared capability, not a
  condition in the driver.
- Goldens are **byte-identical** across the change. No pose maths moved — the
  adapters in `moves.ts` are glue over the untouched state modules, which is
  precisely what made that possible and was the point of doing it that way.
- The recipe in `render/CLAUDE.md` loses its step 5. A new state is a module
  plus a registry entry.
- A game drops traversal by editing one line of content, and the code leaves
  the build. Moving the module SOURCES to `content/moves/*` remains possible
  and is now purely cosmetic — the portability it would buy is already had.
- **Settled since:** the move-private tunables moved beside their move —
  `WALLRUN_*` (all 14) to `states/wallrun.ts`, `HANG_POSE` / `CLIMB_RISE` /
  `CLIMB_HAND_RELEASE` to `states/hang.ts`, `VAULT_LAND_SEV` to
  `states/vault.ts`. `CLIMB_HANG` and `VAULT_DUR` could not follow, and the
  reason is the general rule for what stays: each is one half of a sim↔render
  pair that `pawn-coupling.test.ts` pins to the pawn's number, and a shared
  number gets exactly one definition. What is left in `rig/tuning.ts` for a
  move to borrow is that pair plus the DRIVER's own vocabulary — what counts
  as a wall (`TOUCH_WALL_NY`), an open palm (`HAND_OPEN`), the landing absorb
  clock (`LAND_COMPRESS`/`LAND_RECOVER`).

  This bought **5 bytes** (the drop went 6,285 → 6,290), and that was never the
  point: the minifier already inlined these numbers at their use sites and
  shook the unused ones out of `tuning.ts`, so the size win was always
  imaginary. What it buys is that the move's feel is IN the move's file — copy
  `states/wallrun.ts` to another game and the tilt, the arc and the palm weight
  come with it. A second test now pins the stronger claim underneath: every
  symbol a stock move takes from `rig/tuning.ts` is one `@schizo/client/moves`
  publishes, so the stock three are written against the public move API and
  nothing else — which is what "they could be content" has to mean before it
  is worth saying.
