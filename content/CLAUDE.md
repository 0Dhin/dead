# content/ — the safe zone

You are in the right place to create. A thing is a folder **inside a
category**: `weapons/`, `creatures/`, `vehicles/`, `scenery/` — sim in
`entity.ts` (default-exports the def), looks in `view.ts`, animation in
`anim/*.view.ts`, audio beside them. Code two things in a category share
goes in its `kit.ts`, beside the folders. Trivial data joins a single-file
category (`props.ts`). The world itself is `content/world/` — `layout.ts`
is the map, `terrain.ts` is the ground's recipe (ADR 0094), and the
studio's world tool edits both.

`pawn/` is the one folder at the root, because it is the player rather
than one of a kind. `site/test/registered.test.ts` holds both halves of
this: every folder registered, and no second root singular.

Register a new thing with two lines in `site/manifest.sim.ts` (+1 in
`site/manifest.client.ts` if it has a view), then run `npm run check` and
paste the CONTENT stamp it prints into `site/config.ts`. Those three files
are part of this recipe — editing them is normal.

The two rules the checker holds you to:

1. **Import only `@schizo/*` and your own folder's files.** Code two
   things share goes BESIDE their folders (a category `kit.ts`), never
   inside one — that's what makes a folder copyable into another site.
2. **`entity.ts` and everything it reaches is the determinism domain**:
   `dSin`/`dCos` for trig, `ctx.rng` for randomness, `ctx.tick` for time.
   No three.js, no assets, no view imports from sim files.

Multiplayer needs nothing from you — the entity picks a lane by its def
shape (docs/netcode.md). If a thing seems to need an engine change, stop:
that's a framework-altitude decision (see ../CLAUDE.md, "The altitude
rule").

**Look at what you made — `npm run dev`, then `/studio/`** (docs/studio.md).
Two of the four tools are for exactly this work and neither needs you to play
the game to reach the thing you are judging: `/studio/model/?def=<yours>` puts
ONE def on a bench with its colliders, sockets and bones, and answers
`studio.facts()` / `studio.checks()` about it; `/studio/world/` places it on
the real map and writes `content/world/layout.ts` back. A new thing that has
never been on the bench is a thing whose proportions nobody has checked.
