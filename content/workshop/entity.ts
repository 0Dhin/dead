import { box, defineEntity, type PartDef, type PrimGeom, type V3 } from '@schizo/engine'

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
const CONCRETE = 0x9b968c
const ROOF = 0x5f5b54
const GLASS = 0x46525e
const STEEL = 0x5c6670
const WOOD = 0x8a6a43
const LIP = 0xd7b23a
const CARGO = 0xb0916b

const p = (geometry: PrimGeom, pos: V3, color: number): PartDef => ({
  geometry,
  pos,
  fixed: true,
  friction: 0.8,
  color,
})

const parts: Record<string, PartDef> = {}

// Shell — 22 × 16, 6 m walls, 6 m × 4.2 m hole in the west face.
parts.floor = p(box(22, 0.2, 16), [0, 0.1, 0], CONCRETE)
parts.floor.surface = 'concrete'
parts.wallN = p(box(22, 6, 0.4), [0, 3.2, -7.8], WALL)
parts.wallS = p(box(22, 6, 0.4), [0, 3.2, 7.8], WALL)
parts.wallE = p(box(0.4, 6, 15.2), [10.8, 3.2, 0], WALL)
// West split around the bay (z −3..+3). Each remnant is 5 m of wall.
parts.wallNW = p(box(0.4, 6, 5), [-10.8, 3.2, -5.5], WALL)
parts.wallSW = p(box(0.4, 6, 5), [-10.8, 3.2, 5.5], WALL)
// Header sits on the 4.2 opening (floor 0.2 → 4.4) up to the 6.2 fascia line.
parts.doorHeader = p(box(0.4, 1.8, 6.2), [-10.8, 5.3, 0], WALL)
parts.roof = p(box(22.2, 0.25, 16.2), [0, 6.325, 0], ROOF)

// Dressing — plinth, 8 m ribs, clerestory, fascia, downspouts, apron.
parts.plinthN = p(box(22.3, 1.1, 0.14), [0, 0.75, -8.06], PLINTH)
parts.plinthS = p(box(22.3, 1.1, 0.14), [0, 0.75, 8.06], PLINTH)
parts.plinthE = p(box(0.14, 1.1, 15.2), [11.07, 0.75, 0], PLINTH)
parts.plinthNW = p(box(0.14, 1.1, 5), [-11.07, 0.75, -5.5], PLINTH)
parts.plinthSW = p(box(0.14, 1.1, 5), [-11.07, 0.75, 5.5], PLINTH)

const ribNX = [-8, 0, 8]
ribNX.forEach((x, i) => {
  parts[`ribN${i}`] = p(box(0.16, 4.8, 0.1), [x, 3.5, -8.05], CLAD)
  parts[`ribS${i}`] = p(box(0.16, 4.8, 0.1), [x, 3.5, 8.05], CLAD)
})
parts.ribE0 = p(box(0.1, 4.8, 0.16), [11.05, 3.5, -5], CLAD)
parts.ribE1 = p(box(0.1, 4.8, 0.16), [11.05, 3.5, 5], CLAD)
// West ribs sit on the remnants, not across the bay.
parts.ribW0 = p(box(0.1, 4.8, 0.16), [-11.05, 3.5, -5.5], CLAD)
parts.ribW1 = p(box(0.1, 4.8, 0.16), [-11.05, 3.5, 5.5], CLAD)

parts.windowN = p(box(18, 0.9, 0.08), [0, 5.2, -8.04], GLASS)
parts.windowS = p(box(18, 0.9, 0.08), [0, 5.2, 8.04], GLASS)
parts.windowE = p(box(0.08, 0.9, 12), [11.04, 5.2, 0], GLASS)
parts.windowNW = p(box(0.08, 0.9, 3.6), [-11.04, 5.2, -5.5], GLASS)
parts.windowSW = p(box(0.08, 0.9, 3.6), [-11.04, 5.2, 5.5], GLASS)

parts.fasciaN = p(box(22.4, 0.4, 0.16), [0, 6.1, -8.07], ROOF)
parts.fasciaS = p(box(22.4, 0.4, 0.16), [0, 6.1, 8.07], ROOF)
parts.fasciaE = p(box(0.16, 0.4, 16), [11.08, 6.1, 0], ROOF)
parts.fasciaW = p(box(0.16, 0.4, 16), [-11.08, 6.1, 0], ROOF)

parts.spoutNE = p(box(0.16, 5.8, 0.16), [11.1, 3.1, -7.2], STEEL)
parts.spoutSE = p(box(0.16, 5.8, 0.16), [11.1, 3.1, 7.2], STEEL)

parts.apron = p(box(4, 0.12, 6.2), [-13.4, 0.06, 0], CONCRETE)
parts.apron.surface = 'concrete'
parts.bollardN = p(box(0.18, 0.9, 0.18), [-12.2, 0.45, -3.5], LIP)
parts.bollardS = p(box(0.18, 0.9, 0.18), [-12.2, 0.45, 3.5], LIP)
parts.hazard = p(box(0.5, 0.02, 6), [-9.6, 0.215, 0], LIP)

// Interior dressing — bench is the loot seat (world.ts parks a pistol on it).
parts.bench = p(box(1.8, 0.9, 0.8), [-4, 0.65, -4], WOOD)
parts.shelf = p(box(0.5, 1.6, 6), [9.6, 1.0, 0], WOOD)
parts.stackA = p(box(1.4, 1.1, 1.2), [6, 0.75, 5], CARGO)
parts.stackB = p(box(1.1, 0.8, 1.1), [3.5, 0.6, 5.4], CARGO)

export default defineEntity({ parts })
