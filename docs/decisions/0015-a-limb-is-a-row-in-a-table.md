# 0015 — A limb is a row in a table: dismemberment without a mesh pipeline

**Status:** accepted · 2026-08-13

## Context

Dismemberment is normally expensive. A skinned character needs the mesh cut
(or pre-cut into severable chunks), cap geometry to close the hole, an
authored variant per limb, LOD variants of each variant, and a physics
proxy for the piece that comes off. It is the sort of feature a project
either commits to early or never gets.

This kit's characters are **generated**, and that changes the arithmetic
completely:

- a drawn limb is one entry in the rig's bone table (`body/src/view.ts`);
- a physical limb is one entry in the doll's part table (`muscle.ts`
  `dollParts`) with one joint holding it on (`dollJoints`);
- there is no mesh, no skin weights, no texture, and no authored variant of
  anything — the whole body is derived from a morph.

And the mechanism to break a joint at runtime **already existed**: the
`detach` op (schizo ADR 0014), built so the truck could shed a bumper. It
removes a named intra-entity joint so the part becomes a loose body of the
same entity — still in `partIds`, still streamed, just no longer attached.

`docs/horde-procgen.md` (A5) named this as the largest gameplay dividend of
the architecture, on the grounds that it is nearly free here and expensive
everywhere else. This ADR records what "nearly free" actually cost.

## Decision

**Content asks, the doll grants** — the same shape as `hibernate` (ADR 0009)
and `quiet` (ADR 0012), for the same reason: only the game knows whether this
creature is the kind that loses limbs.

- `DollState.sever` is the REQUEST: joint names from `SEVER_PARTS`.
- `DollState.severed` is the ledger of what has been ASKED, so the request is
  idempotent (`onHit` fires per pellet).
- The truth about whether a limb is off is read from the world, not
  remembered — see the new `ctx.hasJoint` below.

A part whose joint is gone stops being anatomy and becomes **debris**:

1. it leaves the doll's `layout`, which is what the leash walks, what a
   re-lay writes, and what hibernation parks and wakes — so nothing hauls it
   back, snaps it to the shoulder, or teleports it home;
2. it is **un-ghosted** (`DOLL_STAGGER_FILTER`: everything except pawns), so
   it lands on the road and can be driven over, but never shoves the player
   who shot it off;
3. its tone lane is **pinned at 0**, which is the entire render half — the
   rig blends a tracked bone toward its doll part by `1 − tone` (ADR 0006),
   so 0 draws the arm where the arm actually is. Bones the doll does not
   track (hands, fingers, eyes) ride their blended ancestor through FK and
   come along for free.

Point 3 is the reason this is a table edit and not a pipeline. Nothing in the
renderer learned what a severed limb is.

## The three things it cost, all of which were wrong first

### `ctx.hasJoint` — because a detach is an OP, not a function call

The first version treated a limb as debris the moment the request was made.
A detach is validated and sequenced, so it lands a tick later in solo and a
round trip later online, and in that window the joint is **still holding**.
The doll stopped re-laying a part the solver was still constraining, and the
next re-lay of the rest of the body yanked the joint apart: measured, a
severed arm left at **~400 m/s**, and (because the engine's kill floor
catches fast debris) took its entire entity with it.

The fix is a new, deliberately generic ctx capability: `ctx.hasJoint(name)`,
one map lookup against the live joint table. The transition is now exact
rather than assumed, it is truthful after a snapshot import, and it removes
the need for a script to remember replicated state — which the truck's
`st.broken` bookkeeping is currently doing, and need not.

### The hibernate guard had to learn about it

`driveDoll` grants the ADR 0009 doll LOD only while tone is fully recovered,
which reads as "nothing doll-worthy is happening". A severed lane sits at 0
forever, so **one lost arm would have kept that body's doll awake for the
rest of its life** — 0.23 ms/tick each, on precisely the bodies a player has
been shooting at. `toneSettled` now accepts a severed lane at 0 as settled.
This is the regression that would never have announced itself.

### `onLocalDetach` was wired for nobody who needed it

The third member of a family that has now had the same hole twice.
`ctx.requestDetach` routes through `WorldConfig.onLocalDetach`, which was set
**only client-side**, where it gates on the requester HOLDING the entity —
which a hub-driven creature never does, and which a neutral one never does
either. So the request fell on the floor in solo AND in match. Two wires:

- `LocalAuthority` also accepts a NEUTRAL entity detaching its own part —
  the same rule `ctx.spawn` already applies one screen up (nobody holds it,
  so this replica's deterministic script speaks for it);
- the hub wires `onLocalDetach` for its own held scripts, the sibling of the
  `onLocalHitRequest` route added for the zombie's swipe.

`site/test/zombie-online.test.ts` pins the hub half end-to-end, and was
checked against a negative control: with the hub wire removed it fails.

## Consequences

**Where the limb comes from is geometry, not `hit.part`.** An upright doll's
parts are ghosted — no contacts, no ray hits — which is most of what makes a
horde affordable, so a bullet strikes the CAPSULE and `hit.part` is always
`'body'`. The zombie classifies the limb from the hit point in the body frame
(`limbAt`), which is approximate and says so: a side-on shot favours the arm,
which is anatomically true anyway. Anything unclassified lands on the torso,
so nothing is ever lost. Un-ghosting the doll for ray precision was not
considered — it would trade the horde for a hit box.

**Whole limbs only, for now.** `SEVER_PARTS` has the elbow and knee cuts, but
the zombie only ever asks for `shoulder`/`hip`/`neck`: at prim scale nobody
can aim for an elbow, and an arm off at the shoulder reads from thirty metres
where a forearm does not.

**`spine` is not severable.** Cutting it would separate the upper body from
the pelvis, which is the doll's root, the thing the capsule pins, and the
thing that walks. A body bisected at the waist is not a dismembered
character, it is a broken one.

**It gives a horde its only permanent progress.** A killed zombie here takes
a 10 s dirt nap and gets back up (`RESPAWN_TICKS`) — that is the bit, not a
workaround — so damage to the body is temporary by design. Limb damage is
not: the ledger survives the rise. You cannot kill them for good; you can
take them apart.

**Not seen on real hardware.** The physics, the op, the tone word and the wire
are all pinned by tests. Whether an arm coming off actually READS at prim
scale, in fog, at night, is a question tests cannot answer.
