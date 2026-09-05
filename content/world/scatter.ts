import { dHash2 } from '@schizo/engine'
import { inShell, type Placement, type Shell } from './layout'
import { landAt, stampWeight, terrainHeightAt, waterLevelAt, type TerrainRecipe } from '../terrain/kit'

/**
 * THE SCATTER (ADR 0094) — trees and rocks over the field, from a seed.
 *
 * A second recipe beside the terrain's, for the same reason the terrain is
 * one: five hundred placements are not a table anyone edits by hand, and a
 * generated placement is a pure function the hub and every client agree on.
 * A jittered grid, one hash per cell deciding whether it grows, what, and
 * how big — so a change to the field's shape keeps every tree that still
 * has ground under it where it was.
 *
 * Where nothing grows: the plaza's flatten stamps and their skirts (plus a
 * margin), the closed shells, ground steeper than `slopeMax`, and the rim
 * above `bareAbove`. Everything else is fair, INCLUDING the horde's spawn
 * band — a tree there is cover and a cell the raster blocks, both wanted.
 *
 * A wood is not a plantation. The LAND MAP (`landAt`) says what a cell
 * wants: a stand's forest field keeps most of its cells as trees and grows
 * them bigger, with mushrooms in the litter and bushes at its edge; open
 * meadow keeps few; bare ground keeps rocks and the odd dead tree; the wet
 * lowland keeps little. The grass reads the same map, so a stand's floor is
 * thin where its trees are thick.
 *
 * Sim domain: `dHash2` and arithmetic only, and the height comes from the
 * same sampled triangle the collider is.
 */

export interface ScatterRecipe {
  seed: number
  /** Grid pitch (m). One candidate per cell, jittered inside it. */
  spacing: number
  /** Share of cells that grow anything. */
  keep: number
  /** Of what grows, the share that is a tree (the rest are rocks). */
  trees: number
  /** Of the trees, the share that are pines. */
  pines: number
  /** Rise per metre above which nothing is planted. */
  slopeMax: number
  /** Metres clear of a flatten stamp's skirt and of a closed shell. */
  margin: number
  /** No planting above this height — the rim's bare ground. */
  bareAbove: number
}

export const SCATTER: ScatterRecipe = {
  seed: 3,
  spacing: 13,
  keep: 0.5,
  trees: 0.72,
  pines: 0.35,
  slopeMax: 0.42,
  margin: 6,
  bareAbove: 28,
}

/**
 * Every placement the scatter makes, in grid order. `terrain` is what it
 * grows on and `shells` what it keeps out of — both handed in, the way the
 * modes are handed theirs, so this stays a function of its arguments.
 */
export function scatterPlacements(r: ScatterRecipe, terrain: TerrainRecipe, shells: readonly Shell[]): Placement[] {
  const out: Placement[] = []
  const half = terrain.size / 2 - r.margin
  const cells = Math.floor((half * 2) / r.spacing)
  for (let gz = 0; gz < cells; gz++) {
    for (let gx = 0; gx < cells; gx++) {
      const h1 = dHash2(gx, gz, r.seed)
      const h2 = dHash2(gx, gz, r.seed + 101)
      const h3 = dHash2(gx, gz, r.seed + 202)
      const h4 = dHash2(gx, gz, r.seed + 303)
      const h5 = dHash2(gx, gz, r.seed + 404)
      const x = -half + (gx + 0.15 + h2 * 0.7) * r.spacing
      const z = -half + (gz + 0.15 + h3 * 0.7) * r.spacing
      const land = landAt(terrain, x, z)
      // A stand keeps most of its cells, open meadow keeps few, bare ground
      // keeps a few for rocks, and the wet lowland keeps less of everything.
      const keepHere = r.keep * (0.25 + 1.75 * land.forest + 0.6 * land.bare) * (1 - 0.6 * land.moist)
      if (h1 > keepHere) continue
      // Off the plaza: any flatten stamp's weight is nonzero out to its
      // skirt, and the margin pushes the line out a little further.
      let paved = false
      for (const s of terrain.stamps) {
        if (s.kind !== 'flatten') continue
        if (stampWeight({ ...s, skirt: s.skirt + r.margin }, x, z) > 0) {
          paved = true
          break
        }
      }
      if (paved) continue
      if (inShell(shells, x, z)) continue
      const y = terrainHeightAt(terrain, x, z)
      if (y > r.bareAbove) continue
      // Nothing stands in a pool or on its mud (ADR 0105): the bed is water
      // and the strip above the waterline is where the reeds are.
      if (y < waterLevelAt(terrain, x, z) + 0.5) continue
      const gxr = Math.abs(terrainHeightAt(terrain, x + 1, z) - y)
      const gzr = Math.abs(terrainHeightAt(terrain, x, z + 1) - y)
      if (gxr > r.slopeMax || gzr > r.slopeMax) continue
      const yaw = h5 * 6.283185307179586
      const h6 = dHash2(gx, gz, r.seed + 505)
      const h7 = dHash2(gx, gz, r.seed + 606)
      // Rocks favour the slopes and bare ground; trees the flatter, greener.
      const slope = Math.max(gxr, gzr) / r.slopeMax
      const treeShare = r.trees * (1 - 0.6 * slope) * (1 - 0.7 * land.bare)
      if (h4 < treeShare) {
        // A stand's heart grows tall trees; its edge, bushes; bare ground,
        // the odd dead one. Mushrooms sit in the litter under a stand.
        const edge = land.forest > 0.2 && land.forest < 0.55
        const bush = edge && h6 < 0.45
        const dead = land.bare > 0.4 && land.moist < 0.3 && h6 < 0.5
        const pine = h6 < r.pines
        const kind = bush ? 'bush' : dead ? 'dead' : pine ? 'pine' : 'round'
        const size = bush ? 0.5 + h5 * 0.5 : 0.6 + h5 * 0.6 + land.forest * 0.5
        const seed = Math.floor(dHash2(gx, gz, r.seed + 1001) * 1e6)
        out.push({ def: 'tree', pos: [x, y - 0.05, z], yaw, params: { size, kind, tint: h7, seed } })
        if (land.forest > 0.45 && h7 < 0.6) {
          const mx = x + (h2 - 0.5) * 5
          const mz = z + (h3 - 0.5) * 5
          const my = terrainHeightAt(terrain, mx, mz)
          const mk = h6 < 0.4 ? 'red' : h6 < 0.75 ? 'brown' : 'pale'
          // A seed, like the tree's and the rock's: `view.ts` grows a
          // clump of three to seven from it (ADR 0099).
          const ms = Math.floor(dHash2(gx, gz, r.seed + 1003) * 1e6)
          out.push({ def: 'mushroom', pos: [mx, my - 0.02, mz], yaw: h7 * 6.283185307179586, params: { size: 0.7 + h3 * 0.8, kind: mk, seed: ms } })
        }
      } else {
        // A rock wants a reason: bare ground, a slope, or the one in three
        // that sits in the open — a meadow salted with stones reads as rubble.
        if (land.bare < 0.15 && slope < 0.45 && h6 > 0.35) continue
        out.push({
          def: 'rock',
          pos: [x, y - 0.1, z],
          yaw,
          params: { size: 0.5 + h5 * 1.4, tint: h7, seed: Math.floor(dHash2(gx, gz, r.seed + 1002) * 1e6) },
        })
      }
    }
  }
  return out
}
