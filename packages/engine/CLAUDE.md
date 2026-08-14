# packages/engine — CLAUDE.md

(Ported through fy → tapestry → schizo; where older comments say "world
content" they now mean `content/` + the frozen `test/fixtures`.)

The sim core and the **only** home for generic mechanisms. Read the root
[`CLAUDE.md`](../../CLAUDE.md) and [`docs/architecture.md`](../../docs/architecture.md) first.

## Rules specific to this package

- **No entity-specific knowledge.** The engine must not branch on "if this is the
  player" or "if this is the deagle". If you're tempted to, the logic belongs in
  a world's entity script or a new `EntityDef` field the engine treats
  generically. Special cases here are the altitude smell to avoid.
- **This is the determinism domain** (`src/sim`, `src/entity`, plus the shared
  homes `src/body.ts` and `src/math.ts`). IEEE-exact math only; trig via
  `dSin`/`dCos`; randomness via the seeded PRNG; no wall clock. The
  `determinism-guard` test enforces it — for these paths AND `@schizo/body`
  — and `npm run check` applies the same rule to worlds; what "banned" means
  lives once in `src/det-guard.ts`, imported by both enforcers.
  See [`docs/determinism.md`](../../docs/determinism.md).
- **`src/math.ts` is the shared helper home.** New vector/quat/ease/clamp helpers
  go here so both sim and render import one definition. Add, don't duplicate.
- **The `ctx` contract is the sandbox boundary** (`entity/ctx.ts`). Scripts get
  capabilities, not objects — no Three.js, no sockets, no DOM, no clock. Widen it
  deliberately; every capability is API every entity can use forever.
- **Ops are the determinism spine** (`sim/ops.ts`, `net/protocol.ts`). Structural
  change = an ordered op, applied at a tick boundary. Continuous change = the
  state lane. Keep the two lanes distinct.
- After a snapshot restore, re-apply anything set at init that isn't in the
  snapshot (solver iterations, timestep). Restore paths must mirror init paths.

## Map

- `sim/world.ts` — `SimWorld`: tick loop, ops (`applyOp` is exhaustive — a new `Op` variant is a compile error), authority/islands, derived-placement pins (`applyDerivedPlacements` → the shared `pinParts`), `BodyCap` factory, prefab + snapshot serialization. Large; navigate by section.
- `entity/def.ts` — `EntityDef` and all its pieces (parts/joints/seats/rig/wieldable). The canonical, well-commented reference.
- `entity/ctx.ts` — the script capability contract.
- `entity/flows.ts` — pure builders for the seat / gear / unseat / ragdoll op sequences, shared by the hub and both offline mirrors (one source, like `validGear`).
- `math.ts` — deterministic math + shared helpers.
- `net/` — protocol, the declarative field-table state codec (`state.ts` — one table drives encode/decode), driver.
- `test/` — executable specs; add to them when you add an invariant.
