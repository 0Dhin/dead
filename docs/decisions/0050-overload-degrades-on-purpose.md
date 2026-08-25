# 0050 — Overload degrades on purpose

**Status: ACCEPTED** (2026-08-25). The catch-up clamp in
`packages/client/src/net/authority.ts` (`MAX_CATCHUP_STEPS`), the load
governor in `packages/client/src/render/governor.ts`, its consumers in
`rig.ts` (`loadShed`) and `avatar.ts` (`setLoadShed`), pinned by
`site/test/governor.test.ts`. Phase 1 of the 120-fps campaign.

## The problem, captured live

Staged 80-zombie press, 2026-08-25: the dev panel read **SIM 117.9 ms ×15
at 29 fps** — the fixed-step accumulator repaying fifteen 7.9 ms ticks
inside one frame, forever. The loop had no step ceiling (only the outer
0.25 s dt clamp), so a tick costing more than its frame share owed MORE
ticks next frame: the textbook spiral of death. On top of it, every
distance LOD this renderer has attenuates with range — and a press deletes
range — so the tick itself tripled (~4 → ~13 ms) exactly when the spiral
multiplied it.

## The two decisions

1. **The clamp: at most 2 catch-up steps per frame, and the refused whole
   ticks are SHED, not owed.** Under sustained overload the world runs
   fractionally slower than the wall clock — imperceptible — instead of
   the frame dying, which is what everybody perceives. The sub-tick
   remainder is kept (it is the render alpha; dropping it would pop the
   interpolation). LOCAL authority only: a hub ticks on its own interval
   and can never spiral this way, and a match client tracks the hub's
   clock through its own machinery. Determinism untouched — a tick is a
   tick; only how many land per wall-second changes, which replays (tick-
   indexed) never see.

2. **The governor: sustained overload sheds RENDER quality, never sim.**
   A pure hysteresis decision (~0.3 s of overload to engage a level, ~4 s
   of headroom to release one; a single hitch does nothing) driving two
   knobs: every rig pose stride doubles per level — band 0 included,
   because a press is all band 0 — and the hero-avatar budget halves
   (32→16→8; evictees land on the crowd tier, which costs ~nothing per
   body since K_j). **Player-possessed bodies are exempt** — the player's
   own pose is the feel and it never degrades. Render-only by rule: a
   wall-clock-driven knob must never reach the deterministic sim (D-rules);
   sim-side press relief is its own, deterministic, Phase-2 work.
   The panel prints `governor shedding L<n>` while active, because a perf
   reading taken degraded without saying so is the honesty failure the
   panel exists to prevent.

## Measured

Same staging, same sitting, before/after: 29 fps · SIM ×8–×15 · rig 11.7 ms
→ **88–99 fps · SIM ×1 (3.7–5.3 ms) · governor L2**, while the press
actively ate the pawn (health draining on screen). Recovery verified live:
L2 → L1 → release as the fight eased. Goldens: structurally untouched —
no `lodCenter`, no `loadShed`, byte-identical path.

## What this deliberately does NOT do

It does not make the press tick cheaper — at level 2 with the clamp busy,
the game is running honestly slow. The zombie-vs-zombie contact diet and
press-aware (deterministic) brain striding are Phase 2, gated on the crush
profile. This ADR only guarantees the frame never dies of it.
