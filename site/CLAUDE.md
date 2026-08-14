# ⚠ site/ — you are OUTSIDE the safe zone (mostly)

The site is the one thin shell that hosts content. Three files here are
part of the normal add-a-thing recipe and stay frictionless:

- `manifest.sim.ts` / `manifest.client.ts` — the registration lines
- `config.ts` — the CONTENT re-stamp `npm run check` asks for

Everything else is machinery, and the guard hook will ask a human:

- `main.ts` — the app assembly (pawn options, protectedDefs, URL toggles)
- `server.ts` — the ONLY file in the repo allowed to touch `node:`/`ws`;
  it is the Durable-Object seam (docs/platform.md)
- `vite.config.ts` / `vitest.config.ts` / `tsconfig.json` — remember the
  subpath-before-barrel alias ordering and `dedupe: ['three']`
- the deploy shape lives at the REPO ROOT (`/wrangler.jsonc`), not here —
  Workers Builds reads it from the directory it installs in ([docs/platform.md](../docs/platform.md))
- `test/` — site-level content tests; fine to extend alongside content,
  but they pin behavior, so removals deserve eyes

If a site edit exists to make one piece of content work, question it:
content must not depend on the site (P2) — that coupling is the thing the
kit is built to prevent.
