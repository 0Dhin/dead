# 0118 — A corpse may not be teleported into a free root

**Status:** accepted, 2026-09-06. Branch `dhin`.
**Where:** `ROOT_HOLD_TICKS` + `DollState.rootHold` (`body/src/doll.ts`,
armed in `dollCrash`, spent in `ragdollTick`) and `DEAD_FLOOR_CORE` /
`DEAD_FLOOR_ARMS` (`body/src/behaviors.ts`).
**Pinned by:** `site/test/corpse-launch.test.ts` — in the site suite rather
than the body package's, because both doors need shipped CONTENT to open
(the zombie's doll LOD, the pawn's `HEADSHOT_LETHAL`).

## The report

> *"sometimes the zombies will just go flinging up in the air sort of
> randomly and to a degree that just wouldn't ever happen and it looks like a
> bug. it seems to happen randomly but it mostly happens when a zombie dies
> or when our player dies."*

The same sentence [ADR 0033](0033-a-headshot-death-may-not-go-to-zero-tone.md)
answered a month ago, and the same underlying pathology it named: a
thirteen-box chain with nothing holding it, answering **one solver step**
with hundreds of m/s. Its fix was correct and is untouched. What it closed
was one door of three; two more were open, and the words "zombie" and
"player" in the report are the two of them.

Measured headless on the shipped content (`site/manifest.sim`), worst part
speed and worst part height over the four seconds after a lethal hit, eight
seeds:

| kill | before | after |
|---|---|---|
| **pawn, headshot** | **8/8 launched · 202.6 m/s · a part 5.83 m up** | 0/8 · 4.6 m/s · 1.69 m |
| pawn, chest | 0/8 · 4.7 m/s | 0/8 · 4.6 m/s |
| **zombie at 25 m, head** | **7/8 · 99.8 m/s** | 0/8 · 9.2 m/s |
| **zombie at 40 m, head** | **7/8 · 243.2 m/s · 2.67 m** | 0/8 · 9.0 m/s |
| zombie at 25 m, chest | 7/8 · 30.4 m/s | 0/8 · 6.8 m/s |
| zombie at 3/8/14 m | 0-5/8 · ≤ 8.5 m/s | unchanged |
| ten killed at once, 1.4 m apart | 142.5 m/s · **4.9 m up** | 33.2 m/s · 1.5 m |

## Door 1 — the player: the drain's END is a zero too

ADR 0033 fixed the headshot's tone at the drain's *start* and left its
*finish* alone:

```ts
const drain = clamp(1 - st.phaseTicks / DEATH_DRAIN, 0, 1) * (wound === 0 ? HEADSHOT_DRAIN : 1)
```

`DEATH_DRAIN` is 55, so at tick 55 this is a **literal zero** for every death,
headshot or not — and zero tone is exactly what ADR 0033 measured as the bug:
`track()` calls `trackRotation(target, 0, 0)`, `world.ts` takes the `relax`
path (stiffness 1e-9, damping 0), and all twelve joints go free on one tick.

Traced tick by tick on a pawn headshot corpse, which by then is lying still:

| tick | fastest part |
|---|---|
| 50 | 0.67 m/s (pelvis) |
| 60 | 1.30 m/s (pelvis) |
| **67** | **54.24 m/s (armR)** |
| 74-86 | 5-13 m/s, still ringing |

A **chest** death escapes only by accident, and the accident is worth
recording: `pressWound` runs to `CLUTCH_HOLD` 100, so three of the corpse's
joints are still actuated when the drain zeroes at 55, and by the time *they*
let go the body has settled. Nothing designed that; the two constants simply
happen to be 55 and 100.

**Decision: the death drain lands on a floor, and the ARMS get a lower one
than the rest of the body.** `DEAD_FLOOR_CORE = 0.3`, `DEAD_FLOOR_ARMS = 0.1`.

A single floor cannot do both jobs, and finding that out is most of what this
half cost. The arms are chasing `SPRAWL`, which is a pose a body is meant to
REACH on the way down — `armFwd(0.55, …)`, a forward lift. A muscle still
holding it once the body is on the ground points a SUPINE arm at the sky,
which is the exact complaint the sprawl work fixed and which
`corpse-pose.test.ts` measures as `armSky`. The core's targets, by contrast,
are small angles (`spineRot(0.06, 0.16)`, a knee at −0.25) that cost nothing
to keep holding.

Worst part speed over five seconds, and `corpse-pose`'s sky number (bound
0.4, today's value 0.21):

| core · arms | worst | sky |
|---|---|---|
| 0 · 0 (shipped) | **202.6 m/s** | 0.21 |
| 0.1 · 0.1 | 13.2 | 0.21 |
| 0.2 · 0.2 | 4.6 | **0.54** |
| 0.2 · 0.1 | 9.5 | 0.19 |
| **0.3 · 0.1** | **4.6** | **0.21** |
| 0.3 · 0.12 | 4.6 | **0.56** |
| 0.4 · 0.1 | **50.7** | **0.51** |

The last two rows are the warning label, and they are why the constants carry
the table: **this is not a monotone dial**, for the same reason ADR 0033's own
table was not. An intermediate hold is the worst of both — too weak to reach
the pose, too strong to let gravity flatten it. Move either number and
re-measure both columns.

Two shapes were built and rejected on the way, each because it failed the
other column:

- **A pure damper at the tail** (stiffness drains to 0.02, damping held at a
  0.2-tone muscle — a `dampBoost` knob added to `MuscleOpts` to break
  `track`'s ζ ≈ 1 coupling). Physically the most honest answer, and it is what
  a dead joint has: friction without a pose. It measured `armSky` **0.95** —
  the brake parks the arms wherever the fall left them, which is worse than
  either extreme. The engine's own comment in `trackRotation` predicts it
  ("a pure damper is a hard velocity brake, not a limp joint").
- **A damping floor on `world.ts`'s relax path itself** (the root fix, since a
  frictionless twelve-joint chain is the real defect). It removes the *flight*
  outright at any value tried — maxY 5.83 m → 1.69 m at a relax damping of
  0.5 — but leaves a forearm spiking to 50-70 m/s, and it buys nothing on top
  of the floors above (0.1 · 0.1 measures 13.2 with the engine floor at 2, 5
  or 15, and 13.2 with it off). Not worth an engine-wide change to the
  meaning of "relaxed" for no measurable gain.

This is still ADR 0033's closing lesson taken literally — *zero is a
load-bearing value in this rig; a behaviour that wants "fully limp" must not
spell it by multiplying every gain by zero.*

## Door 2 — the zombie: a teleport into a root that just went free

The bigger one, and the one that throws whole bodies rather than limbs.

[ADR 0009](0009-the-doll-hibernates.md)'s doll LOD sleeps a doll's
parts **in place** while its capsule walks on — past `sleepDist` 20 m, or
behind `hideRanks` 2 bodies **at any distance**, which is most of a horde
standing in front of you. Measured drift by the time such a body is shot:
**1.8-2.3 m** between the doll and its own capsule.

`dollCrash` already handles that: `relayIfStale` lays the whole doll back onto
its carrier, and `ragdoll.md` §10 records why that guard exists at all. The
re-lay is not the bug. The bug is that it happens on the *same tick* the doll
stops being a carried mannequin and becomes a ragdoll — `ragdollTick`'s
`pelvis.setLockedMotion(false, false)`.

Post-relay, pre-step, the doll is a clean rest layout: every joint exactly at
its authored anchors, every part at the carrier's yaw, every angular velocity
zero. One step later **every part carries ~70-110 rad/s** — the pelvis 74, the
feet 80, the forearms 111 — and the whole chain has twisted 30-100° about the
vertical. The limbs read 12-25 m/s and it escalates from there.

The A/B that isolates it, each row the same six seeds:

| | worst part speed |
|---|---|
| shipped | 82.5 m/s |
| **muscle gains × 0** (every motor relaxed) | 82.7 — unchanged |
| **muscle gains × 0.05 / 0.2 / 0.5** | 78-131 — unchanged |
| doll parts ghosted for the first 2 ragdoll ticks | 35.1 in the first three ticks — unchanged |
| doll-vs-doll collision off | 367 — worse |
| the same teleport in the UPRIGHT regime (root locked, as it always is there) | **2.2 m/s** |
| the same crash with **no** teleport (`STALE_DIST` → ∞) | **7.0 m/s** |
| the teleport, root **held locked for the crash tick** | **9.2 m/s** |
| …held for 2 ticks · 5 ticks | 9.2 · 9.2 — identical |

So it is neither the muscles nor the contacts, and **neither half alone does
it**: a rigid displacement of thirteen jointed bodies is harmless while the
root is immovable, and a free root is harmless without the displacement. It
takes both on one tick.

**Decision: a crash that had to re-lay its doll holds the root for one tick.**
`ROOT_HOLD_TICKS = 1`, armed only on the branch where `relayIfStale` actually
returned true. One tick, because the sweep says two and five measure the same
— the whole event is the single step that follows the write. One tick of an
immovable pelvis is 1/60 s of a corpse's root not moving; the limbs still
tumble, and §10's rule that an immovable root pushes every correction into the
limbs is why the number lands at 9.2 rather than at 2.2.

**The gate is deliberately narrow.** A body whose doll was already on its
capsule — every crash in plain sight, every scenario in
`packages/stage/src/scenarios.ts`, every vehicle band and get-up test — never
sets `rootHold` and is bit-identical to before. That is what keeps this a fix
rather than a retune, and it is why the goldens did not move.

## What was rejected

- **Pinning a hibernating doll to its capsule** so it can never go stale.
  That is ADR 0009 undone: the whole saving is thirteen sleeping bodies
  nobody touches, and a per-tick pin wakes the island it exists to let sleep.
- **Dropping the re-lay** (0/6 launches, 7.0 m/s — tempting). It is the wrong
  trade for the reason `ragdoll.md` §10 wrote it: without it the corpse
  tumbles from where the doll was *parked*, two metres behind the body you
  shot. Trading a launch for a corpse that falls out of thin air beside
  itself is not a trade.
- **A velocity clamp on the doll.** ADR 0033 measured it and it fails for a
  reason that still holds: the pop is produced *by* the step, so a clamp
  before the step leaves the number intact, and a clamp after it has already
  let the body travel a metre. Holding the root prevents the impulse instead
  of chasing it.

## What is left, honestly

**A packed crowd still whips a limb.** Ten bodies killed at once at 1.4 m
spacing leave one corpse peaking at 33.2 m/s on a forearm for six ticks —
identical before and after this change, and gone entirely at 3 m spacing
(worst 10.1). Their ghosted dolls interpenetrate freely while upright and all
turn solid on the same tick. It never leaves the ground (pelvis 4.0 m/s, no
part above 1.5 m), so it is a whip and not the reported fling, and ADR 0033
already measured that switching doll self-collision off makes things worse.
Left open, and measured, rather than guessed at.

**Not watched on real hardware** (C2/C3). Every number here is a headless
measurement; nobody has yet shot a zombie in a running browser and looked.

## Consequences

- Three constants and one state field in the determinism domain: the CONTENT
  stamp moves (`aa9d36e863bb5543`).
- `DollState` gains one number, `rootHold`, which rides the wire with the
  rest of the doll's script state.
- Corpses keep a residual muscle instead of switching off — 0.3 of the
  sprawl's own 0.3-0.4 core tones, 0.1 of its arm tone. `corpse-pose.test.ts`
  says the settled arms land exactly where they did (0.21 sky, unchanged),
  and the renderer cannot see the tone at all: a RAGDOLL publishes
  `TONES_LIMP` whatever this is, so the drawn body is 100 % doll either way.
- `golden-pose` / `golden-scenarios` are untouched — no scenario drives a hit
  op, and the root hold is gated on a re-lay that a tracked doll never needs.
