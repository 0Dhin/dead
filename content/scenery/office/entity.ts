import { box, defineEntity, qAxisAngle, type PartDef } from '@schizo/engine'
import { TONE, prim } from '../kit'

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
const ROOF = 0x4a4e52
const WOOD = 0x6b5340

const parts: Record<string, PartDef> = {}

parts.floor = prim(box(14, 0.2, 12), [0, 0.1, 0], TONE.floor)
parts.floor.surface = 'concrete'
parts.roof = prim(box(14.3, 0.25, 12.3), [0, 6.525, 0], ROOF)

// L2 is three plates around a stairwell. The stair itself is a sloped
// slab + stringers (not a stack of cubes — that read as debris from L2).
const L2_Y = 3.075 // 3.2 top, 0.25 thick
const STAIR_W = 1.4
const STAIR_RISE = 3.0 // floor top 0.2 → L2 3.2
const STAIR_RUN = 4.0
/** atan(3/4), literal — D1. */
const STAIR_ANGLE = 0.6435
const STAIR_LEN = 5.0 // sqrt(3²+4²)
const STAIR_X = 5.55
const STAIR_Z0 = -4.8
const STAIR_Z1 = STAIR_Z0 + STAIR_RUN // -0.8
const WELL_X0 = STAIR_X - STAIR_W / 2 - 0.12 // 4.73
const WELL_X1 = 6.6
const WELL_Z0 = STAIR_Z0 - 0.1 // -4.90
const WELL_Z1 = STAIR_Z1 + 0.55 // -0.25, landing + a step onto floor2N
parts.floor2W = prim(box(WELL_X0 - -6.6, 0.25, 11.2), [(WELL_X0 + -6.6) / 2, L2_Y, 0], TONE.floor)
parts.floor2W.surface = 'concrete'
parts.floor2N = prim(
  box(WELL_X1 - WELL_X0, 0.25, 5.6 - WELL_Z1),
  [(WELL_X0 + WELL_X1) / 2, L2_Y, (WELL_Z1 + 5.6) / 2],
  TONE.floor,
)
parts.floor2N.surface = 'concrete'
parts.floor2S = prim(
  box(WELL_X1 - WELL_X0, 0.25, WELL_Z0 - -5.6),
  [(WELL_X0 + WELL_X1) / 2, L2_Y, (WELL_Z0 + -5.6) / 2],
  TONE.floor,
)
parts.floor2S.surface = 'concrete'

const stairRot = qAxisAngle([1, 0, 0], -STAIR_ANGLE)
const stairCZ = (STAIR_Z0 + STAIR_Z1) / 2
const stairCY = 0.2 + STAIR_RISE / 2
parts.stairSlab = prim(box(STAIR_W, 0.22, STAIR_LEN), [STAIR_X, stairCY, stairCZ], TONE.floor, stairRot)
parts.stairSlab.surface = 'concrete'
// Side stringers — the bit that makes a stair a stair, not a ramp.
const strX = STAIR_W / 2 + 0.07
parts.stairStrL = prim(box(0.12, 0.7, STAIR_LEN), [STAIR_X - strX, stairCY + 0.15, stairCZ], TONE.steelDark, stairRot)
parts.stairStrR = prim(box(0.12, 0.7, STAIR_LEN), [STAIR_X + strX, stairCY + 0.15, stairCZ], TONE.steelDark, stairRot)
// Flat landing at L2 so you step off the slab onto a floor, not an edge.
parts.stairLand = prim(box(STAIR_W + 0.2, 0.25, 0.55), [STAIR_X, L2_Y, STAIR_Z1 + 0.2], TONE.floor)
parts.stairLand.surface = 'concrete'
// Well rails on L2 — west + south. North side is the landing exit.
parts.wellW = prim(box(0.12, 1.0, WELL_Z1 - WELL_Z0), [WELL_X0, 3.7, (WELL_Z0 + WELL_Z1) / 2], TONE.lip)
parts.wellS = prim(box(WELL_X1 - WELL_X0, 1.0, 0.12), [(WELL_X0 + WELL_X1) / 2, 3.7, WELL_Z0], TONE.lip)

parts.wallN = prim(box(14, 6.4, 0.35), [0, 3.4, -5.825], WALL)
parts.wallS = prim(box(14, 6.4, 0.35), [0, 3.4, 5.825], WALL)
parts.wallE = prim(box(0.35, 6.4, 11.3), [6.825, 3.4, 0], WALL)
// West split around a 2.4 m door (z −1.2..+1.2). Opening 2.3 m tall.
parts.wallNW = prim(box(0.35, 6.4, 4.8), [-6.825, 3.4, -3.6], WALL)
parts.wallSW = prim(box(0.35, 6.4, 4.8), [-6.825, 3.4, 3.6], WALL)
parts.doorHeader = prim(box(0.35, 4.1, 2.5), [-6.825, 4.55, 0], WALL)

// Lobby (west, the door) vs back room. Gap on +Z to walk through.
parts.partition = prim(box(0.2, 2.8, 5), [0.4, 1.6, -0.8], WALL)
// Upstairs desk — offset so the staged deagle at local origin sits on the floor.
parts.desk = prim(box(1.4, 0.75, 0.7), [2.2, 3.575, 2.4], WOOD)

parts.plinthN = prim(box(14.3, 1.1, 0.14), [0, 0.75, -6.06], PLINTH)
parts.plinthS = prim(box(14.3, 1.1, 0.14), [0, 0.75, 6.06], PLINTH)
parts.plinthE = prim(box(0.14, 1.1, 11.3), [7.07, 0.75, 0], PLINTH)
parts.plinthNW = prim(box(0.14, 1.1, 4.8), [-7.07, 0.75, -3.6], PLINTH)
parts.plinthSW = prim(box(0.14, 1.1, 4.8), [-7.07, 0.75, 3.6], PLINTH)

parts.ribN0 = prim(box(0.14, 5.2, 0.1), [-4, 3.4, -6.05], CLAD)
parts.ribN1 = prim(box(0.14, 5.2, 0.1), [4, 3.4, -6.05], CLAD)
parts.ribS0 = prim(box(0.14, 5.2, 0.1), [-4, 3.4, 6.05], CLAD)
parts.ribS1 = prim(box(0.14, 5.2, 0.1), [4, 3.4, 6.05], CLAD)
parts.ribE0 = prim(box(0.1, 5.2, 0.14), [7.05, 3.4, -3], CLAD)
parts.ribE1 = prim(box(0.1, 5.2, 0.14), [7.05, 3.4, 3], CLAD)

parts.windowN = prim(box(10, 1.0, 0.08), [0, 4.8, -6.04], TONE.glass)
parts.windowS = prim(box(10, 1.0, 0.08), [0, 4.8, 6.04], TONE.glass)
parts.windowE = prim(box(0.08, 1.0, 8), [7.04, 4.8, 0], TONE.glass)
// Above the door, not in it — a strip in the walker band here walls the
// only corridor and kills map-wide flow when a pawn is inside.
parts.windowW = prim(box(0.08, 1.0, 2.0), [-7.04, 3.6, 0], TONE.glass)

parts.fasciaN = prim(box(14.4, 0.4, 0.16), [0, 6.3, -6.07], ROOF)
parts.fasciaS = prim(box(14.4, 0.4, 0.16), [0, 6.3, 6.07], ROOF)
parts.fasciaE = prim(box(0.16, 0.4, 12), [7.08, 6.3, 0], ROOF)
parts.fasciaW = prim(box(0.16, 0.4, 12), [-7.08, 6.3, 0], ROOF)

parts.spoutNW = prim(box(0.16, 6.0, 0.16), [-7.1, 3.2, -5.4], TONE.steelDark)
parts.spoutSW = prim(box(0.16, 6.0, 0.16), [-7.1, 3.2, 5.4], TONE.steelDark)

export default defineEntity({ parts })
