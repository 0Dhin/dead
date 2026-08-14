# ⚠ packages/ — you are OUTSIDE the safe zone

This is the kit's machinery. A change here alters behavior for every thing
built on it — and for every other site that copies this kit. This is
deliberately the high-friction path: the committed guard hook will ask a
human to approve your edits here, and that is working as intended.

Before editing, raise your altitude:

1. **Should this be content instead?** If you're here to make an entity
   possible, you're probably at the wrong altitude — most things are a
   def shape + a `ctx` capability that already exist. Check
   [docs/RECIPES.md](../docs/RECIPES.md) first.
2. **Which seam does this hang off?** The extension points are enumerated
   in [docs/architecture.md](../docs/architecture.md) ("seams worth
   knowing"). A feature that fits no seam needs an ADR, not a shim.
3. **Know the gates you're touching.** Engine sim code is the determinism
   domain (D-rules) and changes the CONTENT stamp; the goldens pin the
   rig byte-exact (G-rules); `packages/server` must stay runtime-agnostic
   (N6 — no `node:`, no sockets, no wall clock); the engine must never
   learn a def name (see `engine/CLAUDE.md`).
4. **Finish like framework work**: tests for new invariants, an ADR for
   non-obvious calls, all three greens, and say plainly what you did NOT
   verify (feel, real-GPU visuals).
