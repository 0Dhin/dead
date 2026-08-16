# 0027 — World-scoped content services key on `ctx.worldKey`

**Status:** accepted, 2026-08-16
**Where:** `Ctx.worldKey` (`packages/engine/src/entity/ctx.ts`), its one
assignment in `buildCtx` (`packages/engine/src/sim/world.ts`), and its first
consumer, the attack/tumble budgets (`content/creatures/kit.ts`, `budgetIn`)
**Pinned by:** the two-worlds test in `site/test/horde.test.ts`

## The problem

The horde's attack and tumble budgets are WORLD state that no single creature
owns: "how many of us are mid-swing right now" is a question about the crowd,
not a member, so it cannot live in any entity's `ctx.state`. They were module
globals in `content/creatures/kit.ts`, keyed on `ctx.tick` to roll over each
tick — which is correct for exactly one `SimWorld` per process and silently
wrong for two:

- the horde bench builds worlds back-to-back in one process, so each scene
  started with the previous scene's `prev` count for one tick;
- a multi-room host (several matches in one isolate, the Durable Object
  future in docs/platform.md) would cross-throttle rooms — a crush in room A
  spending room B's attack tokens;
- two worlds on the SAME tick number interleaved would corrupt both, with no
  error and no test failing.

## The decision

The ctx contract grows one field: `worldKey`, an opaque frozen object, one per
`SimWorld` for its whole life (snapshot restore keeps the world object, so it
keeps the key). Content that must keep world-scoped state outside `ctx.state`
keys a `WeakMap` on it, as `budgetIn` in the kit now does.

Why a sentinel and not the world itself: scripts get capabilities, never
objects with reach (the `ctx` contract is the sandbox boundary —
`packages/engine/CLAUDE.md`). The key can only be compared, which is the whole
API. Why a `WeakMap`: a dead world's budgets go with it, and a WeakMap keyed
by identity is never iterated, so determinism (sorted-order rules, D-rules)
is untouched by construction.

## What this does not change

Per-entity state still belongs in `ctx.state` (it rides snapshots and
handoffs; a WeakMap entry does not). The budgets deliberately do NOT ride
snapshots, same as before: they re-derive within one tick of resumed play,
and a one-tick soft-open of the attack gate after a restore is invisible
against a 24-tick windup.
