# 0026 — A pickup you did not ask for

**Status:** accepted, 2026-08-16
**Where:** `nearestLoosePickup` + `runAutoPickup` (`packages/body/src/shared.ts`),
the assist in `packages/body/src/abilities/interact.ts`, `BodyCap.interactable`
(`packages/engine/src/entity/ctx.ts`), `InteractionPolicy.assistRange/Dot`
(`packages/client/src/api.ts`)
**Pinned by:** `site/test/pickup.test.ts`, and the cursor half in
`site/test/cursor-own-kit.test.ts`

## The problem

Picking something up was one raycast from the eye, which means the player must
put the crosshair on the target's real silhouette. That is right for a truck
door and unreasonable for a gun, because a gun lying flat is six centimetres of
silhouette. Measured — the angular window in which the ray hits at all:

| distance | deagle | rifle |
|---|---|---|
| 0.5 m | 12.0° × 9.2° | 30.4° × 15.5° |
| 1.0 m | 10.3° × **3.4°** | 26.4° × 8.0° |
| 2.0 m | 6.9° × **1.1°** | 15.5° × 2.3° |
| 4.0 m | 2.9° × **0.0°** | 5.2° × 1.1° |

The yaw window is the one that hurts: a metre away you are aiming at three
degrees of pistol, and at four you are aiming at none of one.

## The decision

Two mechanisms, and the line between them is the whole design.

**The assist** — you pressed the key. The ray keeps first refusal, so anything
you were actually looking at still wins; only when it comes back with SCENERY
does the pawn take the nearest loose weapon roughly in front of you (1.8 m,
≈70° cone). Measured from your FEET rather than your eye, because a pickup
radius is about where you are standing.

Telling "the ray found a door" from "the ray found the floor" is what
`BodyCap.interactable()` exists for — the same shape as `hittable()`, which
already lets a weapon ask whether a target wants sequenced damage.

**Automatic pickup** — you pressed nothing, so it fires ONLY with empty hands
(1.4 m). That restriction is not a limitation, it is the entire safety
argument: with nothing in your hands there is no decision to take away and
nothing to lose. It cannot swap your rifle, cannot interrupt a reload, cannot
cost you the thing you were carrying. The moment there is something to lose,
the key comes back.

Both resolve DETERMINISTICALLY: `ctx.nearby` answers in broadphase order, so
candidates are ranked by distance with the entity id as the tiebreak. Ids are
replicated; every replica sorts the same pile the same way. An automatic pickup
that resolved differently on two clients would hand one gun to two people.

## The three ways it went wrong, which are one way

Every failure was the automatic half **undoing a deliberate act**, and the
existing suite caught two of them before a human could:

1. **There are two drop paths** — the toss (`runWield`) and the long press
   (`runSlots`). Covering one meant a gun set down at your feet jumped straight
   back into them. `items.test.ts`'s "does not immediately pick it back up"
   fails on exactly that.
2. **A holstered weapon is dynamic, a metre away, and held by nobody else**, so
   it passes every "is this loose" test there is. Left in, stowing was
   impossible and boarding a vehicle put the gun back in your hands. Worn gear
   is excluded: drawing from a slot is a different verb with its own key.
3. **A timer cannot guard a drop.** Any timer expires while you are still
   standing over the thing, and then the gun climbs back into your hand with no
   input at all. The pawn remembers the ENTITY instead (`PlayerState.autoSkip`)
   — and with hysteresis, because clearing that memory at the same radius that
   re-takes means one step past the line re-arms it and the next step back takes
   the gun, which is precisely what a backpedal away from a dropped weapon looks
   like tick by tick.

## The cursor had to learn it too

`InteractionPolicy` carries the assist radius and cone, and the crosshair runs
the same query. A key that quietly does MORE than the prompt admits is the same
failure as one that does less: the affordance would be real and invisible, and
this repo's own rule is that a prompt disagreeing with its key is worse than no
prompt.

## What was rejected

- **Widening the ray** (a sphere-cast, or a generous cone on the ray itself).
  It makes the ray lie: the crosshair would claim things it is not on, and the
  precise case — a door among clutter — gets worse to pay for the loose case.
  Keeping the ray exact and adding a SECOND rule underneath it means neither
  case pays for the other.
- **Automatic pickup that swaps what you are holding.** Then it is a decision,
  and a decision made without input is one the player has to undo.
- **A timer on the drop.** See above; it is the version that cannot work.

## Turning it off

`AUTO_PICKUP_RANGE: 0` disables the automatic half — for a world that wants
every pickup to be a decision, and for `golden-parity`, which sets it there
because parity is a claim about the shared POSE pipeline: with it on, the live
pawn is holding a deagle while the frozen fixture is still walking toward one,
which says nothing about whether the two pose alike.

## Not done

Wearables get neither mechanism. `nearestLoosePickup` is wieldable-only on
purpose — there is no wearable content in the tree to test against, and the
`attach` path's swap-on-full behaviour (the old item drops at your feet) wants
its own thought before anything reaches for it automatically.
