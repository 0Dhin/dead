# 0096 — A ragdoll lets go of its seat

**Status:** accepted, 2026-09-03 (branch `dhin`). Framework: one edge in
`@schizo/body`'s `dollCrash`, a new optional `SeatDef.ejectImpulse` carried
through `ownerSeatOf`/`ctx.ownerSeat`, and the rollover check in the pawn's
seated branch. Content: the wheelchair declares a shelf; nothing else does, so
nothing else changes. Pinned by `packages/body/test/seat-crash.test.ts` on a
bare bench and by `site/test/wheelchair.test.ts` on the real chair. The
goldens are byte-identical.

## Context

Reported from play, in a wheelchair: *"when a zombie hits us our character
stays behind or behaves wrong."*

It was not the wheelchair's bug. `driveDoll` and the pawn's `onTick` both
return long before the seat pin when the doll is in mode 1 — deliberately,
because a tumbling body is not a body following a mount — so a rider that
ragdolled simply **stopped being pinned**, while the vehicle drove on and the
seat stayed marked occupied by a body that was no longer in it. Measured on
both shipped vehicles by killing the driver at speed:

| | separation after 1.5 s | seat |
|---|---|---|
| truck | 11.7 m | still occupied |
| wheelchair | 6.5 m | still occupied |

…and then the corpse respawned **back into the seat it had never let go of**,
which nobody else could take in the meantime.

It went unnoticed for as long as it did because a truck driver sits behind a
door: getting killed while driving one is rare and getting swiped through the
window is rarer. A wheelchair's rider is out in the open at zombie height, so
the wheelchair met it on the first play.

A second thing fell out of the same investigation. Slam the chair hard enough
and it goes over — and its occupant went with it, still pinned, still seated,
upside down, at doll mode 0, with no way out but the vehicle's own recover key.

## Decision

**A body that becomes a ragdoll lets go of whatever it was riding, on that
edge.** One `ctx.unseat()` at the end of `dollCrash`, which is the single place
a doll enters mode 1. On the edge rather than per tick because that is what an
edge is for: the per-tick spelling would re-request across the whole round trip
a hub takes to answer.

A `hideRider` seat is exempt, and must be: that seat is a mount the body **is**
(the pre-0027 ragdoll swap), not a chair it sits in, and leaving it is the
mount's own business.

**A seat may declare that it has no seatbelt** — `SeatDef.ejectImpulse`, the
impulse that throws its rider out. The engine cannot infer this and should not
try: a truck driver is behind a door and a wheelchair's rider is in the
weather, and the only thing that knows which is the def that drew them. The
number is sized in the same units as the pawn's own `STAGGER_IMPULSE` shelf, so
content picks it against the creatures it ships.

**Declaring it means one fact with two consequences**, and the second needs no
number of its own: a seat with no seatbelt also drops its rider when the seat
itself goes over. "The chair is on its side" is not a per-vehicle tuning
question, so the threshold is the body's (70°, held a fifth of a second — far
past any wheelie, and long enough that a bounce or a kerb drop is not a
rollover).

**Omit the field and nothing changes.** Every seat that existed before this
keeps its rider through anything short of death, which is what a closed cab is.

## Consequences

- The wheelchair sets 65 N·s: a walker's swipe (48) rocks the chair and leaves
  you in it, a super (70) or a tank (80) puts you on the tarmac. That shelf IS
  the chair's risk — it is faster than walking and it costs you the ability to
  take a real hit sitting down — and it is a feel call, on one constant, with a
  test either side of it.
- The truck declares nothing and is unchanged except for the bug fix.
- Being thrown out reads well without any new art: `dollCrash` already takes a
  `jolt` and shapes it into the LEG SWEEP (legs leave first, the body pivots),
  which is what coming out of a chair looks like from outside. The eject passes
  the hit's own Δv, so the swipe that did it is the direction you go.
- The vehicle rolls on driverless and coasts to a stop under its own script —
  no new code, and a riderless wheelchair rolling away from you is the shot.
- `PlayerState` gains one counter (`seatOverTicks`). It is cleared the moment
  the seat comes back up, so only a seat that STAYS over spends it.

## Alternatives rejected

- **Fixing it in the wheelchair's script.** The chair can see that its seat is
  occupied but not that its occupant has ragdolled — a neutral script may not
  read another entity's anim lanes at all — and it could not have fixed the
  truck. The bug was never the vehicle's.
- **Never ragdolling a seated pawn.** It would have hidden the separation, and
  it makes a wheelchair rider invulnerable to exactly the thing that should
  frighten them.
- **A `SeatDef.ejectUpright` beside the impulse.** Two fields for one fact.
  A seat either holds you or it does not; the angle at which "does not"
  becomes visible is physics, not a vehicle's opinion.
