# 0011 — A light is built ONCE and dimmed, never added and removed

**Status:** accepted · 2026-08-12

## Context

`LampBeam` (ADR 0009's night work) let a lamp group throw a real spotlight,
and the first implementation did the tidy thing: build the light when the
group goes active, dispose it when the group goes dark. The reasoning in the
comment was that a WebGPU pipeline keys off the scene's light count, so
parking intensity-0 lights in the scene would tax every material forever for
lamps nobody switched on.

That reasoning had the mechanism right and the conclusion exactly backwards.
Players reported it within one session: **pressing F to toggle the truck's
headlights froze the game for one to two seconds, every press.**

## What is actually going on

A WebGPU material's pipeline is compiled against the scene's light count. The
cost is not what an intensity-0 light *shades* — a dark light contributes a
multiply by zero, which is free and always was. The cost is the **transition**:
changing the count invalidates every material's pipeline, and the whole world
recompiles on the frame the count changed.

So the two designs trade a constant against a spike:

| | steady-state cost | cost on toggle |
|---|---|---|
| add/remove | one fewer light slot while dark | **recompile every material** |
| build once, dim | one light slot that shades to nothing | nothing |

A stall the player triggers on a keypress is the worst possible place to
spend time, and the thing it buys is a saving too small to measure.

## Decision

**A beam light is created the first frame its entity is drawn — lit or not —
and lives until that entity despawns.** On and off are expressed as:

- `light.intensity = on ? spec : 0`, and
- `light.shadow.autoUpdate = on`, so a dark beam also stops re-rendering its
  shadow map, which is the actual recurring cost of carrying one around
  switched off.

Neither touches a pipeline. The light also stays **aimed** while dark, so
switching on never shows a frame of the beam pointing where the truck used
to be.

One wrinkle follows from the same mechanism and is easy to miss: a shadow map
that is frozen from birth has never compiled its **depth** pipelines either,
so they compile on the first press — the same stall in miniature, and still
on a keypress. `BEAM_WARM_FRAMES` (8) lets a new beam draw its shadow map for
a few frames before freezing, moving that compile into the load.

## Consequences

- Scene light count is a function of which entities EXIST, not of what is
  switched on. Spawning a lamp-bearing entity still recompiles; that is
  inherent, and it happens during streaming rather than under a keypress.
- A world with hundreds of lamp-bearing entities would carry hundreds of
  light slots. That is a real ceiling, and the answer when it arrives is a
  distance/count budget on which beams get built at all — the same shape as
  the creature LOD in ADR 0010, and emphatically **not** a return to
  add-and-remove.
- The generalization worth keeping: **in a render backend that compiles
  against scene topology, prefer changing a VALUE to changing the graph.**
  The same instinct applies to material swaps and to toggling `castShadow`.

Pinned by `packages/client/test/lamps.test.ts` — a beam appears from the
first frame whether or not it is lit, the scene's spotlight count never moves
across a toggle, and the warm-up window opens and then closes.

## Postscript: the same frame budget, from the other side

Chasing this turned up the cost model for shadows here, which is worth
recording next to it: the prim pools set `frustumCulled = false` (a bounding
sphere over world-spanning instances is meaningless), so **every
shadow-casting light re-renders the whole instance set**. Lights are not
priced per pixel here so much as per *pass*. That is why the truck now throws
one centred beam rather than one per lens — and why the pair also looked
worse, each beam lighting the other's shadow.
