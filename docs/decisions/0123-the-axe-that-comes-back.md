# 0123 — The axe that comes back

**Status:** accepted · 2026-09-08 — two of its accepted costs superseded by
[ADR 0124](0124-a-thrown-weapon-lets-go-of-itself-and-a-bone-can-glow.md) the
same day: the axe throws on the FIRE button now, not `THROW`, and its dots
carry a material and genuinely bloom.

## Context

This game has four weapons and they are all the same shape of thing: you point
it, it does damage where you pointed it, and it stays in your hands while it
does. The melee axe (ADR 0089) is the closest to an exception and it is not
one — its arc is its hitbox, but the arc is still attached to a wielder.

The ask was a **particle axe**: a special weapon that is thrown, and that on
cutting one zombie chains through the ones standing near it before returning.
The reference is Axe Arcade's boomerang axe, including its look — a point
cloud sampled from that game's `AXE_POINTS`, which is what its load screen and
its in-world axe both draw — with one departure, a **longer handle**.

Three things about this repo make that more than a content copy.

1. **Nothing here leaves the hand and keeps fighting.** A dropped weapon is a
   rigid body with a toss velocity on it and no script running.
2. **The input for it already exists and is deliberately separate.**
   `Buttons.THROW` and `Buttons.DROP` are distinct bits, and `input.ts` says
   why in as many words: *"a throw sends your only weapon into the dark, and a
   player reaching for 'set this down' must never get that by holding the wrong
   one a beat too long."*
3. **A weapon made of light has nowhere to be lit.** Rig bones are drawn from
   `pools.acquireVirtual(geom, color)`, which takes no material — the
   `partMaterial` seam the exit sign glows through reaches parts only.

## Decision

**`content/weapons/particle-axe/`, and no framework change.**

### The throw is `THROW`, and the catch is the pawn's

The item's whole trigger is `w.drop` — the press `Buttons.THROW` already
delivers to a held item. The pawn then does the entire hand-off for free: it
clears the wield, stamps `autoSkip` so the axe is not instantly re-taken, and
holds a draw lock. On the way back, `runAutoPickup` is what **catches** it —
the skip clears once the axe is properly gone (`AUTO_SKIP_CLEAR` hysteresis,
which a 12 m throw comfortably passes), and coming home it is just a loose
weapon arriving at a player with empty hands.

There is no bespoke catch code and there should not be. A boomerang landing in
your hand IS the automatic pickup, arriving faster.

The primary (LMB) does one thing: it **cocks**. Holding it gathers the arm so
that a thrower who has decided to throw is already wound when the press lands.
It commits to nothing, because this weapon has one verb.

### The flight is phantom, and it casts one ray

A thrown axe is not a rigid body with a velocity on it. `ctx.setPhantom(true)`
(ADR 0047) strips its colliders and the script writes its transform, tick by
tick. Three failures stop being possible at once: it cannot be batted off
course by the crowd it is cutting, it cannot shove a horde sideways on its way
past, and it cannot wedge inside a zombie and sit there.

The cost is that a colliderless axe has no contacts, so the flight casts **one
ray along each tick's step**, doing two jobs: a `hittable` body is cut, and
anything else is a wall that turns it home.

### The chain uses the crowd index, not the broadphase

`ctx.peers` rather than `ctx.nearby`. The peer index holds one root body per
crowd entity and answers from JS; the broadphase would hand back thirteen doll
parts per neighbour for this to throw away — the 40 %-of-a-crush-tick cost
`ctx.ts` records. It is sorted by entity id, so every replica walks the same
candidates in the same order.

Every number in the flight table is Axe Arcade's, converted to ticks: 18 m/s
out, 22 m/s home, 26 m/s between links, 8 m of chain radius, 6 bounces, 0.8 s
of outbound leg, and a droop of 5 m/s² — under a third of real gravity,
because a boomerang that falls at 9.81 is one you aim above the target.

**One departure, and it is the point:** in the reference the chain is a
power-up you find on a corpse. Here chaining is what the weapon IS. The throw
is therefore aimed at a *clump* rather than at a zombie, and a throw into an
empty plaza costs you your axe for the two seconds it takes to come back.

### The body is 208 boxes, and the glow is emitted

The cloud is baked and committed (`cloud.view.ts`), like `content/clips/table.ts`
and for the same reason: a table needs no loader and a silhouette you can diff.
The bake splits at the eye, pulls the pommel flare *in* to the haft radius
rather than dropping it, stretches the haft about the eye — 0.75 m of handle
under 0.32 m of head, against the melee axe's 0.62 under 0.28 — and turns the
whole thing a quarter, because the source spreads its bit along X and this
game's weapon frame puts the cutting face on −Z.

A dot is a **box**, not a sphere. The pool tessellates a sphere at 24×16, so
208 of them is ~158,000 triangles for one axe — more than the horde it is
thrown at. A box is 12, the cloud is ~2,500, and `geomKey` returns a bare
`'box'` for every box in the world, so the axe costs **no new draw call**
either.

## Accepted costs

- **The dots do not bloom.** They are bright cel prims; the light comes from
  two `emissive` emitters that do clear the threshold. In motion that is the
  whole look. Standing still it is a cooler axe than the reference. Fixing it
  means threading a material through `acquireVirtual` — framework altitude,
  its own ADR, and not something to smuggle in under a content change.

- **The arm throw is `treeChoppingLoop`'s overhead, not the reference's clip.**
  Axe Arcade throws on a Mixamo `attack` clip that is not in `content/animlib.glb`,
  and adding one is a re-bake (docs/animation-scale.md phase 2), not content.
  The overhead the melee axe's heavy already swings on is the same motion —
  raise behind the head, snap forward — and it is what the pin rides today.

- **The flight reads the thrower's position, from a script the hub does not
  drive.** In solo, which is what ships (`MULTIPLAYER = false`, ADR 0053), the
  thrower's replica is the only replica and this is exact. Un-parking
  multiplayer needs the loose axe to be hub-driven for the length of its
  flight, which `hubDriven` cannot express today because it claims an entity at
  *spawn* and this one is wielded. That is a real item for whoever un-parks it,
  and it is written here rather than discovered there.

- **A throw can be spent.** If the way home is blocked the axe times out after
  seven seconds and falls where it is. A boomerang that can be lost forever is
  a weapon nobody throws; one that cannot be lost is one nobody thinks about.

## Enforced by

`site/test/particle-axe.test.ts` — one throw into a clump kills more than the
zombie it hit, the axe comes home to a pawn with empty hands, the bake still
has the long haft and the turned bit, and the spark ramp cools (ADR 0080's
rule, which is arithmetic and therefore testable; the shape never was).
