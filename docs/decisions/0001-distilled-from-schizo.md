# 0001 — Distilled from schizo: one site, packages or content, no codegen

**Status:** accepted, 2026-08-07

## Context

Third pass at the same idea. fy proved the repo shape (one game, tiny
tooling, docs with teeth). tapestry inverted fy into a framework — and
grew a CLI, generated manifests, a scaffolder, and multi-world workspaces
to stay game-agnostic. schizo (a tapestry fork) built the newest tech —
the active ragdoll, the WebGPU/TSL stack, the Authority seam — but carried
the framework weight, of which exactly one game ever existed.

## Decision

A fresh repo (`git init`, provenance recorded in the first commit; the
ancestors stay local as the archive) that keeps schizo's tech in fy's
shape:

- **One site.** No `packages/cli`, no `packages/create`, no `kits/` +
  `games/` governance. `kits/body` is promoted to `packages/body` — for a
  kit meant to be the base of many sites, character machinery IS shared
  machinery (the two-consumer rule is satisfied by the kit's purpose).
- **No codegen.** The generated `.schizo/` manifests become two
  hand-written files in `site/` — adding a thing is 2 lines. The gen-time
  `worldHash` becomes the `CONTENT` constant in `site/config.ts`, and
  `npm run check` recomputes it from the sim closure + the packages'
  determinism-domain sources, failing with the paste-ready value — the
  stamp cannot rot, and the codegen step it replaced buys nothing.
- **`schizo.config.ts` dissolves** into `site/config.ts` + plain options
  at the two call sites (`site/main.ts`, `site/server.ts`) — the config
  indirection existed for a framework that no longer wraps the calls.
- **The check survives, the CLI doesn't.** The determinism import-graph
  guard, the copy-portability guard, and the CONTENT gate live in
  `packages/engine/src/check/` as a plain-node npm script (fy's pattern).
- **`@schizo/*` stays the package scope** — zero renames, and content
  written against schizo remains compatible.

## Consequences

- Open the repo: `packages/`, `content/`, `site/`, `docs/`. Nothing else.
- Content folders are universal across sites built on this kit (P-rules).
- Anything schizo had that this repo dropped stays recoverable in the
  schizo repo — including the distributed netcode (see 0002) and the
  multi-game machinery.
- What was lost with the CLI: `schizo dev`'s hub auto-restart. Documented
  cost: restart `npm run dev:server` after sim edits; the CONTENT door
  refuses stale tabs loudly.
