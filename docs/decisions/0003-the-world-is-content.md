# 0003 — The world is just another content folder

**Status:** accepted, 2026-08-07

## Context

Every ancestor kept the curated scene in a privileged place: fy hardcoded
it in the server, tapestry/schizo gave each world a `world/` directory
that CONTAINED the entities. The kit wants the opposite emphasis: open the
repo and it's packages or content, and anything in content should be
copyable between sites.

## Decision

`content/world/` — `world.ts` (the bootstrap), `environment.view.ts` (the
look), `help.view.ts` (the hints) — is an ordinary content folder,
registered through the site manifests like everything else
(`export { bootstrap } from '../content/world/world'`).

This is not a naming trick; it holds under the machine-checked rules with
**zero carve-outs**: `world.ts` imports only `@schizo/engine` and spawns
by def-name strings through the SpawnSubmitter, and the view files import
only `@schizo/client`/`three`. Copy the folder to another site and its
scene comes along — spawn names resolve against whatever that site's
manifest registers.

Everything site-specific that is NOT portable — the manifests (which
folders this site loads), `config.ts` (ports, NET, CONTENT, seed), the
entries, tool configs — lives in `site/`, the one shell.

## Consequences

- The portability pass needs no special cases, and P-rules read cleanly:
  content never imports the site, the site may import content entry files.
- "Change the scene" and "add a thing" are the same recipe.
- A world that grows site-coupled logic (reading config, naming manifest
  internals) will fail the check — which is the design working, not a
  limitation: that logic belongs in `site/main.ts`.
