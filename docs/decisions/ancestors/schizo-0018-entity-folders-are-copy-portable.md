> **Inherited record — schizo ADR 0018.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0018`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0018 — Entity folders are copy-portable units (checked)

**Status:** accepted (2026-07-21)

An entity folder — a directory under `world/entities/` containing
`entity.ts` — is the unit of world content you copy into another world.
`schizo check` now enforces what was previously folder-per-thing
discipline: no file may import from inside an entity folder except that
folder's own files, and no world file may relatively import outside
`world/`. The rule binds sim AND view files. Escape hatch:
`// portable-ok: <reason>` on the import line (the det-ok idiom).

## Problem

"Many very different worlds" is the framework's point, and "copy the
truck folder into another world and it just works" is the concrete wish.
The engine↔world boundary is machine-enforced (det-guard, three bans,
manifests, hashes), but the boundary BETWEEN entities was convention
only — nothing stopped `truck/entity.ts` importing
`../../warehouse/entity`, and one such import silently turns a portable
folder into a load-bearing tangle. The playground happened to be clean
(the only cross-folder imports were the two category kits); a rule makes
that permanent instead of lucky.

## Decision

- **The copy unit is the OUTERMOST entity folder** (nested `entity.ts`
  travels with its parent — you copy the whole thing).
- **Shared world code lives BESIDE the folders, never inside one**: a
  category `kit.ts` (`vehicles/kit.ts`, `weapons/kit.ts`), a root
  `props.ts`. Copying an entity means "the folder + the kits it names" —
  mechanical, and the check's error message teaches exactly that. A
  shared module importing INTO an entity folder is equally banned (it
  would couple the kit to one consumer).
- **World files may not relatively import outside `world/`** — app code
  (`src/`, generated manifests) reads the world; the world never reads
  back. This is what makes a world folder meaningful as a unit at all.
- **Views are bound too.** Portability is a property of the folder, not
  of its sim half.
- **Machinery that outgrows a kit graduates to a package** (the pawn
  template, ADR 0002; vehicles are ADR 0007's pending case). The rule
  makes that pressure visible instead of letting a kit quietly become a
  second engine.

## Declined

- A config/manifest of allowed shared modules — the layout already
  declares it (beside the folders = shared); config would just restate
  the filesystem.
- Enforcing bare-package imports per entity (e.g. an entity pinning its
  own npm deps) — package.json is world-level; a copied folder's package
  needs surface in the type errors immediately.
- A `schizo copy <entity>` command — premature; the rule makes manual
  copying safe first. Revisit if copying becomes routine.
