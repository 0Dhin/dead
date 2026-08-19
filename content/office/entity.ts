import { box, defineEntity, type PartDef, type PrimGeom, type V3 } from '@schizo/engine'

/**
 * THE OFFICE — two-storey admin block southeast of the plaza. Closed
 * shell, one west door, interior stair. Civic cooler grey so it does
 * not read as a second warehouse.
 *
 * 14 × 12 plan, two 3.2 m storeys, L2 slab underside 2.95 (clear of
 * FLOW_Y_MAX 2.0). The west door is 2.4 m — two flow cells — so a pawn
 * inside does not seed the field in a walled island (ADR 0020). 1.2 m
 * was the first sketch; the 1 m raster misses a one-cell hole.
 *
 * All parts fixed. No joints, no onTick, no view.
 */

const WALL = 0xa8aeb4
const CLAD = 0x9aa0a6
const PLINTH = 0x6e7276
const CONCRETE = 0x9b968c
const ROOF = 0x4a4e52
const GLASS = 0x46525e
const STEEL = 0x5c6670
const WOOD = 0x6b5340

const p = (geometry: PrimGeom, pos: V3, color: number): PartDef => ({
  geometry,
  pos,
  fixed: true,
  friction: 0.8,
  color,
})

const parts: Record<string, PartDef> = {}

parts.floor = p(box(14, 0.2, 12), [0, 0.1, 0], CONCRETE)
parts.floor.surface = 'concrete'
// L2 top 3.2, 0.25 thick → underside 2.95.
parts.floor2 = p(box(13.2, 0.25, 11.2), [0, 3.075, 0], CONCRETE)
parts.floor2.surface = 'concrete'
parts.roof = p(box(14.3, 0.25, 12.3), [0, 6.525, 0], ROOF)

parts.wallN = p(box(14, 6.4, 0.35), [0, 3.4, -5.825], WALL)
parts.wallS = p(box(14, 6.4, 0.35), [0, 3.4, 5.825], WALL)
parts.wallE = p(box(0.35, 6.4, 11.3), [6.825, 3.4, 0], WALL)
// West split around a 2.4 m door (z −1.2..+1.2). Opening 2.3 m tall.
parts.wallNW = p(box(0.35, 6.4, 4.8), [-6.825, 3.4, -3.6], WALL)
parts.wallSW = p(box(0.35, 6.4, 4.8), [-6.825, 3.4, 3.6], WALL)
parts.doorHeader = p(box(0.35, 4.1, 2.5), [-6.825, 4.55, 0], WALL)

// Eight treads along the east interior wall. Last top is L2 (3.2).
for (let i = 0; i < 8; i++) {
  const top = 0.4 * (i + 1)
  parts[`stair${i}`] = p(box(1.2, 0.4, 0.35), [5.6, top - 0.2, -4.4 + i * 0.38], CONCRETE)
}

// Lobby (west, the door) vs back room. Gap on +Z to walk through.
parts.partition = p(box(0.2, 2.8, 5), [0.4, 1.6, -0.8], WALL)
// Upstairs desk — offset so the staged deagle at local origin sits on the floor.
parts.desk = p(box(1.4, 0.75, 0.7), [2.2, 3.575, 2.4], WOOD)

parts.plinthN = p(box(14.3, 1.1, 0.14), [0, 0.75, -6.06], PLINTH)
parts.plinthS = p(box(14.3, 1.1, 0.14), [0, 0.75, 6.06], PLINTH)
parts.plinthE = p(box(0.14, 1.1, 11.3), [7.07, 0.75, 0], PLINTH)
parts.plinthNW = p(box(0.14, 1.1, 4.8), [-7.07, 0.75, -3.6], PLINTH)
parts.plinthSW = p(box(0.14, 1.1, 4.8), [-7.07, 0.75, 3.6], PLINTH)

parts.ribN0 = p(box(0.14, 5.2, 0.1), [-4, 3.4, -6.05], CLAD)
parts.ribN1 = p(box(0.14, 5.2, 0.1), [4, 3.4, -6.05], CLAD)
parts.ribS0 = p(box(0.14, 5.2, 0.1), [-4, 3.4, 6.05], CLAD)
parts.ribS1 = p(box(0.14, 5.2, 0.1), [4, 3.4, 6.05], CLAD)
parts.ribE0 = p(box(0.1, 5.2, 0.14), [7.05, 3.4, -3], CLAD)
parts.ribE1 = p(box(0.1, 5.2, 0.14), [7.05, 3.4, 3], CLAD)

parts.windowN = p(box(10, 1.0, 0.08), [0, 4.8, -6.04], GLASS)
parts.windowS = p(box(10, 1.0, 0.08), [0, 4.8, 6.04], GLASS)
parts.windowE = p(box(0.08, 1.0, 8), [7.04, 4.8, 0], GLASS)
// Above the door, not in it — a strip in the walker band here walls the
// only corridor and kills map-wide flow when a pawn is inside.
parts.windowW = p(box(0.08, 1.0, 2.0), [-7.04, 3.6, 0], GLASS)

parts.fasciaN = p(box(14.4, 0.4, 0.16), [0, 6.3, -6.07], ROOF)
parts.fasciaS = p(box(14.4, 0.4, 0.16), [0, 6.3, 6.07], ROOF)
parts.fasciaE = p(box(0.16, 0.4, 12), [7.08, 6.3, 0], ROOF)
parts.fasciaW = p(box(0.16, 0.4, 12), [-7.08, 6.3, 0], ROOF)

parts.spoutNW = p(box(0.16, 6.0, 0.16), [-7.1, 3.2, -5.4], STEEL)
parts.spoutSW = p(box(0.16, 6.0, 0.16), [-7.1, 3.2, 5.4], STEEL)

export default defineEntity({ parts })
