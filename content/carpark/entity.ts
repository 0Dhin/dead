import { box, defineEntity, qAxisAngle, type PartDef, type PrimGeom, type Q4, type V3 } from '@schizo/engine'

/**
 * THE CAR PARK — three playable levels west of the plaza: ground tarmac
 * (no slab — the world floor is the G deck), L1 at 3.2, L2 at 6.4.
 *
 * Open at grade on purpose (ADR 0020 / ADR 0013). A ground-floor skirt
 * would put a player-on-L2 goal inside a walled island and kill the flow
 * field map-wide. The only things in the walker band (0.35–2.0) are the
 * sixteen columns and the two ramp volumes. Underside of L1 is 2.9.
 *
 * Switchback: east bay climbs G→L1 walking +Z (faces the plaza when the
 * building sits at x = −56); west bay climbs L1→L2 walking −Z. 15 % grade.
 *
 * All parts fixed. No joints, no onTick, no view.
 */

/** m — deck plan. 36 × 28 holds a 4 m ramp bay and a parking plate. */
const DECK_X = 36
const DECK_Z = 28
/** m — storey height, top of slab to top of next. 3.2 gives 2.9 m clear
 *  under a 0.3 slab: truck cab is 2.23, FLOW_Y_MAX is 2.0. */
const STORY = 3.2
/** m — slab thickness. Underside of L1 = 3.2 − 0.3 = 2.9 > 2.0. */
const SLAB = 0.3
/** m — column section. Chunky at plaza distance, 16 of them. */
const COL = 0.5
/** m — ramp / drive aisle width. Truck hull is ~2.2; 4 m is a lane. */
const RAMP_W = 4
/** 15 % grade, the real-parking number. Rise 3.2 ⇒ run 21.333.
 *  Angle is the literal atan(0.15), not Math.atan (D1). */
const RAMP_ANGLE = 0.14889
const RAMP_LEN = 21.572 // sqrt(run² + rise²)
/** m — parapet on elevated decks only. 1.0 reads as a wall you can vault
 *  (VAULT_MAX 1.3) and is well above the walker band. */
const PARAPET = 1.0
/** m — painted grip band on the deck edge. Flush plate, not a kerb. */
const EDGE = 0.5

const CONCRETE = 0x8d8a82
const YELLOW = 0xd7b23a
const STEEL = 0x64707c
const PAINT = 0xc9c4b0

const p = (geometry: PrimGeom, pos: V3, color: number, rot?: Q4): PartDef => ({
  geometry,
  pos,
  rot,
  fixed: true,
  friction: 0.8,
  color,
})

export const CARPARK_L1 = STORY
export const CARPARK_L2 = STORY * 2

const parts: Record<string, PartDef> = {}

// Elevated decks. Tops at 3.2 / 6.4; undersides 2.9 / 6.1.
parts.deck1 = p(box(DECK_X, SLAB, DECK_Z), [0, STORY - SLAB / 2, 0], CONCRETE)
parts.deck1.surface = 'concrete'
parts.deck2 = p(box(DECK_X, SLAB, DECK_Z), [0, STORY * 2 - SLAB / 2, 0], CONCRETE)
parts.deck2.surface = 'concrete'

// Sixteen shafts, ground to L2 underside. Grid keeps 4 m+ aisles so a
// player-on-L2 goal cell is never a column.
const COL_H = STORY * 2 - SLAB
const colX = [-13.5, -4.5, 4.5, 13.5]
const colZ = [-10.5, -3.5, 3.5, 10.5]
let ci = 0
for (const x of colX) {
  for (const z of colZ) {
    parts[`col${ci++}`] = p(box(COL, COL_H, COL), [x, COL_H / 2, z], STEEL)
  }
}

// Switchback ramps. East bay G→L1 (+Z up); west bay L1→L2 (−Z up).
const rampX = DECK_X / 2 - RAMP_W / 2
parts.ramp01 = p(
  box(RAMP_W, 0.4, RAMP_LEN),
  [rampX, STORY / 2, -0.33],
  CONCRETE,
  qAxisAngle([1, 0, 0], -RAMP_ANGLE),
)
parts.ramp01.surface = 'concrete'
parts.ramp12 = p(
  box(RAMP_W, 0.4, RAMP_LEN),
  [-rampX, STORY + STORY / 2, 0.33],
  CONCRETE,
  qAxisAngle([1, 0, 0], RAMP_ANGLE),
)
parts.ramp12.surface = 'concrete'
// Ramp curbs — a 0.25 plate reads as a card; the kerbs make it a lane.
const curbX = RAMP_W / 2 - 0.1
parts.ramp01L = p(
  box(0.16, 0.32, RAMP_LEN),
  [rampX - curbX, STORY / 2 + 0.18, -0.33],
  YELLOW,
  qAxisAngle([1, 0, 0], -RAMP_ANGLE),
)
parts.ramp01R = p(
  box(0.16, 0.32, RAMP_LEN),
  [rampX + curbX, STORY / 2 + 0.18, -0.33],
  YELLOW,
  qAxisAngle([1, 0, 0], -RAMP_ANGLE),
)
parts.ramp12L = p(
  box(0.16, 0.32, RAMP_LEN),
  [-rampX - curbX, STORY + STORY / 2 + 0.18, 0.33],
  YELLOW,
  qAxisAngle([1, 0, 0], RAMP_ANGLE),
)
parts.ramp12R = p(
  box(0.16, 0.32, RAMP_LEN),
  [-rampX + curbX, STORY + STORY / 2 + 0.18, 0.33],
  YELLOW,
  qAxisAngle([1, 0, 0], RAMP_ANGLE),
)

// Parapets sit on the elevated decks. L1 east and L2 west stay OPEN so
// the ramp landings are a drive, not a wall.
const hx = DECK_X / 2
const hz = DECK_Z / 2
const paraT = 0.15
const para1Y = STORY + PARAPET / 2
const para2Y = STORY * 2 + PARAPET / 2
parts.para1N = p(box(DECK_X, PARAPET, paraT), [0, para1Y, -(hz - paraT / 2)], CONCRETE)
parts.para1S = p(box(DECK_X, PARAPET, paraT), [0, para1Y, hz - paraT / 2], CONCRETE)
parts.para1W = p(box(paraT, PARAPET, DECK_Z), [-(hx - paraT / 2), para1Y, 0], CONCRETE)
parts.para2N = p(box(DECK_X, PARAPET, paraT), [0, para2Y, -(hz - paraT / 2)], CONCRETE)
parts.para2S = p(box(DECK_X, PARAPET, paraT), [0, para2Y, hz - paraT / 2], CONCRETE)
parts.para2E = p(box(paraT, PARAPET, DECK_Z), [hx - paraT / 2, para2Y, 0], CONCRETE)

// Safety-yellow edge paint — flush plates, the warehouse lip rule.
const paintY1 = STORY + 0.01
const paintY2 = STORY * 2 + 0.01
const coreZ = DECK_Z - EDGE * 2
parts.edge1N = p(box(DECK_X, 0.02, EDGE), [0, paintY1, -(hz - EDGE / 2)], YELLOW)
parts.edge1S = p(box(DECK_X, 0.02, EDGE), [0, paintY1, hz - EDGE / 2], YELLOW)
parts.edge1W = p(box(EDGE, 0.02, coreZ), [-(hx - EDGE / 2), paintY1, 0], YELLOW)
parts.edge1E = p(box(EDGE, 0.02, coreZ), [hx - EDGE / 2, paintY1, 0], YELLOW)
parts.edge2N = p(box(DECK_X, 0.02, EDGE), [0, paintY2, -(hz - EDGE / 2)], YELLOW)
parts.edge2S = p(box(DECK_X, 0.02, EDGE), [0, paintY2, hz - EDGE / 2], YELLOW)
parts.edge2W = p(box(EDGE, 0.02, coreZ), [-(hx - EDGE / 2), paintY2, 0], YELLOW)
parts.edge2E = p(box(EDGE, 0.02, coreZ), [hx - EDGE / 2, paintY2, 0], YELLOW)

// Stall marks on the west plate (the ramp eats the east 4 m).
const stallZ = [-10, -5, 0, 5, 10]
stallZ.forEach((z, i) => {
  parts[`bayLine1_${i}`] = p(box(0.08, 0.02, 4.5), [-10, paintY1, z], PAINT)
  parts[`bayLine2_${i}`] = p(box(0.08, 0.02, 4.5), [-10, paintY2, z], PAINT)
})

export default defineEntity({ parts })
