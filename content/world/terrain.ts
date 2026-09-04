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
]

export const TERRAIN: TerrainRecipe = {
  seed: 7,
  size: 512,
  cell: 2,
  field: { y: -3, amp: 2.2, scale: 0.012, octaves: 4, hills: 6, hillScale: 0.0045 },
  rim: { r0: 128, r1: 236, height: 26, amp: 9, scale: 0.0075, climb: 0.16 },
  stamps: STAMPS,
}
