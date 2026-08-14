> **Inherited record — schizo ADR 0002.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0002`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0002 — The pawn is world content; the machinery is a package

**Status:** accepted (2026-07-18); amended 2026-07-19 (à-la-carte pawn)

The player is an entity like any other (fy proved it). @schizo/body is a
LIBRARY — movement modules, abilities, the humanoid rig, the interaction
policy — and registers nothing; every world owns a thin
`world/entities/pawn/` folder plus the COPIED tuning table (the shadcn
model). Movement feel is the most-edited data in a game; it must be an
editor buffer away, not behind a params API in node_modules. Tuning rides
PlayerState (`st.t`) so machinery modules read it without signature churn —
values are def-identical on every replica, so determinism is unaffected.
Removal is deletion + `pawn: null` (spectator worlds are first-class:
the hub spawns nothing, the client free-flies).

## Amendment (2026-07-19) — à-la-carte: the generic pawn is LEAN

`pawnEntity(tuning, opts?)` now ships lean by default: walk/jump/fly,
hang/vault/wallrun, grab, and E-interact — the core sandbox every world uses.
The **wield** ability (equip/stow/draw/fire) and its gear `slots` are **opt-in**
(`{ wield: true }`), because weapons are content most worlds don't ship (the
playground has none). The fixtures + gear tests opt in, so the weapon machinery
stays pinned; a world with weapons opts in and supplies its own wieldables.

What is NOT à-la-carte, on purpose:
- **Locomotion moves** (mantle/hang/wallrun/vault/ledge) and **grab/interact**
  stay baked. They're the core feel + sandbox, golden-pinned, and dispatch
  order matters — a plug-in move/ability array is deferred until a second
  character shape needs it (avoid speculative generality; keep the goldens).
- **Tuning** stays copied per world (the original decision), not a params API.

Humanoid identity and the engine's humanoid seams (flow seat names, rider
sizing) moved out to the pawn alongside, so the engine now holds no humanoid
policy. (Wiring details in `docs/port-notes.md` → CP-p1…p3.)

One more deliberate shape, recorded so it isn't mistaken for drift: the pawn
exists **three times** — the frozen `engine/test/fixtures/player` copy (the
golden digests' pin, never edited), the live `@schizo/body` package (the
machinery worlds consume), and each world's thin assembly
(`world/entities/pawn/`). The golden-parity suite asserts the first two stay
byte-equivalent; when the live pawn deliberately diverges, that test is
re-scoped by an ADR, never silently loosened.
