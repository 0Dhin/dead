import type { SpawnSubmitter } from '@schizo/engine'
import { LAYOUT, closedShells, rotOf } from './layout'
import { TERRAIN } from './terrain'
import { SCATTER, scatterPlacements } from './scatter'
import { terrainHeightAt, waterLevelAt, type TerrainRecipe } from '../terrain/kit'
import { seedMode, type ModeId } from '../modes/kit'

/**
 * The starting world: the GROUND every mode plays on, then whichever mode owns
 * the population (ADR 0042).
 *
 * The split is the point. `LAYOUT` is the map — it is the same map in survival
 * and in sandbox, and a mode that re-placed the warehouse would be a second
 * world pretending to be a setting. What varies is who is out there and who
 * decides how many, and that is one call at the bottom.
 *
 * The map itself is a table in `layout.ts` rather than a run of `s.spawn`
 * calls here, so that the studio's world tool can edit it and so the code that
 * has to AVOID the buildings can derive their footprints instead of keeping
 * its own hand-typed copy. That file's header carries the reasoning and the
 * two rules a reader must not break.
 */
/** m inside the ridgeline's outer edge that the population may reach. One
 *  pack's width and change: a body on the very crest stands half on the
 *  plateau behind it, which reads as a body standing on nothing. */
const RIM_MARGIN = 12

/**
 * How far from the origin a mode may place bodies on a given ground.
 *
 * A function, and exported, for the reason `sandbox.ts`'s own exports carry:
 * the studio's world tool draws this field, and a tool that re-derived "the
 * ridgeline, less a margin" by hand would go on drawing the old rule the first
 * time this one moved. One definition, or the picture lies.
 */
export const populatedReach = (t: TerrainRecipe): number => t.rim.r1 - RIM_MARGIN

/**
 * THE GROUND ALONE — everything on the map that is the same in every mode,
 * and nobody standing on it (ADR 0119).
 *
 * Split out of `bootstrap` so the title screen can boot a world worth looking
 * at before the player has said which game they want: the deck, the guns, the
 * buildings, the scatter, the water — and no Director counting down to a wave
 * the player has not asked for. `seedPopulation` below is the other half, and
 * `bootstrap` is still the two in order, so a hub, a test and a `?mode=` link
 * see exactly the world they always did.
 */
export function bootstrapGround(s: SpawnSubmitter): void {
  // In order, always: the platform has to exist before the opening kit staged
  // on it, or those five items spend their first ticks falling through where
  // the deck will be. (`platform.test.ts` and `buildings.test.ts` also find
  // entities by def name and take the FIRST match — harmless while each item
  // def is placed once, which is the map's rule now. `layout.ts` says what
  // brings the ordering constraint back.)
  for (const p of LAYOUT) s.spawn(p.def, p.pos, rotOf(p), 0, p.params)

  // THE SCATTER — trees and rocks over the field, generated from a seed after
  // the table and before the population (ADR 0094). After the table so the
  // studio's entry↔entity mapping holds (`stage.ts` records the first
  // `LAYOUT.length` spawns as the map); before the population so the flow
  // raster has every trunk in it by the time a body asks the way.
  const shells = closedShells()
  for (const p of scatterPlacements(SCATTER, TERRAIN, shells)) s.spawn(p.def, p.pos, rotOf(p), 0, p.params)
}

/**
 * THE POPULATION — the one call that varies between modes, on ground that
 * already exists. Callable after boot through `SchizoApp.seed` (ADR 0119):
 * the ops land at the next tick boundary through the same sequencer, so a
 * survival world seeded from the title is the survival world a `?mode=`
 * link boots, a few hundred ticks later.
 */
export function seedPopulation(s: SpawnSubmitter, mode?: ModeId, horde?: number): void {
  // The closed shells are read off the same table that placed the buildings
  // — the world is the only thing that can see all of them, so it is what
  // tells the mode (see `bootstrapGround` for why neither authority may look).
  const shells = closedShells()
  // THE POPULATION, and the one line that varies between modes. Survival
  // spawns the Director and lets waves own the count; sandbox places a fixed
  // field and spawns no Director at all. Exactly one of them runs — two
  // authorities over one population is what `ffcd6ea` removed the old
  // bootstrap horde to escape, and `content/modes/kit.ts` says why the fix is
  // switching the Director off rather than placing bodies underneath it.
  //
  // The closed shells travel WITH that call, read off the same table that
  // placed the buildings. Both authorities need to know where a body must not
  // appear, both used to carry their own hand-typed copy of the answer, and
  // neither may import the other's folder (P1) — so the world, which is the
  // only thing that can see all of them, is what tells them.
  //
  // The ground's height travels the same way (ADR 0094): a mode places bodies
  // by (x, z) and must stand them ON the terrain, and `terrainHeightAt` is the
  // sampled triangle the collider is — the world knows the recipe, the mode
  // is handed the answer.
  // …and so does how far the world GOES (ADR 0102). Sandbox spreads a fixed
  // field over the whole bowl and has to know where it ends; survival ignores
  // it. `RIM_MARGIN` inside the ridgeline rather than the heightfield's own
  // half-extent, because the ground past `rim.r1` is the flat outer plateau —
  // it exists to be seen from below, not stood on.
  // …and where the WATER stands (ADR 0105), from the same recipe: nobody is
  // placed in a pool, and a mode may not go and look for one.
  seedMode(
    s,
    mode,
    horde,
    shells,
    (x, z) => terrainHeightAt(TERRAIN, x, z),
    populatedReach(TERRAIN),
    (x, z) => waterLevelAt(TERRAIN, x, z),
  )
}

/** The whole starting world: the ground, then whichever mode owns the
 *  population. What a hub, a `?mode=` link and every test boot. */
export function bootstrap(
  s: SpawnSubmitter,
  opts?: { mode?: ModeId; horde?: number },
): void {
  bootstrapGround(s)
  seedPopulation(s, opts?.mode, opts?.horde)
}
