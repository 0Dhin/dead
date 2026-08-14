# Conventions

Small rules that keep the codebase clean, findable, and low-bloat. The
invariants (determinism, derived state) are in [`CLAUDE.md`](../CLAUDE.md); this
is the everyday style.

## Constants

- **Tunable numbers live in `SCREAMING_CASE` at the top of the file**, grouped by
  concern, each with a comment explaining *why that value* — what feels wrong if
  you move it. Feel-tuning happens by editing these, so they must be easy to find
  and understand. (See the playground's `content/pawn/tuning.ts` for the model.)
- **A value shared by sim and render gets exactly one definition**, exported and
  imported by both. The reference example is `carryAnchorFor` in
  [`entity/def.ts`](../packages/engine/src/entity/def.ts) — "SINGLE SOURCE for the
  sim (carry spring) and the renderer (arm IK)". Never type the same magic number
  into a sim file and a render file; they *will* drift (the review found several
  lockstep constants that already had). When a tuning constant must be shared
  across the layer boundary, put it where both can import it and comment the link.
- **A constant in METRES on a character belongs to a BODY, not to the world.**
  Characters come in sizes ([ADR 0007](decisions/0007-bodies-come-in-sizes.md)),
  so a length that describes a body — a reach, a probe, a plant height, an IK
  guard — multiplies by the right factor for the body it belongs to. WHICH
  factor is the content of the decision, not a detail: a stride is a leg, a
  wall probe is a radius, a ledge grab is an arm, a bob is a height. Every
  factor is exactly 1 for the canonical body, so this costs the default
  character nothing and cannot move the goldens.
  Left unscaled these do not read as a wrong number, they read as a broken
  character: a 1.35 m ground probe cast from a 1.575 m body centre made the rig
  conclude a standing giant was AIRBORNE, so it played the falling pose while
  the physics stood correctly on the floor.

## Reuse before you write

- Shared vector/quat/ease/clamp helpers live in
  [`math.ts`](../packages/engine/src/math.ts): `vAdd/vSub/vScale/vDot/vCross/vLen/
  vNorm/vClampLen/vLerp`, `qMul/qRotate/qAxisAngle/qFromYawPitch/qConj/qNorm`,
  `clamp`, `smoothstep`, `dSin/dCos`. **Grep here first.** Don't inline
  `t*t*(3-2*t)` (use `smoothstep`) or `Math.min(1,Math.max(0,x))` (use `clamp`)
  or a hand-rolled normalize (use `vNorm`/`vLen`).
- Before adding a helper or a block of logic, check the adjacent files for an
  existing one. Duplicated definitions across files are the drift hazard the
  single-source rule exists to prevent.

## Comments

- **Say why, not what.** The reader can see *what* the line does; they can't see
  what constraint made it necessary or what breaks if it changes. This codebase's
  comment culture (see `engine/src/entity/def.ts` and `content/pawn/`) is a
  genuine asset — match its density and preserve it. A comment that just
  restates the code is noise; a
  comment that encodes a non-obvious constraint is gold.
- A constant's comment should state its coupling ("rig pelvis rides 0.3 lower",
  "must sit between run 7 and sprint 11") so the next tuner doesn't break a
  lockstep silently.

## Naming

- `L`/`R` suffixes for paired limbs/bones (`armL`, `handR`, `thighL`). Mixing
  them up is a recurring class of bug — double-check paired blocks.
- `dSin`/`dCos` (deterministic) vs. `Math.sin` (banned in sim) — the `d` prefix
  marks the determinism-safe version.
- Ops are past-tense structural facts; capabilities on `ctx`/`BodyCap` are verbs.

## File size & findability

- Agents (and humans) can't hold a 1,700-line file in working memory.
  `render/rig.ts` got this treatment in schizo ADR 0009 (per-state modules under
  `rig/states/`, overlays and the scratch toolkit split out — the driver keeps
  only orchestration). When you add a self-contained subsystem to a large file,
  prefer a new file or a clearly delimited, commented section.
- **Two files are over the line today and the rule has not been enforced on
  them** (measured 2026-08-14): `engine/src/sim/world.ts` at **3,500 lines** —
  twice the threshold, and named as the candidate here since before it doubled
  — and `client/src/render/rig.ts` back to **2,021** after its split. Both are
  orchestrators that accreted systems. Stated rather than quietly tolerated:
  the next subsystem either of them grows is the one that should arrive as a
  new file.
- One fact per constant, one concern per function. If a function grew a second
  responsibility, that's the seam to split on.

## Tests as specs

When you add or change an invariant, add or update the test that encodes it
(`packages/engine/test/`). A rule that lives only in prose rots; a rule with a
test fails loudly when broken. The `determinism-guard` test is the template:
it turns "don't use `Math.sin` in sim code" from a request into a build failure.
