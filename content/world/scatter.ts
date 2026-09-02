import { dHash2 } from '@schizo/engine'
import { inShell, type Placement, type Shell } from './layout'
import { stampWeight, terrainHeightAt, type TerrainRecipe } from '../terrain/kit'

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
  keep: 0.4,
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
      if (h1 > r.keep) continue
      const h2 = dHash2(gx, gz, r.seed + 101)
      const h3 = dHash2(gx, gz, r.seed + 202)
      const h4 = dHash2(gx, gz, r.seed + 303)
      const h5 = dHash2(gx, gz, r.seed + 404)
      const x = -half + (gx + 0.15 + h2 * 0.7) * r.spacing
      const z = -half + (gz + 0.15 + h3 * 0.7) * r.spacing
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
      const gxr = Math.abs(terrainHeightAt(terrain, x + 1, z) - y)
      const gzr = Math.abs(terrainHeightAt(terrain, x, z + 1) - y)
      if (gxr > r.slopeMax || gzr > r.slopeMax) continue
      const yaw = h5 * 6.283185307179586
      if (h4 < r.trees) {
        const pine = dHash2(gx, gz, r.seed + 505) < r.pines
        const size = 0.75 + h5 * 0.7
        out.push({
          def: 'tree',
          pos: [x, y - 0.05, z],
          yaw,
          params: { size, kind: pine ? 'pine' : 'round', tint: Math.floor(h1 * 3 * (1 / r.keep)) % 3 },
        })
      } else {
        out.push({
          def: 'rock',
          pos: [x, y - 0.1, z],
          yaw,
          params: { size: 0.5 + h5 * 1.4, yaw: 0, tilt: (h2 - 0.5) * 0.6 },
        })
      }
    }
  }
  return out
}
