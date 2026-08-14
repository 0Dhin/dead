# Determinism

The sim must produce **bit-identical** results on every replica, every run.
Under the authoritative model (docs/netcode.md) the server is truth, so
determinism is no longer load-bearing for correctness — it's the force
multiplier: it makes client prediction EXACT when nothing surprised it
(the lockstep-parity test), makes replays bit-faithful (the canary), lets
an at-rest neutral world cost zero bandwidth, and holds across runtimes
(a Durable Object and a browser compute the same hash — docs/platform.md).
One implementation-defined float breaks all of it — usually far from where
the bug was introduced.

## The domain

Determinism applies to code replayed on every replica:

- `content/**` — entity scripts (`onTick`) and def evaluation
- `packages/engine/src/sim/**` — the world step, ops, physics glue
- `packages/engine/src/entity/**` — the entity runtime and `ctx`

Client render code (`packages/client/**`) is **not** in the domain — it runs once
locally per frame and may use whatever math it likes (`Math.sin`, `Math.random`
for jitter, `performance.now`). The boundary is exactly the layer split.

## The rules

Inside the domain:

- **Allowed:** `+ - * /`, and the IEEE-exact `Math` functions:
  `sqrt`, `round`, `floor`, `ceil`, `abs`, `min`, `max`, `sign`, `trunc`.
- **Banned:** everything implementation-defined —
  `Math.sin/cos/tan/asin/acos/atan/atan2/sinh/cosh/tanh/hypot/exp/log*/cbrt/pow/random`,
  and any wall clock (`Date.now`, `performance.now`, `new Date`).
- **Trig:** use `dSin` / `dCos` from `@schizo/engine` ([`math.ts`](../packages/engine/src/math.ts)).
  They evaluate fdlibm polynomials over exact ops, so they're bit-identical
  across JS engines and platforms (accuracy ~1e-15). `qAxisAngle` and friends
  already use them — prefer the quaternion helpers over raw angles.
- **Randomness:** use `ctx.rng` (a deterministic per-entity PRNG whose state is
  serialized and survives authority handoff), never `Math.random`.
- **No wall clock:** time is `ctx.tick`. There is no "now".

Why `Math.sqrt` is safe but `Math.sin` isn't: IEEE-754 mandates correctly-rounded
results for `sqrt` (and the basic ops), so they're identical everywhere. The
transcendental functions are left to the implementation and differ by ULPs
across engines — fatal when that float feeds spawn-time part placement or any
hashed sim state.

## Enforcement

`packages/engine/test/determinism-guard.test.ts` scans the domain for banned
calls and **fails the build** with the offending `file:line`. It runs as part of
`npm test`. This is the anti-drift layer: the rule can't rot into a comment
nobody follows.

### The `det-ok` escape hatch

Occasionally a banned call is genuinely safe — code that runs **once on the
authoring client** and bakes its result into a replicated op (so it's never
re-derived per replica). Mark such a line:

```ts
const yaw = Math.atan2(-fwd[0], -fwd[2]) // det-ok: baked into the replicated def, not re-derived
```

The guard skips any line containing `det-ok`. Use it sparingly and always state
*why* it's safe — the justification is the point. If you can't write a
convincing reason, it isn't safe.

## Rapier notes

The physics engine is `@dimforge/rapier3d-deterministic-compat` — a build
compiled for cross-platform determinism. Some settings must be re-applied after a
snapshot restore (they aren't part of the snapshot): solver iterations, timestep.
See [`rapier` gotchas in the code comments](../packages/engine/src/sim/world.ts)
and keep restore paths in sync with init paths.
