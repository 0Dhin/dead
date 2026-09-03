# 0097 — A seated capsule is an anchor, not a body

**Status:** accepted, 2026-09-03 (branch `dhin`). Framework: one argument and
one ternary in `@schizo/body`'s `deriveUpright`. Content: the wheelchair's seat
mount goes back to its geometry, 10 cm of measured fudge deleted. Pinned by
`packages/body/test/seat-pin.test.ts`. The goldens are byte-identical.

## Context

Reported from play: *"when we are wheeling around our character will sometimes
pop up and down real quick."*

It was not the rig and not the vehicle. Measured in that order, and each one
came back clean:

| | swing |
|---|---|
| chair chassis, cruising | 0.2 mm |
| seat pin (`ownerSeatOf`) | 0.6 mm |
| drawn prim rig, hips and head, through accelerating / cruising / full lock / coasting | ≤ 7 mm |
| **rider's own capsule, on a restart** | **69 mm, and 6.9 cm of it inside ONE tick** |

The boarding flow ghosts a rider to a sensor on purpose — *"so a solid pawn
can't fight the cabin colliders on replicas"*. One call later, every tick,
`driveDoll`'s seat branch called `deriveUpright`, whose last line puts the
capsule back on `PAWN_FILTER`. So a seated rider collided with the world after
all.

That matters because of where a rider is pinned. The capsule is 1.75 m tall and
the mount pins its CENTRE at the hip, so on any seat below about 0.9 m a third
of the capsule is inside the floor. Solid, the solver ejected a fraction of
that penetration every tick — the rider floated ~10 cm above its own seat, and
whenever the fraction changed the whole body jumped and snapped back.

The truck never showed it: a cab seat is 0.98 m up and the capsule clears the
floor there, so the ejection is exactly zero. A wheelchair's sling is 0.5 m up,
so the wheelchair met it on the first play — and, not knowing why, its seat
mount had been **measured 10 cm off its own geometry** to cancel a constant
that was never constant (ADR 0095 recorded that as an open problem, with the
wrong cause).

## Decision

**A seated capsule is ghosted outright** — membership kept, filter zeroed, the
codebase's own canonical ghost — because that is what it is: a pinned anchor
for the camera, the net and the rig's root, not a body that participates in the
world. `deriveUpright` takes a `seated` flag and derives it every tick, which is
the same runtime-mutator discipline the rest of that function already follows
("re-derive, never remember").

The seat flow's `ghost` op was already saying this with the sensor flag. This
stops the next line contradicting it.

## Consequences

- The rider sits **exactly** on its pin, to four decimal places, at every seat
  height. The pop is gone and so is the 10 cm float.
- The wheelchair's seat mount is its geometry again (0.165 in the hull frame =
  a hip 0.56 m up, 6 cm into the sling). `wheelchair.test.ts` now pins the
  drawn hip against the AUTHORED number rather than against a fudge.
- **A seated rider is still attackable**, which was the one thing that could
  have made this the wrong fix: zombies pick their target by proximity, not by
  a group-filtered ray, so a fully ghosted capsule changes nothing about being
  swiped in a chair. Driven end to end in `seat-crash.test.ts`.
- Every seat above ~0.9 m is unaffected by construction — the ejection there
  was already zero — which is why no golden moved and the truck is untouched.

## What is still true and was not fixed

A seated pawn's doll is still driven every tick to a STANDING rest pose whose
legs go through the floor. It is ghosted and the rig does not draw it while
seated, so it is now purely wasted work rather than a source of error — a
tidiness and cost item rather than a bug, and it stays in PLAN as one.
