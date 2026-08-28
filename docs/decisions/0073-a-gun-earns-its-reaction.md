# 0073 — A gun earns its reaction, and the snap says which way

**Status:** accepted, 2026-08-28
**Where:** `FIRE_IMPULSE` (`content/weapons/rifle/entity.ts`,
`content/weapons/combat-pistol/entity.ts`), the exported `DIP_REF_IMPULSE`
(`packages/body/src/doll.ts`), `FLINCH_DOLL_SNAP` + the overlay gate
(`client/render/rig/tuning.ts`, `client/render/rig.ts`, and the `glanceT`
note in `client/render/rig/types.ts`).
**Pinned by:** `site/test/shot-feedback.test.ts` (every gun's impulse must
clear a readable share of the dip reference), `packages/client/test/flinch-snap.test.ts`
(the snap is directional, and a seasoning rather than a second reaction),
`site/test/hit.test.ts` (now reads the rifle's own `FIRE` spec instead of a
copy of its numbers), and `site/test/doll-blend.test.ts` for the gate itself —
the snap is isolated there by triggering the action with NO hit, so tone stays
at 1, the blend weight is 0, and anything that moves is the snap alone.

Goldens unmoved, and the reason is worth stating because it is a coverage
hole rather than a coincidence: `golden-scenarios.test.ts` DOES have a flinch
scenario, but its fixture pawn declares no `doll` block, so `rig.doll` is
undefined there and the gate takes its old branch byte-for-byte. The golden
suite structurally cannot see this change, which is why the pin had to go
where a real doll-rigged body is posed.

## The problem

Zombies did not visibly react to being shot, and the reason was not missing
machinery. The reaction system is already Euphoria-shaped: per-part dips
keyed to the geometric struck part (ADR 0069), a suppression accumulator, a
wound clutch, a threat glance, per-part impulses with a mass ceiling. What
`combat-feel.md` marks ✔ LANDED, STATUS marks "measured headless; **none
watched**".

Watching it is what found the fault. `dollImpact` scales every tone dip by
`clamp(impulse / DIP_REF_IMPULSE(10), 0.5, 1.4)`. The rifle's impulse was
**4** — sitting *on the floor of that clamp*. Held at each depth on a live
body and photographed: a chest hit at the deagle's 0.08 is a visible hunch,
and the rifle's 0.54 is a body standing still. The gun fired most often was
the one whose hits could not read, and volume of fire could not fix it,
because the clamp floor does not move.

## The decision

1. **A gun's impulse is its REACTION, not only its momentum.** Rifle 4 → 7:
   `idScale` 0.7, a 0.36 spine floor that reads on a single round. Held down,
   the suppression stack bleeds `ACCUM_DECAY` between rounds (6-tick cadence,
   0.15 off each time), so the escalation is 0.36 → 0.22 → **0.08** → 0.03 —
   the third round lands on the deagle's own single-hit depth and the fourth
   floors it, which is where the accumulator's stumble sits. Combat pistol
   6 → 8. The deagle stays at 10: the dip tables were authored watching it,
   and it is the bit-true reference.
2. **Both stay under every shipped body's `STAGGER_IMPULSE`.** That number is
   size-scaled (`base × mass/80 × speed`), so 40 is the identity body — the
   PLAYER — and the target is smaller. A nominal `zombie-tiny` sits at ~17.7,
   and the director jitters every spawn's height and girth with mass taking
   girth SQUARED, so the smallest one shipped lands near 12.2. The pistol's 8
   still clears it, by 1.5× rather than 2.2×. A bullet may never shove on its own;
   that shelf is reserved for shove-class weapons that do not exist yet, and
   the suppression accumulator is the right escalation for sustained fire.
   PLAN's "the shove verb" item is untouched.
3. **A gun may be weak; it may not be unreadable.** The invariant is now a
   test: every shipped `FireSpec` must clear 0.65 of `DIP_REF_IMPULSE`, which
   is why that constant is exported rather than copied into the test.
4. **The doll rig gets a directional SNAP back, at 0.45.** A body with
   standing-doll tracks takes the physical flinch, and the FK envelope that
   used to approximate the whole reaction was removed for a good reason —
   **a reason about TIME**: it ran a fixed `FLINCH_TIME` (0.38 s) against a
   recovery the sim owns as a per-world dial, so the drawing and the physics
   disagreed about how long a body had been hit.

   What the snap buys is orthogonal to that: **tone is six scalars, so it can
   say how hard and never from where**, while the action id carries the octant
   and the zone, replicated, on the same event. Direction is genuinely the
   half the six lanes cannot encode.

   But it does NOT dodge the duration objection — it accepts it. The snap
   still rides `FLINCH_TIME`, so a doll rig's drawn reaction again carries a
   term whose length is a render constant. The bet is that 0.45 of the pose,
   further weighted by `tone` at the write-out, is small enough that the
   mismatch stays under the noise floor. That bet holds at the shipped
   `DOLL_RECOVER_TICKS` (27 ≈ 0.45 s, longer than the envelope, so the snap
   is always the first to finish) and **breaks if a world dials recovery
   below 0.38 s** — the drawn body would keep twitching after the sim's tone
   was home. `doll-render.test.ts` only probes the slower direction, so the
   suite cannot see that; it is a known edge, written down rather than
   guarded.

## Consequences

- **The composition needs no gate**, because the overlay runs before the
  write-out blend: the drawn pose is `lerp(FK + snap, doll, 1 − tone)`. A deep
  dip hands the moment to physics and a light one keeps the authored jerk —
  which is the way round the industry settled on, tight animation for small
  hits and simulation for big ones.
- CONTENT restamped: weapon specs are sim code.
- **The snap is weighted by `tone`, so it is smallest on the hardest hits** —
  which is the intent, but worth the arithmetic: a tracked bone keeps
  `FLINCH_* × 0.45 × tone`, so a deagle chest hit (tone 0.08) leaves about a
  third of a degree of torso pitch and the rifle's 0.36 leaves ~1.5°. The head
  reads best (its lane rests higher), and `pelvis` is the one bone that keeps
  the full share, because the doll declares it `weight: 0` and the rig owns
  it — so a leg hit's buckle is unattenuated while a torso hit's twist is
  nearly all physics. That asymmetry is a consequence, not a decision, and it
  is where to look first if the snap ever reads wrong.
- `packages/body/test/doll-render.test.ts` is the one suite whose thesis this
  complicates — it asserts the drawn blend lasts as long as the SIM's recovery
  dial says, "not a render constant", and a doll rig now carries a fixed-0.38 s
  FK term alongside. Run and green: the snap reaches a tracked bone weighted by
  `tone`, and at that test's `impulse: 12` the spine floors at 0.02, so ~2 % of
  it survives.
- `hit.test.ts` had hardcoded `impulse: 4`, a copy of a number the rifle
  already exports whole. It went stale the moment the value changed, which is
  the argument its own `FIRE` docblock makes; it reads the spec now.
- **Still open, and named rather than fixed:** `shotShockSpin` and
  `shotFallToKnees` have no equivalent here; `STAGGER_IMPULSE`'s shelf is
  still unreachable by any shipped weapon; and `docs/ragdoll.md`'s settled-body
  bug (a commanded 1.4 rad knee fold moves a settled shin 9 mm) still blocks
  the death clutch's press.
- **Watched, but not played.** The dip depths and the snap's direction were
  confirmed by holding a live body at each state and photographing it —
  browser automation cannot drive the interact hold and pointer lock together,
  so nobody has yet fired the retuned rifle at a zombie in a real fight. The
  numbers are honest; the feel of them under fire is not yet.
