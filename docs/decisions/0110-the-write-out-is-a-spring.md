# 0110 — The write-out is a spring

**Status:** accepted, 2026-09-04 (branch `dhin`). Framework: the write-out
loop in `rig.ts` (`springTo`, `RigInst.angVel`), `EASE_OMEGA`/`EASE_ZETA_*`/
`EASE_AIR_SCALE` in `rig/tuning.ts`. **A deliberate feel change under G2:
every golden re-baselined** (`golden-pose`, all eight `golden-scenarios`).
The site suite's live-rig budgets — the wield's eye-to-sight and grip
spreads, the landing's torso travel, the hurt eye wander, the wallrun's
stride — all held without a number moving.

## Context

Every transition in this rig was the same exponential ease: each bone
stepped toward its target at 14/s on the ground and 31/s in the air, first
order, no memory. A state change mid-motion therefore REVERSED a limb on the
frame — a swinging arm whose target jumped behind it turned instantly — and
every edge, from an ignition to a landing, decelerated with the identical
shape. PLAN had named the fix (spring-damped limbs) as the natural next step
past ADR 0081, and the four ADRs before this one all add beats that a
velocity-less blend would blunt.

## The decision

A damped spring per bone axis, stepped EXACTLY (the closed-form solution of
the second-order system, so it is stable at any frame time and lands on the
same answer at 30 fps and 240). Natural frequency 22/s, matched to the old
ease's settle (95% in ~0.21 s either way), so everything tuned by eye lands
where it did; what changes is the SHAPE of every transition — an S-curve
start instead of a jump in velocity, and momentum carried through a change
of target. Critically damped on the trunk and head (a spine that overshoots
reads as wobble); a touch under on the arms and legs (ζ 0.82, ~1.5% of
overshoot — the follow-through a swung limb has). Airborne the frequency
scales by 1.6 rather than the ease's 2.2, because the spring already carries
momentum through launch → tuck → reach.

Rejected: true inertialization (blend the offset from the old pose to zero
over a fixed window on every state change). It needs the driver to know
where the edges are, and this rig's targets change continuously; the spring
gets the same property — velocity continuity — from the state alone.

## Not verified

Not watched. The one thing to look for is wobble on the trunk after a hard
stop or a landing (`EASE_ZETA_CORE` is exactly 1 for that reason) and
whether the limbs' follow-through reads or reads as lag (`EASE_ZETA_LIMB`).
