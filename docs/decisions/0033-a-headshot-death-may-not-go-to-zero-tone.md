# 0033 — A headshot death may not go to zero tone

**Status:** accepted, 2026-08-17. Branch `dev`. One constant
(`behaviors.ts` `HEADSHOT_DRAIN`), pinned by
`packages/body/test/reaction-identity.test.ts`.

## Context

A live report: *"we will be shooting zombies and most of them fall normal but
sometimes a body will just go flying in the air."*

It is not random, and it is not the impulse. Swept headless on the shipped
zombie (`site/manifest.sim`), 8 seeds × 3 hit zones, measuring the fastest
doll part over the 4 s after a lethal hit:

| kill zone | seeds that launched | worst part speed | highest part, after the corpse settled |
|---|---|---|---|
| **head** | **7 / 8** | **160.9 m/s** (`foreArmL`) | **3.20 m** |
| chest | 0 / 8 | 7.4 m/s | 0.58 m |
| legs | 0 / 8 | 5.5 m/s | 1.06 m |

The cause is one line — `behaviors.ts`, the death branch of
`ragdollBehavior`:

```ts
const drain = wound === 0 ? 0 : clamp(1 - st.phaseTicks / DEATH_DRAIN, 0, 1)
```

A head-zone death dropped the muscle drain to a **literal zero**. Zero tone
means `track()` calls `trackRotation(target, 0, 0)`, which takes the `relax`
path in `world.ts` — stiffness `1e-9`, damping `0` — deliberately, so that a
zeroed position motor cannot act as a velocity brake (this build cannot
un-configure a motor; see the comment there). The effect at the death tick is
that **all twelve joints go free at once.**

The doll then falls as a 13-box chain with hard angular limits, doll-vs-doll
contact on, and no internal damping anywhere. On ground contact the
constraint solver pops: a single step turns a ~2 m/s forearm into 60–250 m/s.
It is always the forearm — the far end of the longest joint chain, the same
failure mode `relayIfStale`'s doc comment already records for the pin case
("the LEFT ELBOW … separated to 4.223 m for a single tick").

**Two conditions are both required**, which is why it reads as random:

1. `wound === 0`, and
2. the body carries momentum when it goes limp.

The player pawn shares the behaviour stack and shows the same split — a
standing pawn is fine, a walking one is not:

| pawn | launched | worst |
|---|---|---|
| headshot, standing | 0 / 6 | 5.5 m/s |
| headshot, **walking** | **6 / 6** | **16.6 m/s** |
| chest, walking | 0 / 6 | 11.5 m/s |

A standing target drops correctly, which is exactly why
`reaction-identity.test.ts`'s existing headshot test never caught it: its
harness holds `neutralInput()`.

## Decision

**A headshot keeps the drain ramp at half strength rather than zeroing it.**

```ts
const drain = clamp(1 - st.phaseTicks / DEATH_DRAIN, 0, 1) * (wound === 0 ? HEADSHOT_DRAIN : 1)
```

`HEADSHOT_DRAIN = 0.5` → **0 / 8 launched, worst 6.5 m/s** — a chest death's
own number.

The authored read survives. "A headshot is let go, not acted" is carried by
the *press*, not by the tone floor: `wound === 0` still skips `pressWound`
entirely, so the headshot corpse never reaches for its wound, and it is still
half as muscled as a body death on the way down. The existing assertion
(`head < chest * 0.75` on arm travel) passes unchanged.

## What was rejected, and why — measured

This is **not a dial to shade.** Every partial measure failed, and one was
worse than no fix at all:

| tried | result |
|---|---|
| **`HEADSHOT_DRAIN = 0.5`** | **0 / 8, worst 6.5 m/s** |
| `HEADSHOT_DRAIN = 0.25` | 6 / 8, 179.0 m/s |
| constant 0.12 tone floor | 4 / 8, 41.3 m/s |
| ramp to zero over 14 ticks at 0.35 | **7 / 8, 318.6 m/s — worse than the bug** |
| zero tone only once the body is slow | 2 / 8, 91.6 m/s |
| rigid-body damping on all parts (ang 4 / lin 0.15) | 5 / 8, 151.5 m/s |
| motor floors (stiffness ≥ 0.5, damping ≥ 40) | 5 / 8, 61.4 m/s |
| disable dismemberment (no neck sever) | **identical** — decapitation is not involved |
| disable doll-vs-doll collision | **worse** — 250.2 m/s, 8.94 m |
| clamp part velocity every ragdoll tick, cap 12 m/s | 7 / 8, 140.4 m/s |

Two of those rows are worth keeping in mind beyond this ADR.

**A pre-step velocity clamp does not work.** The pop is produced *by the
solver step*, so clamping before it leaves the 140 m/s intact and the body
still travels 2.3 m in the frame it happens. A general safety net would have
to run after the step. Rapier 0.19's JS bindings do not expose
`maxCorrectiveVelocity` either (`RawIntegrationParameters` offers only
`normalizedAllowedLinearError`, `normalizedPredictionDistance`,
`contact_natural_frequency`, and the iteration counts), so the engine-level
depenetration clamp that would normally cover this is not reachable from
here.

**Removing doll self-collision makes it worse, not better.** The freed limbs
simply travel further. Self-collision is not the pump; the free chain is.

## Consequences

- One constant, in the determinism domain: the CONTENT stamp moves.
- A headshot corpse is measurably less limp on the way down than it was.
  Numerically it is bounded (half a body death's muscle, no press), but it is
  a feel change and **it has not been watched on real hardware** (C2/C3).
- The goldens are untouched — `packages/stage/src/scenarios.ts` drives no hit
  ops, so no scenario reaches the death branch.
- The wider lesson is recorded rather than acted on: **zero is a load-bearing
  value in this rig.** `world.ts`'s `trackRotation` and `velocity` both carry
  comments about a zeroed motor behaving as something other than "off", and
  `muscle.ts`'s `bend` already keeps an epsilon stiffness for the same
  reason. This ADR is the third instance of the same shape. A behaviour that
  wants "fully limp" should say so through a regime, not by multiplying every
  gain by zero.
