import { box, defineEntity, qAxisAngle, type PartDef, type PrimGeom, type Q4, type V3 } from '@schizo/engine'

/**
 * THE CAR PARK — three playable levels west of the plaza: ground tarmac
 * (no slab — the world floor is the G deck), L1 at 3.2, L2 at 6.4.
 *
 * Open at grade on purpose (ADR 0020 / ADR 0013). A ground-floor skirt
 * would put a player-on-L2 goal inside a walled island and kill the flow
 * field map-wide. The only things in the walker band (0.35–2.0) are the
 * columns and the two ramp volumes. Underside of L1 is 2.9.
 *
 * Driveable switchback: 7 m lanes (truck hull is 2.4). East bay climbs
 * G→L1 walking +Z, starting 2 m north of the deck so the entrance is
 * visible at grade. West bay climbs L1→L2 walking −Z. 15 % grade.
 * Decks are split around the ramp bays — a single slab through a ramp
 * is a lip you cannot walk or drive over.
 *
 * All parts fixed. No joints, no onTick, no view.
 */

/** m — deck plan. 52 × 44 holds a 7 m ramp bay, a 21 m run and a turning plate. */
const DECK_X = 52
const DECK_Z = 44
/** m — storey height, top of slab to top of next. 3.2 gives 2.9 m clear
 *  under a 0.3 slab: truck cab is 2.23, FLOW_Y_MAX is 2.0. */
const STORY = 3.2
/** m — slab thickness. Underside of L1 = 3.2 − 0.3 = 2.9 > 2.0. */
const SLAB = 0.3
/** m — column section. */
const COL = 0.55
/** m — ramp / drive aisle. Truck is ~2.4 wide; 7 m is a lane you can miss in. */
const RAMP_W = 7
/** 15 % grade. Rise 3.2 ⇒ run 21.333. Angle is the literal atan(0.15), not Math.atan (D1). */
const RAMP_ANGLE = 0.14889
const RAMP_SIN = 0.14834
const RAMP_COS = 0.98894
const RAMP_RUN = 21.333
const RAMP_LEN = 21.572 // sqrt(run² + rise²)
/** m — slab thickness of the ramp itself. Thick enough to read as a deck, not a card. */
const RAMP_T = 0.4
/** m — how far the G→L1 entrance sticks north of the deck. Visible at grade. */
const APPROACH = 2
/** m — parapet on elevated decks only. 1.0 vaults (VAULT_MAX 1.3). */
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

const hx = DECK_X / 2
const hz = DECK_Z / 2

const parts: Record<string, PartDef> = {}

// --- ramps first so the deck cutouts can share the numbers ---------------
// East bay, G→L1, +Z up. Walking surface from y=0 at z=-(hz+APPROACH)
// to y=STORY at z=-(hz+APPROACH)+RAMP_RUN.
const ramp01X = hx - RAMP_W / 2
const ramp01Z0 = -(hz + APPROACH)
const ramp01Z1 = ramp01Z0 + RAMP_RUN
// West bay, L1→L2, −Z up. Walking surface from y=STORY at z=+hz
// to y=2·STORY at z=+hz−RAMP_RUN.
const ramp12X = -(hx - RAMP_W / 2)
const ramp12Z0 = hz
const ramp12Z1 = ramp12Z0 - RAMP_RUN

/** Slab whose TOP face runs (y0,z0)→(y1,z1). Sign of (z1−z0) is the climb direction. */
const placeRamp = (name: string, x: number, y0: number, z0: number, y1: number, z1: number): void => {
  const dz = z1 - z0
  const sign = dz >= 0 ? 1 : -1
  const cy = (y0 + y1) / 2 - (RAMP_T / 2) * RAMP_COS
  const cz = (z0 + z1) / 2 + sign * (RAMP_T / 2) * RAMP_SIN
  const rot = qAxisAngle([1, 0, 0], -sign * RAMP_ANGLE)
  parts[name] = p(box(RAMP_W, RAMP_T, RAMP_LEN), [x, cy, cz], CONCRETE, rot)
  parts[name].surface = 'concrete'
  const curb = RAMP_W / 2 - 0.12
  parts[`${name}L`] = p(box(0.18, 0.28, RAMP_LEN), [x - curb, cy + 0.2, cz], YELLOW, rot)
  parts[`${name}R`] = p(box(0.18, 0.28, RAMP_LEN), [x + curb, cy + 0.2, cz], YELLOW, rot)
}

placeRamp('ramp01', ramp01X, 0, ramp01Z0, STORY, ramp01Z1)
placeRamp('ramp12', ramp12X, STORY, ramp12Z0, STORY * 2, ramp12Z1)

// Flat apron at grade so a truck can square up before the slope.
parts.apron = p(box(RAMP_W, 0.08, APPROACH + 0.4), [ramp01X, 0.04, ramp01Z0 + 0.1], CONCRETE)
parts.apron.surface = 'concrete'

// --- L1 split around the east ramp bay -----------------------------------
const L1_Y = STORY - SLAB / 2
const BAY = RAMP_W + 0.3
const eastBay0 = hx - BAY // 18.7
// Main plate: everything west of the east ramp.
parts.deck1W = p(box(eastBay0 - -hx, SLAB, DECK_Z), [(eastBay0 + -hx) / 2, L1_Y, 0], CONCRETE)
parts.deck1W.surface = 'concrete'
// East landing: south of the ramp end (plus a 0.6 m overlap so the lip is a floor).
const land1Z0 = ramp01Z1 - 0.6
parts.deck1E = p(
  box(BAY, SLAB, hz - land1Z0),
  [(eastBay0 + hx) / 2, L1_Y, (land1Z0 + hz) / 2],
  CONCRETE,
)
parts.deck1E.surface = 'concrete'

// --- L2 split around the west ramp bay -----------------------------------
const L2_Y = STORY * 2 - SLAB / 2
const westBay1 = -hx + BAY // -18.7
parts.deck2E = p(box(hx - westBay1, SLAB, DECK_Z), [(westBay1 + hx) / 2, L2_Y, 0], CONCRETE)
parts.deck2E.surface = 'concrete'
const land2Z1 = ramp12Z1 + 0.6
parts.deck2W = p(
  box(BAY, SLAB, land2Z1 - -hz),
  [(-hx + westBay1) / 2, L2_Y, (-hz + land2Z1) / 2],
  CONCRETE,
)
parts.deck2W.surface = 'concrete'

// Columns — stay out of both ramp bays (x ∈ [−26, −18.7] ∪ [18.7, 26]).
const COL_H = STORY * 2 - SLAB
const colX = [-12, 0, 12]
const colZ = [-15, -5, 5, 15]
let ci = 0
for (const x of colX) {
  for (const z of colZ) {
    parts[`col${ci++}`] = p(box(COL, COL_H, COL), [x, COL_H / 2, z], STEEL)
  }
}

// Parapets on elevated decks. L1 north-east stays open above the G approach
// (the ramp is already below that edge). L2 south-west stays open above the
// L1→L2 start so a truck does not hit a wall as it turns onto the ramp.
const paraT = 0.16
const para1Y = STORY + PARAPET / 2
const para2Y = STORY * 2 + PARAPET / 2
parts.para1N = p(box(DECK_X - BAY, PARAPET, paraT), [-BAY / 2, para1Y, -(hz - paraT / 2)], CONCRETE)
parts.para1S = p(box(DECK_X, PARAPET, paraT), [0, para1Y, hz - paraT / 2], CONCRETE)
parts.para1W = p(box(paraT, PARAPET, DECK_Z), [-(hx - paraT / 2), para1Y, 0], CONCRETE)
parts.para1E = p(box(paraT, PARAPET, DECK_Z), [hx - paraT / 2, para1Y, 0], CONCRETE)
parts.para2N = p(box(DECK_X, PARAPET, paraT), [0, para2Y, -(hz - paraT / 2)], CONCRETE)
parts.para2S = p(box(DECK_X - BAY, PARAPET, paraT), [BAY / 2, para2Y, hz - paraT / 2], CONCRETE)
parts.para2E = p(box(paraT, PARAPET, DECK_Z), [hx - paraT / 2, para2Y, 0], CONCRETE)
parts.para2W = p(box(paraT, PARAPET, DECK_Z), [-(hx - paraT / 2), para2Y, 0], CONCRETE)

// Safety-yellow edge paint — flush plates, the warehouse lip rule.
const paintY1 = STORY + 0.01
const paintY2 = STORY * 2 + 0.01
const coreZ = DECK_Z - EDGE * 2
parts.edge1N = p(box(DECK_X - BAY, 0.02, EDGE), [-BAY / 2, paintY1, -(hz - EDGE / 2)], YELLOW)
parts.edge1S = p(box(DECK_X, 0.02, EDGE), [0, paintY1, hz - EDGE / 2], YELLOW)
parts.edge1W = p(box(EDGE, 0.02, coreZ), [-(hx - EDGE / 2), paintY1, 0], YELLOW)
parts.edge1E = p(box(EDGE, 0.02, coreZ), [hx - EDGE / 2, paintY1, 0], YELLOW)
parts.edge2N = p(box(DECK_X, 0.02, EDGE), [0, paintY2, -(hz - EDGE / 2)], YELLOW)
parts.edge2S = p(box(DECK_X - BAY, 0.02, EDGE), [BAY / 2, paintY2, hz - EDGE / 2], YELLOW)
parts.edge2W = p(box(EDGE, 0.02, coreZ), [-(hx - EDGE / 2), paintY2, 0], YELLOW)
parts.edge2E = p(box(EDGE, 0.02, coreZ), [hx - EDGE / 2, paintY2, 0], YELLOW)

// Stall marks on the interior plate (away from both ramp bays).
const stallZ = [-12, -4, 4, 12]
stallZ.forEach((z, i) => {
  parts[`bayLine1_${i}`] = p(box(0.08, 0.02, 5), [-6, paintY1, z], PAINT)
  parts[`bayLine2_${i}`] = p(box(0.08, 0.02, 5), [6, paintY2, z], PAINT)
})

export default defineEntity({ parts })
