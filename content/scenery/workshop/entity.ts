import { box, defineEntity, type PartDef } from '@schizo/engine'
import { TONE, prim } from '../kit'

/**
 * THE WORKSHOP — a one-storey shed east of the plaza, warehouse grammar
 * without the gym. Permanently open west truck bay (no shutter). Interior
 * is walkable; the director does not exclude this footprint.
 *
 * 22 × 16 plan, 6 m walls, slab top = 0.2 (warehouse datum). All parts
 * fixed. No joints, no onTick, no view.
 */

const WALL = 0x9a8f7e // warmer, dirtier cladding
const CLAD = 0x8c8272
const PLINTH = 0x6f6a60

const parts: Record<string, PartDef> = {}

// Shell — 22 × 16, 6 m walls, 6 m × 4.2 m hole in the west face.
parts.floor = prim(box(22, 0.2, 16), [0, 0.1, 0], TONE.floor)
parts.floor.surface = 'concrete'
parts.wallN = prim(box(22, 6, 0.4), [0, 3.2, -7.8], WALL)
parts.wallS = prim(box(22, 6, 0.4), [0, 3.2, 7.8], WALL)
parts.wallE = prim(box(0.4, 6, 15.2), [10.8, 3.2, 0], WALL)
// West split around the bay (z −3..+3). Each remnant is 5 m of wall.
parts.wallNW = prim(box(0.4, 6, 5), [-10.8, 3.2, -5.5], WALL)
parts.wallSW = prim(box(0.4, 6, 5), [-10.8, 3.2, 5.5], WALL)
// Header sits on the 4.2 opening (floor 0.2 → 4.4) up to the 6.2 fascia line.
parts.doorHeader = prim(box(0.4, 1.8, 6.2), [-10.8, 5.3, 0], WALL)
parts.roof = prim(box(22.2, 0.25, 16.2), [0, 6.325, 0], TONE.roof)

// Dressing — plinth, 8 m ribs, clerestory, fascia, downspouts, apron.
parts.plinthN = prim(box(22.3, 1.1, 0.14), [0, 0.75, -8.06], PLINTH)
parts.plinthS = prim(box(22.3, 1.1, 0.14), [0, 0.75, 8.06], PLINTH)
parts.plinthE = prim(box(0.14, 1.1, 15.2), [11.07, 0.75, 0], PLINTH)
parts.plinthNW = prim(box(0.14, 1.1, 5), [-11.07, 0.75, -5.5], PLINTH)
parts.plinthSW = prim(box(0.14, 1.1, 5), [-11.07, 0.75, 5.5], PLINTH)

const ribNX = [-8, 0, 8]
ribNX.forEach((x, i) => {
  parts[`ribN${i}`] = prim(box(0.16, 4.8, 0.1), [x, 3.5, -8.05], CLAD)
  parts[`ribS${i}`] = prim(box(0.16, 4.8, 0.1), [x, 3.5, 8.05], CLAD)
})
parts.ribE0 = prim(box(0.1, 4.8, 0.16), [11.05, 3.5, -5], CLAD)
parts.ribE1 = prim(box(0.1, 4.8, 0.16), [11.05, 3.5, 5], CLAD)
// West ribs sit on the remnants, not across the bay.
parts.ribW0 = prim(box(0.1, 4.8, 0.16), [-11.05, 3.5, -5.5], CLAD)
parts.ribW1 = prim(box(0.1, 4.8, 0.16), [-11.05, 3.5, 5.5], CLAD)

parts.windowN = prim(box(18, 0.9, 0.08), [0, 5.2, -8.04], TONE.glass)
parts.windowS = prim(box(18, 0.9, 0.08), [0, 5.2, 8.04], TONE.glass)
parts.windowE = prim(box(0.08, 0.9, 12), [11.04, 5.2, 0], TONE.glass)
parts.windowNW = prim(box(0.08, 0.9, 3.6), [-11.04, 5.2, -5.5], TONE.glass)
parts.windowSW = prim(box(0.08, 0.9, 3.6), [-11.04, 5.2, 5.5], TONE.glass)

parts.fasciaN = prim(box(22.4, 0.4, 0.16), [0, 6.1, -8.07], TONE.roof)
parts.fasciaS = prim(box(22.4, 0.4, 0.16), [0, 6.1, 8.07], TONE.roof)
parts.fasciaE = prim(box(0.16, 0.4, 16), [11.08, 6.1, 0], TONE.roof)
parts.fasciaW = prim(box(0.16, 0.4, 16), [-11.08, 6.1, 0], TONE.roof)

parts.spoutNE = prim(box(0.16, 5.8, 0.16), [11.1, 3.1, -7.2], TONE.steelDark)
parts.spoutSE = prim(box(0.16, 5.8, 0.16), [11.1, 3.1, 7.2], TONE.steelDark)

parts.apron = prim(box(4, 0.12, 6.2), [-13.4, 0.06, 0], TONE.floor)
parts.apron.surface = 'concrete'
parts.bollardN = prim(box(0.18, 0.9, 0.18), [-12.2, 0.45, -3.5], TONE.lip)
parts.bollardS = prim(box(0.18, 0.9, 0.18), [-12.2, 0.45, 3.5], TONE.lip)
parts.hazard = prim(box(0.5, 0.02, 6), [-9.6, 0.215, 0], TONE.lip)

// Interior dressing — bench is the loot seat (world.ts parks a pistol on it).
parts.bench = prim(box(1.8, 0.9, 0.8), [-4, 0.65, -4], TONE.plank)
parts.shelf = prim(box(0.5, 1.6, 6), [9.6, 1.0, 0], TONE.plank)
parts.stackA = prim(box(1.4, 1.1, 1.2), [6, 0.75, 5], TONE.cargo)
parts.stackB = prim(box(1.1, 0.8, 1.1), [3.5, 0.6, 5.4], TONE.cargo)

export default defineEntity({ parts })
