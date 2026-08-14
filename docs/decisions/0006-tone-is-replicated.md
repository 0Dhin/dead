# 0006 — Muscle tone is replicated, not re-guessed by the renderer

**Status:** accepted · 2026-08-10

## Context

`ragdoll.md` §4.2 states the cohesion contract for the active ragdoll as one
line:

```
drawn bone = slerp( rig pose , doll body pose , 1 − tone )
```

The renderer never read `tone`. It could not: tone is per-region sim state and
nothing put it on the wire. So the rig approximated it with three render-side
envelopes — a linear flinch clock of fixed duration (`FLINCH_TIME`, 0.38 s)
times a per-bone-per-zone weight table, an eased `AnimFlags.STAGGER` weight
times a second per-bone table, and the RAGDOLL state's own ease. 65 hand-tuned
numbers whose entire job was to guess a number the sim already had.

Two of those lanes were at least *driven* by replicated state, so they began
and ended when the sim said. The flinch lane was not: it ran its own clock, on
a constant the sim had no relationship with.

That cost three things, in increasing order of seriousness:

1. **The prose was already wrong.** `DOLL_RECOVER_TICKS`'s why-comment claims
   "~0.45 s recovery matching the render flinch envelope". The envelope is
   0.38 s. Nothing pinned them, though `pawn-coupling.test.ts` exists for
   exactly this class of sim↔render pair and pins three others.

2. **A shot arm's reaction was cut short.** Measured headless, per zone —
   deviation of the struck joint at the tick the envelope hits zero:

   | hit | peak | left at blend end | settles under 2° at |
   |---|---|---|---|
   | chest | 5.3° | 0.0° (0 %) | 0.17 s |
   | head | 34.4° | 1.4° (4 %) | 0.22 s |
   | **arm** | **56.9°** | **7.6° (13 %)** | **0.62 s** |

   The arm has the largest excursion and the longest settle — it is a light
   segment on a shoulder dipped to 0.1 — and it was the one the fixed envelope
   truncated. Its last third was drawn as a linear fade instead of a settle,
   which is the part that reads as a body rather than a puppet.

3. **The per-world register dials silently lied.** `DOLL_RECOVER_TICKS`,
   `DOLL_WOBBLE` and `DOLL_MUSCLE_SCALE` live on `PawnTuning`, which
   `content/pawn/tuning.ts` invites every game to edit — that is the
   advertised way to move the body between a grounded and a comedic register.
   No path existed from that table to the renderer. A world that tripled the
   recovery got three times the physical reaction and exactly the same amount
   of drawn reaction. Verified by falsification: with the old envelope
   restored, a 3× slower dial converged the drawn pose on the *same tick* as
   the default.

This kit is meant to carry the ragdoll across many games. A dial that only
half-works is worse than no dial.

## Decision

**Replicate tone. Three bytes: six 4-bit lanes in one 24-bit word on the state
lane.** The blend weight becomes `1 − tone[region]` — the contract, literally.

The engine relays the word **opaquely**, exactly as it relays `animFlags`
bits. It does not know that lane 2 is a left arm, and must not: a character's
script owns its region vocabulary and its rig names the lane per drawn bone.
For the stock humanoid that vocabulary is `ToneLane` in `@schizo/body`'s
`muscle.ts`, and each `DollTrack` carries a `region` index into it.

Consequences of the shape:

- **Four bits per lane** is coarse (1/15 steps) and sufficient, because the
  reader eases anyway: the snapshot lane is 20 Hz, so it is already smoothing
  a 3-tick staircase and the quantization hides in the same ease. What matters
  is that the **endpoints are exact** — 15 decodes to exactly 1, so "fully
  toned" is a blend weight of precisely zero and the drawn pose is untouched
  byte-for-byte.
- **The client smooths asymmetrically**: a dip is taken on the frame it lands
  (a hit must read as a jerk), a recovery eases. The same shape the sim's own
  tone has — min-composed down, gradual up.
- **The RAGDOLL lane stays state-driven.** "The doll owns the body" is a
  correct statement, not an approximation, so a tumble still forces weight 1;
  the sim publishes all-lanes-limp there so the two agree rather than compete.

## What this deletes

Both per-bone tables. A track was `{part, offset, flinch: [h,c,l], stagger?}`
and is now `{part, offset, region, weight?}`. `weight` is not a replacement
tuning table — its only job is excluding the pelvis, which the rig must keep
owning (it carries the gait bob and the sim pins it to the carrier anyway).
`RigInst.staggerBlend` is gone entirely.

The sim's tone says everything those tables encoded and several things they
could not express at all: a side hit softens the NEAR arm harder than the far
one, a stumble keeps the legs firmer than the torso, overlapping hits deepen
by min-composition. Those are decisions `doll.ts` makes per region, per octant,
per tick, and the renderer now simply reads them.

`FLINCH_TIME` survives for rigs with **no** doll — an FK flinch overlay is
still the right answer for a character with no physical body to reveal.

## Consequences

- `PROTOCOL_VERSION` 4 → 5, and the CONTENT stamp re-issued (sim sources
  changed). Mixed fleets are refused at the hello door, as designed.
- **+3 bytes per entity per snapshot**, flat — including entities with no
  muscles, the same trade `aimPitch` already makes. A pawn is ~738 B, so ~0.4 %;
  a single-part prop pays proportionally more. `anim-intent.test.ts` pins the
  exact packet size, so this cost can never be paid again unnoticed.
- `applyEntityState` now takes eight positional parameters and the order does
  not match the message's. It defaults to fully-toned so a caller that omits
  tone degrades to the pre-tone behaviour rather than to a limp body, but the
  signature is past the point where positional arguments are wise. Noted, not
  fixed here.
- A new test pins the actual product claim — lengthening the sim's recovery
  dial must lengthen what you SEE, with nothing render-side edited to match.
  It fails against the old design.

## What this does NOT fix

The arm's tail is now a **tuning** question rather than a coupling one, and it
is not yet tuned. The sim's own tone recovery for a struck arm is ~24 ticks
while the arm physically settles over ~37, so the blend still releases before
the motion ends — the difference is that this is now one number in the world's
tuning table moving both the physics and the drawing together, instead of two
unrelated numbers in two packages.

Whether to spend it is a feel decision and has not been watched on hardware.
Related: the stagger's drawn torso weight moves from a hand-tuned 0.85–0.9 to
whatever `1 − STAGGER_TONE` says (0.6). That is the honest number, and it may
read weaker; the lever is `STAGGER_TONE`, in the sim, where it belongs.

## Alternative considered

**Pin `FLINCH_TIME` to `DOLL_RECOVER_TICKS` in `pawn-coupling.test.ts` and
leave the envelopes.** Cheap, no protocol change, and it would have stopped
the silent drift. Rejected because it fixes the symptom: the renderer would
still be approximating per-region tone with a static per-zone table, the
register dials would still only move one of the two clocks (the pin would fail
the build rather than mislead, which is better, but a build failure every time
a world tunes its own feel is not a working dial), and the per-octant and
min-composed behaviour would stay invisible. The kit is going to carry this
body into several games; the number should have one definition.
