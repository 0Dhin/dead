> **Inherited record — schizo ADR 0020.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0020`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0020 — Vehicle machinery returns to world content (reverts 0019)

**Status:** accepted (2026-07-21) — supersedes 0019, reinstates 0007's stance

ADR 0019 extracted the vehicle kit to `@schizo/vehicle` when the
portability arc (0018) made `dunes` a "second consumer." But that consumer
turned out to be a BYTE-IDENTICAL copy of the playground truck — an empty
`diff` between the two `VehicleSpec`s. So the extraction proved
*portability* (the same truck runs in two worlds on shared machinery) but
never proved the *abstraction's shape*: 0007 wanted "two consumers to shape
the API," and instead the API was shaped by ONE vehicle and copied. The
`VehicleSpec` seams have still never been stressed by a genuinely different
vehicle.

And the owner's intent for schizo is the opposite of a shared vehicle:
worlds should have very DIFFERENT vehicles. Given that, a shared package is
the wrong default — it optimizes for the DRY of one common vehicle, the case
we don't actually expect. The kit moves back beside each world's vehicle
folders as `world/entities/vehicles/kit.ts`.

## Decision

- **The whole kit returns as one file per world** — `vehicles/kit.ts` next
  to that world's truck/trailer folders: the spec shape, assembler, drive
  script, swing detents, cosmetic builders, and the stock palette. The move
  changed only the import specifier in each vehicle folder
  (`@schizo/vehicle` → `../kit`) and zero behavior; goldens/scenarios stay
  byte-identical.
- **The copy-portable unit is the whole `vehicles/` category** (ADR 0018),
  not a lone `truck/` folder: truck, trailer, and `kit.ts` travel together.
  A category `kit.ts` beside the folders is exactly 0018's sanctioned shape
  (shared world code beside the folders, never imported from inside one).
- **Still SIM DOMAIN**: `schizo check` scans `vehicles/kit.ts` as world
  sim code like every `entity.ts` (IEEE-exact math, `dSin`/`dCos`,
  `ctx.rng`, no wall clock). The engine determinism-guard's `SIM_PATHS` no
  longer lists `packages/vehicle/src` — the package is gone.
- **The cost is real and accepted** (the same one 0007 named): a machinery
  fix now lands once PER WORLD that copied the kit, and can drift. Today
  that's two identical copies. We take that over a package whose seams were
  never validated — and revisit only if a fix genuinely must land in
  lockstep across many worlds, at which point the pawn template (a package)
  is the proven move, extracted against vehicles that actually DIFFER.

## Declined

- **Keeping the 0019 package.** It already kept specs/feel world-owned, so
  it did support divergent vehicles — but it makes "share one vehicle" the
  path of least resistance, and re-packaging later (if worlds converge) is
  cheaper than un-packaging an abstraction that over-fit one truck.
- **Per-folder kit copies** (a kit inside each of `truck/` and `trailer/`,
  so each folder is independently portable). That multiplies the copies
  WITHIN a world and re-forks the fix N times per world; the category kit
  beside the folders is one copy per world, which is the 0018 unit anyway.
