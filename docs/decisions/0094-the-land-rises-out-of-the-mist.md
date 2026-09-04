# 0094 — The land rises out of the mist

**Status:** accepted, 2026-09-02 (branch `dhin`). Framework: a sixth
`PrimGeom` kind (`heightfield`), its trimesh collider, `ctx.groundAt`,
deterministic noise in `engine/src/math.ts`, and the flow raster reading
ground height and slope. Content: `content/terrain/`, the `terrain`, `tree`
and `rock` defs, `content/world/{terrain,scatter}.ts`, `terrain.view.ts`,
`grass.view.ts`, the shadow follow, `Quality.grass`. Studio: the Terrain
panel and a second write target. The goldens are byte-identical: the stage
harness still spawns the flat `ground`. [docs/landscape.md](../landscape.md)
is the design and the findings.

## Context

The game wanted a Breath-of-the-Wild landscape — generated, beautiful,
editable in the studio — around a persistent base it defends. Three facts
shaped the answer:

1. **The mist is design truth** (feet gone by 40 m, the horde ring unseen at
   92 m). A vista cannot come at its expense.
2. **The sim is the wall, not the GPU.** Rapier is two thirds of a
   moving-horde tick; the GPU has never passed 8 ms. A landscape must add
   near-zero per-tick work.
3. **The map is a table the studio edits** (ADR 0056), the flow field derives
   from geometry (ADR 0013), and the world seed is one number. A generated
   world has somewhere to live.

## Decision

**The ground is a recipe, not a file.** A seed, three dials (field, hills,
rim) and a list of stamps generate a height grid in the determinism domain —
integer-hash noise and polynomial smoothing, no `Math.sin` — so every replica
builds the same floats and nothing crosses the wire. The plaza is a
`flatten` stamp at y = 0, which is what everything built on it was written
against; a new level is a new seed with the same stamp.

**The ground rises out of the mist rather than moving it.** The field beyond
the plaza sits at −3 m, inside the mist's absolute height; the rim starts
past the spawn band and rises above it. The horde arrives through fog, the
ridge reads over it, and no mist constant changed.

**The collider is a trimesh built from the grid**, because the pinned
deterministic Rapier panics on its own heightfield shape. The sampler, the
collider and the drawn mesh share one triangulation — what you see is what
you stand on, to the float.

**A thing may be grown instead of loaded.** `ModelSkin.make` builds a
skin from the spawn params through the same binder a GLB uses; trees are
grown by space colonisation with painterly leaf cards and rocks cragged
from an icosahedron, both seeded, both replacing the def's prims. The pools
now let a hidden FIXED prim's zero write land — they skipped fixed bodies
before the write, and every tree stood inside its own collider.

**A grown skin is authored in its ROOT PART's frame**, not the entity's, and
the def owns the numbers both halves need. A skin binds to the root part's
body, so a tree grown from its own base floated by half a trunk; the view
lowers each mesh by the offset the def exports. A view importing its own
folder's `entity.ts` is the direction S1 allows, and it is what keeps a
drawn crown and its collider from drifting.

**What grows where is one map.** `landAt` gives four fields over the
height grid — forest, moist, bare, bloom — and the scatter (sim), the
ground's colour and the grass (view) all read the same bytes, the view
through an RGBA8 texture sampled in the grid's own (z, x) order. A stand of
trees, its darker floor, its thinner grass and its mushrooms are one fact.

**The raster treats a heightfield as ground.** Per-cell height, a slope gate
at 0.7 m/m, and a prim's walker band measured from the local ground. With no
heightfield the raster is byte-identical to before. The recipe keeps the
horde's band under half the gate, and `site/test/terrain.test.ts` sweeps it.

**The grass is a window over a lattice.** Blades are a pure function of the
absolute cell they stand in, the height texture, the wind phase and a press
field the bodies stamp; the CPU writes a few uniforms. Lit with the
terrain's normal, rooted in the ground's own colour, broken out of
uniformity by tufts, zones, straw, hue and flowers.

**The studio edits the recipe, never the grid.** The terrain's map line
hands the recipe over and is not draggable; the Terrain panel edits a
working copy, re-spawns the ground on every change, and writes
`terrain.ts` by keyed line through the same endpoint shape `layout.ts` uses.

## Consequences

- `PrimGeom` grew a kind that is not a pool: `pools.ts` skips it, `phys-debug`
  skips it, and every `switch (g.kind)` in the tree gained a case (tsc found
  them). A geometry handed the cel material must carry `aFade`.
- Spawners ask the ground: the Director through `ctx.groundAt`, the modes
  through a `groundAt` argument `bootstrap` hands them.
- The CONTENT stamp moved (`6a431972ea29f3c7`); the goldens did not.
- Boot is +120 ms per world for the trimesh; the tick is unchanged
  (measured: 1.27 → 1.29 ms at 200 walkers).
- A geometry handed the cel material reads a texture through its NODE
  (`node.load`), never `textureLoad(node.value, …)`: the latter bakes the
  object in and a `.value` swap never reaches it — the floating-grass bug.
- Named and not built: LOD rings, a spawn occlusion test, cloud shadows on
  the scatter, water, biomes, scatter editing — [landscape.md §5](../landscape.md).
