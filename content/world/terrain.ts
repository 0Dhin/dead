import type { TerrainRecipe, TerrainStamp } from '../terrain/kit'

/**
 * THE GROUND, AS DATA (ADR 0094) — the recipe `content/terrain/kit.ts`
 * builds the heightfield from, and the file the studio's world tool writes
 * back the way it writes `layout.ts`.
 *
 * The shape of this world is a BOWL. The plaza is a flattened plateau at
 * y = 0, which is what every building, deck and staged item was written
 * against; the ground falls away from it into a low rolling field that sits
 * INSIDE the mist (the mist is a height in world space, so a valley floor at
 * −3 m is fogged where the plaza is not), and the rim rises out of the fog
 * beyond the horde's spawn band into a ridgeline that is vista and wall.
 * The horde walks in through the mist and up the skirt; the ridge is what you
 * see over it. docs/landscape.md has the argument.
 *
 * THE WATER (ADR 0105) is four `pool` stamps in the field's hollows: each
 * digs its own basin and names its surface, and everything downstream — the
 * liquid volume the sim floats you in, the surface the view draws, the wet
 * shore the grass reads, the deep middle the horde routes around — is that
 * one line. A pool must be held by its banks: `site/test/water.test.ts`
 * refuses a recipe whose water stands above the ground past its skirt.
 *
 * TWO FORMAT CONTRACTS, both pinned by `site/test/terrain.test.ts`, both for
 * the studio's write-back (which replaces lines by their leading key rather
 * than parsing TypeScript):
 *
 *  1. Every dial is ONE line starting `  <key>:` inside `TERRAIN`.
 *  2. Every stamp is ONE line starting `  { kind:` inside `STAMPS`, closing
 *     `},` on the same line.
 */

export const STAMPS: readonly TerrainStamp[] = [
  { kind: 'flatten', shape: 'box', x: 15, z: -10, hx: 56, hz: 64, h: 0, skirt: 26, paved: true, note: 'the plaza — every building and the deck were written against y = 0' },
  { kind: 'pool', shape: 'disc', x: -100, z: -62, r: 32, h: -4.2, depth: 3.4, wobble: 0.24, lilies: 0.35, skirt: 14, note: 'the mere — the lowest basin of the field, west, deep enough to swim' },
  { kind: 'pool', shape: 'disc', x: -96, z: 30, r: 11, h: -2, depth: 1.7, wobble: 0.15, lilies: 0.7, skirt: 18, note: 'the pond — west of the lot, clear of its skirt, the first water you see from it' },
  { kind: 'pool', shape: 'disc', x: 128, z: -16, r: 20, h: -3.65, depth: 2.3, wobble: 0.26, lilies: 0.5, skirt: 14, note: 'the tarn — east, in the hollow under the rim' },
  { kind: 'pool', shape: 'disc', x: -18, z: -132, r: 22, h: -3.5, depth: 1.3, wobble: 0.3, skirt: 14, note: 'the shallows — south behind the warehouse, wide and wadeable, a moat with a ford' },
]

export const TERRAIN: TerrainRecipe = {
  seed: 7,
  size: 512,
  cell: 2,
  field: { y: -3, amp: 2.2, scale: 0.012, octaves: 4, hills: 6, hillScale: 0.0045 },
  rim: { r0: 128, r1: 236, height: 26, amp: 9, scale: 0.0075, climb: 0.16 },
  stamps: STAMPS,
}
