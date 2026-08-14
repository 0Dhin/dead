> **Inherited record — schizo ADR 0022.** Written in this kit's direct
> ancestor and carried over with the code it explains, unedited. Code in
> this repo cites it as `schizo ADR 0022`. Paths, commands and milestone
> names inside are the ancestor's and may not exist here; the *decision*
> is what still applies. This repo's own ADRs are the numbered files one
> directory up.

# 0022 — Tyre grip model: friction shaped by surface + a slip curve

**Status:** accepted (2026-07-22)

Tyres gripped with a single flat coefficient (`PartDef.friction`, the truck's
`tyre.friction = 2.4`), isotropic and constant. That reads as arcadey in the
shallow sense: grip never builds, peaks, or lets go, and the ground makes no
difference — driving off tarmac onto sand felt identical, even though the skid
marks and dust already knew the difference ([ADR 0021](schizo-0021-surface-tags.md)
gave every wheel its ground's `surface` tag but deliberately kept it
*visual-only*, noting "surface-dependent *physics* … is a separate call").

We want the premium feel: **surface-dependent grip** (sticky tarmac, loose
dirt/sand), a **slip curve** that holds then breaks away progressively (a hard
drift / burnout washes out instead of hitting a wall), and **load
sensitivity** (grip tracks the weight on the tyre, so weight transfer reads).

The clean way to get a smooth lateral slip curve would be to drop collider
friction and apply all lateral + longitudinal force in-script (a REPLACE). But
Rapier's box friction is *isotropic* — it couples the two axes — so a parallel
in-script lateral force either double-counts against the collider friction or
requires tearing out longitudinal grip too (drive/brake), which the seating,
camber and drift guards all lean on. That is a large blast radius for v1.

## Decision

Shape the **friction coefficient itself** each tick instead of adding a
parallel force — an *augment*, not a replace.

- **New generic capability `BodyCap.setFriction(f)`** (engine `ctx`): set a
  body's collider friction live. Mutates the live Rapier collider; re-derived
  every tick so it is **not snapshotted**; sound only from a possessed
  (single-writer) script — the same contract as `setCapsuleHeight`. Entity
  code owns the *policy*; the engine stays surface-agnostic (it still never
  reads the tag — the world's drive script does).
- **`VehicleSpec.grip` (opt-in).** Each tick the drive script probes the
  ground under each wheel (the same down-probe [ADR 0021](schizo-0021-surface-tags.md)
  established) and sets that wheel's friction to
  `perSurface[surface] · gripCurve(slip)`:
  - **`gripCurve(slip, peakSlip, slideFrac)`** — a pure, IEEE-exact multiplier
    (headless-tested): **1 up to `peakSlip`** of contact-patch slip, then a
    smooth break-away toward **`slideFrac`** of peak. The slip is the
    horizontal magnitude of `velocityAt(contactPoint)` — the true contact-patch
    velocity, which folds lateral drift *and* longitudinal lockup/spin into one
    number (the friction circle is ~isotropic, so one curve is right).
  - **`perSurface`** keys the peak μ to the ground (tarmac 2.4, dirt 1.15, sand
    0.8, `default` for untagged) — the first **sim-side** consumer of the
    0021 surface tag.
- **Load sensitivity is automatic.** Rapier's friction force is `μ·N`, and `N`
  is the *real* contact normal force (dynamic weight transfer included) — so
  scaling μ gives load-sensitive grip for free, with no hand-rolled load model.
- **μ eases toward its target** each tick (a per-wheel low-pass, tyre grip
  relaxation) rather than snapping — otherwise the curve's slip-driven μ swings
  make a hard slide *chatter/bounce* (the contact force, and the load it puts
  through the suspension, jerk tick-to-tick).
- **Under handbrake the slip-curve is dropped** — the drift uses steady
  per-surface grip (`perSurface[surface]`, no `gripCurve`), so a handbrake drift
  keeps its authored feel (the truck-feel arc) instead of
  swinging μ with the wild slip of a slide, while still running loose on dirt.
  "The handbrake owns the looseness," the same split as the downforce/
  countersteer bypass.

## Consequences

- **On-tarmac feel is unchanged, so the stability suite did not re-baseline.**
  `peakSlip` (truck: 7 m/s) is set above ordinary cornering slip and tarmac's
  peak μ stays 2.4, so the maneuvers `vehicles.test.ts` drives sit in the
  full-grip plateau — all 18 guards pass byte-for-byte. Only *off-tarmac* and
  *past break-away* behaviour is new, and neither is test-covered (it is a feel
  axis). The final `peakSlip` / `slideFrac` / per-surface μ are **owner
  feel-tuned at the wheel** — the values shipped are conservative starting
  points, deliberately close to today on tarmac.
- **A world opts in per vehicle** (`spec.grip`); vehicles without it (the
  trailer) keep the flat coefficient, unchanged. The truck opts in.
- **Determinism holds.** The friction is derived from a deterministic probe +
  arithmetic (`Math.sqrt`, divide) and applied on the authority; a replay from
  the same inputs reproduces it. The determinism guard + `schizo check` pass.

## Declined

- **REPLACE (all grip in-script, zero collider friction).** The cleanest tyre
  model, but Rapier's isotropic friction couples the axes, so it forces a
  rewrite of longitudinal grip too and a full re-baseline of the seating /
  camber / drift guards. Deferred — this augment delivers surface + break-away
  + load now, at a fraction of the risk.
- **An additive lateral slip-curve force on top of the flat friction.** Double
  counts against the collider's own (isotropic) lateral grip, and needs a
  hand-rolled per-wheel load estimate that `μ·N` gives for free.
- **A smooth Pacejka rising region + explicit weight-transfer model.** The
  plateau-then-falloff curve + Rapier's static-friction stick already read as
  build-then-break; a true rising-slope Pacejka and hand-modelled transfer are
  a v2 refinement, feel-tuned, if the augment proves it's wanted.
- **Bundling a top-speed raise.** A load-sensitive model *may* lift the
  documented ~76 km/h ceiling (grip sheds as the outside tyre unloads, which is
  what stops a truck "tripping over its grip"), but that is unproven — it stays
  a separate follow-up, only claimed once the suite passes at a higher
  `topSpeed`. 
```
