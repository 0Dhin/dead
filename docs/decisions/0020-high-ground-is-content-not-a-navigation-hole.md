# 0020 — High ground is content, not a navigation hole

**Status:** accepted · 2026-08-15

## Context

The game began on the plaza floor. A fresh pawn arrived standing in the
world the horde walks, empty-handed, with the two guns lying somewhere on the
tarmac nearby — so the first thirty seconds were a scramble for a weapon
while the Director's population closed, and the opening read as a fumble
rather than a beginning. The wanted shape is the opposite: arrive somewhere,
see the field, pick something up, and choose when to go down into it.

The obvious answer is a raised platform, and the obvious objection is
[ADR 0013](0013-flow-over-procedural-ground.md), which adopts Valve's
robustness invariant word for word — *"there can never be a place where a
Survivor can stand that a zombie cannot navigate to"* — and calls it *"the
acceptance bar every generated world must pass."* A deliberately unreachable
platform appears to violate the one rule the navigation layer was built
around.

It does not, and the distinction is worth writing down before somebody
"fixes" the platform by bolting a ramp onto it.

## Decision

**The invariant is about GROUND, and it is the flow field's promise, not the
world's.** What `site/test/flow.test.ts` asserts — and what Valve's rule
protects against — is a walkable place the navigation cannot *route* to: a
courtyard behind a building, a pocket the field never expands into, a corner
where a survivor is safe because the pathfinder is stupid. That is a bug in
the navigation. It is not the same claim as "no geometry in the world may be
taller than a zombie."

This world already contained the counter-example before the platform did:
the warehouse rafters, 8.3 m up, reached by a hang-wall lip chain no
shambler owns a move for. The zombie's own code says so on purpose —
`SWIPE_LIFT`'s comment in `content/creatures/zombie/entity.ts` reads *"the
horde still tracks you from the warehouse rafters, it just waits below"* —
so the reach ceiling is a designed affordance with a documented consequence,
not an oversight the platform is exploiting.

So: **height is a thing content may grant, and the platform grants it
deliberately.** `content/scenery/platform/` is a sealed perch — 3.0 m of deck on
eight legs, no stair, no ramp — and the arithmetic that seals it is written
where the number lives: a swipe connects within `SWIPE_LIFT` 2.0 m of
centre-to-centre, so the deck is out of reach when
`DECK_TOP + CAPSULE_HALF − SWIPE_LIFT` clears the attacker's own centre, and
at 3.0 that floor is 1.875 m against a body centre of `0.875 × height`. It
would take a walker of `height > 2.14` to reach it, which `MORPH_RANGE`
(0.5–2.0, [ADR 0007](0007-bodies-come-in-sizes.md)) makes unrepresentable.
Not "no zombie we spawn" — **no zombie this engine can build.**

**What the invariant does still buy, and what the platform must not break:**
the ground under the deck stays walkable, and this is the load-bearing half
of the decision. The field's goals are the players' own cells, and a player
standing on the deck puts the horde's only goal *underneath the slab*. So
the slab's underside sits at 2.25 — clear of the walker band's 2.0 ceiling —
and the only things crossing that band are eight 0.45 m legs with four
metres of open ground between them. The first draft ringed those legs with a
tie-beam at 1.1 m, which would have walled the goal into an island and
killed navigation map-wide, with no error, no failing test, and nothing to
see but a horde that had stopped coming. `site/test/platform.test.ts` counts
the open cells of the footprint for exactly that reason.

**And the perch is not a fortress**, because it is not free to hold: the way
back up is the pawn's own ledge catch off a single stoop, and a hang puts
your centre 1.0 m below the lip — squarely back inside `SWIPE_LIFT` of
anything waiting at the bottom. The safety is the deck. The climb is the
price.

## Consequences

- A player who never comes down is safe indefinitely. Accepted: this is a
  game about choosing when to go down, and the platform holds two guns and
  no ammunition crates, no objective and no cover from a Director that
  paces on pressure. Standing on it is a decision to stop playing, which
  every shooter permits somewhere.
- `flow.test.ts` is unchanged and still runs against ground + warehouse. If
  a future world needs the invariant asserted with the platform present, the
  honest assertion is "every WALKABLE cell reaches the goal", not "every
  position does" — the platform test's footprint sweep is the shape of it.
- The rule for anything added later: **crossing the walker band (0.35–2.0 m)
  is what costs, not being tall.** A raised thing that stands on posts is
  free; a raised thing on a solid skirt takes its whole footprint out of the
  navigation, and if that footprint encloses a place a player can stand, it
  takes the horde with it.
