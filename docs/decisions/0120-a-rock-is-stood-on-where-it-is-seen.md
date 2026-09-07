# 0120 — A rock is stood on where it is seen

**Status:** accepted, 2026-09-07. Branch `dhin`.
**Where:** `PrimGeom`'s `convex` variant and `convex()` (`packages/engine/src/entity/def.ts`),
`colliderDescFor` (`sim/world.ts`), the prim pool's box fallback
(`packages/client/src/render/pools.ts`, `phys-debug.ts`); the rock's shared shape
(`content/scenery/rock/shape.ts`), its def (`entity.ts`: one hull per stone) and its
skin (`view.ts`); the seeded generators moved into the sim kit
(`content/scenery/kit.ts`, re-exported by `kit.view.ts`); the scatter's boulders,
families and stones pass (`content/world/scatter.ts`).
**Pinned by:** `packages/engine/test/convex.test.ts` (stood on at its own top, missed
where its bound is air, a degenerate cloud spawns as its box),
`site/test/scenery-models.test.ts` (every drawn vertex IS a hull point),
`site/test/scenery-draws.test.ts` (the new counts, on purpose). **A CONTENT re-stamp
was needed.**

## Context

A rock was one sphere in the sim and a cragged, squashed, flattened mesh in the view,
and the two agreed on nothing but a radius. Measured on the biggest rock near the
plaza (size 1.79): the sphere's top stood at 1.76 m over a stone ~1.2 m tall, its
radius was 1.4 m against a half-width of ~0.9 m, and it was round where the stone was
flat. A player stood on air half a metre above a boulder and stopped half a metre
short of its side. The look had its own problems (frames 04/05 of the water review,
`docs/water.md §6`): a tan the colour of the dirt track, papercraft facets with no cel
banding, a moss cap capped at 0.3, no ground contact, and a count — 165 over a 512 m
map — that read as a lawn with a few lumps on it.

Two facts decided the shape of the fix:

1. **The engine reserved the slot.** `PrimGeom`'s comment said a mesh variant
   "plugs in here without touching any other system". A convex hull is that variant
   for anything a body must stand on: Rapier builds it from a point cloud, and the
   hull is what the collider IS rather than a proxy for it.
2. **A hull is only honest if its points are the drawn points**, and the drawn points
   were grown in the VIEW from `three`'s icosahedron with `Math.cos`. The sim may not
   reach either (S1, D1). So the shape had to move.

## Decision

**`PrimGeom` gains `{ kind: 'convex'; points; he }`.** `convexHull(points)` in
`colliderDescFor`; a degenerate cloud (Rapier returns null) collides as its bound box
rather than refusing the spawn. `he` is cached at construction for the broad-phase
helpers (`geomHalfExtents`, `geomBoundRadius`); the flow raster already works off
those. The prim pool draws a hull as its BOUND box: every hull in the world wears a
skin grown from the same points, so the prim is on screen for the frame before the
skin binds and never again, and a 512-slot pool per rock archetype for that frame
would be the wrong trade. Geometry is never serialised, so the wire is untouched.

**The rock's shape is grown ONCE, in the sim domain, for both halves.**
`content/scenery/rock/shape.ts` builds its own icosphere (no `three`), turns a stone
with `dSin`/`dCos`, displaces it with the kit's coherent noise — which moved from
`kit.view.ts` to `kit.ts` for the purpose, `Math.imul`/`floor` being IEEE-exact —
and beds the whole rock so its lowest vertex is the entity's origin. `entity.ts` makes
one hull per stone from those points; `view.ts` draws those triangles. The test is
the claim: every drawn vertex is within 1e-4 m of a hull point, at three sizes.
Twelve archetypes per tint band and detail, keyed identically on both sides, so a
hundred boulders share a few dozen bakes and a few dozen hulls' worth of points.

**Two octaves of crag, two levels of detail.** A blocky low frequency for shoulders
and slabs, a finer one for crag, so a stone has a silhouette and not just a texture.
Boulders over 1.2 m take 180 faces a stone, smaller ones 80.

**Stone, not earth.** Four palettes by tint band (sandstone for the rim's bare
ground, granite, grey-blue, slate), a facet lit by how it faces up AND by whether the
crag pushed it in — a hollow is darker than a knob and a knob catches an edge — which
is where a rock's banding comes from under the cel ramp. A moss cap gated by a noise
so it is a cap and not a coat; lichen on the sides; a wet foot where the scatter
says a level is within the ground's own wet band (`params.wet`, baked per height
bucket only for the stones that stand near water).

**Families and a stones pass.** A boulder over 1.3 m grows one to three satellites,
placed as their own placements so each has its own collider and carries the parent's
tint; the meadow keeps four stones in nine rather than one in three; and a second,
finer grid (`spacing / 2.2`) grows small stones where the ground wants them — dirt,
slopes, the strip above a shore — thinned under the stands. 752 rocks where there
were 165, 0.3–3.2 m.

## Consequences

- Every switch over `PrimGeom['kind']` gained a case: `def.ts` ×2, `world.ts`,
  `pools.ts` ×3, `phys-debug.ts` ×3, and the two studio sites that narrowed to
  "everything else has `r` and `hh`".
- `rockRootY(size)` is gone; the root is the first stone's centre (`rockRoot`), and
  the skin lowers itself by it — the tree's rule, now with a computed root.
- The scatter's `Placement.params` may carry `wet`; it is omitted where there is no
  water because a spawn's params can be written to a replay and JSON has no infinity.
- The draw count rose: 1082 loose meshes over 659 k triangles where there were 495
  over 537 k. Each is culled by its own bounds (the shape `scenery-draws.test.ts`
  keeps, since pooling by archetype was a 35× shadow regression), so what a frame
  pays scales with what is near; `npm run probe` is the counts golden and was
  re-baselined. The next lever, if a station says so, is `BatchedMesh` per palette
  with per-object culling.
- ~1100 fixed hull colliders where there were 165 spheres. No per-tick cost — a
  fixed body sleeps — and the hulls are built once at spawn from memoised shapes.
- Named and not built: the dirt apron at a boulder's foot (a ground-shader read of
  the nearest placements), the grass compute killing blades inside a footprint, and
  a lift toward the fog colour at distance (slate stones go dark at 100 m under the
  cel shade band).
