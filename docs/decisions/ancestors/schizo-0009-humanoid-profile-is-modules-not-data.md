> **Inherited record — schizo ADR 0009.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0009`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0009 — The humanoid profile is modules, not data (for now)

**Status:** accepted (2026-07-19) — closes the M5 "profile extraction"
ledger items (docs/port-notes.md)

The M5 worklist imagined the biped driver's per-state wiring becoming
"declarative profile data (states array)". Executing the pass, we
extracted what was genuinely mechanical and **deliberately kept the rest
explicit**. The humanoid profile IS the module set — `render/rig.ts` (the
driver) + `rig/states/*` + `rig/overlays.ts` + `rig/poses.ts` +
`rig/tuning.ts` + `rig/types.ts` — not a data table interpreted by one.
All of it landed byte-identical under the golden gate.

## What was extracted (the mechanical part)

- **One blend-clock home:** `ease(cur, target, dt, rate)` in engine
  `math.ts` replaces ~20 hand-rolled `b += (t − b) * Math.min(1, dt·k)`
  sites (rig weights, camera). Same expression, same bytes.
- **Grouped instance state:** every movement state's memory is one
  sub-object on `RigInst` (`hang`, `wallrun`, `reach`, `land`,
  `idleBreak`, `action` — joining `touch`/`brace`/`footL/R`), owned by
  its module. `hangBlend` → `climbBlend` (it always was the shared
  hang+vault arms-ownership weight and the `busy` gate).
- **One init recipe:** `mkRigInst()` beside the type in `rig/types.ts`;
  the driver's `add()` no longer repeats the field list. Adding a state
  extends the interface and factory in one file.
- **Hot-path hygiene:** `mixTuning` takes an out-param (no per-frame
  gait-tuning allocation); the chest chain and the avatar retarget bone
  list are resolved once per instance/bind.

## What was consciously kept explicit (the contract part)

- **The driver's dispatch chain and overlay gates.** The FK dispatch
  priority (seat > climb > wallrun > hover > air > gait > idle), the arm
  pass ranks, and the `!climbing`-style exclusion gates ARE the
  cross-state contract — `render/CLAUDE.md` requires them visible where
  the ordering is decided. A states array + tag system would hide exactly
  what a new state must consciously decide (its slot, its rank, what it
  excludes). The five-insertion recipe (fy's ADR 0009, kept current in
  `render/CLAUDE.md`) stays: a new state is one module + a few deliberate
  one-line insertions, and that's the right cost.
- **Mirrored L/R FK pairs** (`gaitTargets`/`airTargets`/`idleTargets`).
  They read like pose tables; parameterizing by side would trade that for
  template-literal bone keys (per-frame string garbage) or name tables.
  The IK-side dedup already exists (`reachArm`/`handOnWall`/
  `conformHand`/`blendHandPose`, and foot/carry/hang loops over sides).
- **The wield primary vs support arm blocks.** They differ by more than
  side: socket fields, weight law (`w` vs `w·aimBlend`), midline clamp
  (primary only), trigger-finger discipline, elbow roll cones. A
  parameterized helper needs ~9 arguments and hides two different
  stories.
- **One `rig/tuning.ts`.** The M5 note imagined splitting it per concern
  once the studio's never-split constraint died. Declined: a single
  feel-constants home is what makes cross-state consistency scannable
  (every speed reference, every ease rate, one file); the `// ---` groups
  already give per-state locality.

## When to revisit (the trigger, not a date)

Profile-as-data earns its complexity when the **second humanoid variant**
exists — a zombie/NPC that wants to cherry-pick stock states with
different tuning inside its own driver (docs/animation.md's escalation
path, step 4). That consumer's real needs should shape the API, exactly
as ADR 0007 waits for a second world before extracting the vehicle kit.
Until then: variants reuse the enum + tuning (steps 1–2) or hand-roll a
custom driver over the L1 toolkit (step 3).

Likely first slice when it comes: per-`ActionDef` gating (today one
`canAct` law — grounded normal stances — covers every one-shot; melee
mid-air or a hit-react while hanging will want an allow-mask on the
action, which is data the registry already holds).
