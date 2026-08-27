import {
  DT,
  box,
  cylinder,
  dCos,
  dSin,
  defineEntity,
  fixedJoint,
  prismatic,
  qAxisAngle,
  revolute,
  type JointDef,
  type PartDef,
  } from '@schizo/engine'
import { TONE, prim } from '../kit'

/**
 * The warehouse: the movement test course, indoors. Replaces the open-air
 * gym (removed 2026-07-19) — same job, same PROVEN numbers, sized off the
 * pawn's reals: 1.75m tall (≈1.2m crouched), jump apex ≈1.2m (5.6m/s
 * launch, 13 gravity), run 7 / sprint 11 m/s so a flat jump carries ≈5m at
 * a run and ≈8m at a sprint, VAULT_MAX 1.3, hang-leap reach 1.2m. Every
 * obstacle brackets one mechanic from trivial to just-past-possible, so a
 * movement change shows up as "one more step works now".
 *
 * Layout (44×30 shell, 11m walls, origin = building center, door south):
 *
 *                       NORTH (−Z)
 *   ┌────────────────────────────────────────────┐
 *   │ vault row (along x)          jump ladder ↓ │
 *   │ gap-jump pillars 2/3/4/5m →                │
 *   │ HANG WALL                                  │
 *   │  +perch→rafters   monkey bar    (ladder)   │
 *   │ (climb 2.2→7.0)   pallet stacks            │
 *   │ crouch bars                                │
 *   │  1.6 / 1.3     [rack corridor: wallrun] →  │
 *   │             ═══ door ═══                   │
 *   └────────────────────────────────────────────┘
 *                       SOUTH (+Z)
 *
 * The high line: climb the hang wall's lip chain (2.2 → 3.4 → 4.6 → 5.8 →
 * top at 7.0), mantle the perch, jump +1.2 onto a RAFTER (0.3m wide at
 * 8.3m — the balance-beam test), walk the span, and pick a drop: floor
 * (≈8.3m — upper hard-landing band), a gap pillar (≈6m), a rack shelf
 * (≈3m). The rafters ARE the fall tower.
 *
 * Look: a real tilt-up industrial shell — light cladding on an 8m seam-rib
 * module over a concrete plinth, a dark clerestory ribbon window under the
 * fascia, a roller-shutter door (jambs, drum, crash bollards, apron), a
 * person door, rooftop HVAC + curbed skylight strips (they also light the
 * floor), corner downspouts. Inside: steel-blue columns/rafters,
 * safety-orange racking (its flat sides are the wall-run faces), wood
 * shelves/pallets, painted floor lanes. Grips (shimmy lips, ledges, rails,
 * bars) are SAFETY YELLOW — the one readability rule kept from the gym: an
 * invisible lip breaks the course. All dressing is EXTERIOR so the course
 * surfaces stay flat.
 *
 * All parts are fixed (never stream) — spawn-time placement is in the
 * determinism domain, so positions are plain literals (no Math.sin).
 * Deliberately NOT recreated indoors: the 6m gap
 * (sprint-edge — doesn't fit the footprint; the 5m gap keeps the run-edge),
 * the ramp bank (slope feel has no indoor test now), the 9m fall column
 * (the 8.3m rafter drop covers the upper band).
 */

const WALL = 0xb7b1a5 // corrugated light grey — shell walls + hang wall
const CLAD = 0xa8a296 // cladding seam ribs — a shade off the wall grey
const PLINTH = 0x7e7a70 // concrete base band around the shell
const RACK = 0xa96335 // safety-orange racking (the wall-run faces)

const parts: Record<string, PartDef> = {}

// ============================================================================
// Shell — floor slab (top = y 0.2, the gym's datum: every proven height
// below is measured from it), four walls, a 7×4.6 door (truck-size) in the
// south face, and a roof of three panels leaving two 3m skylight strips.
// ============================================================================
parts.floor = prim(box(44, 0.2, 30), [0, 0.1, 0], TONE.floor)
parts.floor.surface = 'concrete' // drivable slab — tire marks + burnout smoke key to it (schizo ADR 0021)
parts.wallN = prim(box(44, 11, 0.4), [0, 5.7, -14.8], WALL)
parts.wallSW = prim(box(18.5, 11, 0.4), [-12.75, 5.7, 14.8], WALL)
parts.wallSE = prim(box(18.5, 11, 0.4), [12.75, 5.7, 14.8], WALL)
parts.doorHeader = prim(box(7, 6.4, 0.4), [0, 8, 14.8], WALL)
parts.wallW = prim(box(0.5, 11, 29.2), [-21.75, 5.7, 0], WALL)
parts.wallE = prim(box(0.4, 11, 29.2), [21.8, 5.7, 0], WALL)
parts.roofN = prim(box(44, 0.25, 8), [0, 11.325, -11], TONE.roof)
parts.roofC = prim(box(44, 0.25, 8), [0, 11.325, 0], TONE.roof)
parts.roofS = prim(box(44, 0.25, 8), [0, 11.325, 11], TONE.roof)

// Steel columns dress the long walls; rafters span the width at 8.3m —
// 0.3m wide, walkable: the balance-beam test moved to where a warehouse
// actually keeps its beams. Reached from the hang-wall perch (+1.2 jump).
const colX = [-10.75, 10.75]
colX.forEach((x, i) => {
  parts[`colN${i}`] = prim(box(0.4, 11, 0.4), [x, 5.7, -14.35], TONE.steel)
  parts[`colS${i}`] = prim(box(0.4, 11, 0.4), [x, 5.7, 14.35], TONE.steel)
})
parts.colW = prim(box(0.4, 11, 0.4), [-21.25, 5.7, 7], TONE.steel)
parts.colE = prim(box(0.4, 11, 0.4), [21.35, 5.7, -7], TONE.steel)
const rafterZ = [-12, -6, 0, 6, 12]
rafterZ.forEach((z, i) => {
  parts[`rafter${i}`] = prim(box(42.6, 0.35, 0.3), [0, 8.3, z], TONE.steel)
})

// ============================================================================
// Shell dressing — ALL exterior (the parkour surfaces inside stay flat), in
// the industrial grammar a real tilt-up warehouse wears: a concrete plinth
// band, cladding seam ribs that double as window mullions, a clerestory
// ribbon window under a dark fascia, a roller-shutter door with jambs +
// drum + bollards + apron, a person door, rooftop HVAC + vent + skylight
// curbs, corner downspouts, and painted floor markings inside the door.
// Everything sits proud of its face by ≥0.03 so nothing z-fights.
// ============================================================================

// Concrete plinth, 1.1m — the south run splits around the door.
parts.plinthN = prim(box(44.3, 1.1, 0.14), [0, 0.75, -15.06], PLINTH)
parts.plinthSW = prim(box(18.4, 1.1, 0.14), [-12.8, 0.75, 15.06], PLINTH)
parts.plinthSE = prim(box(18.4, 1.1, 0.14), [12.8, 0.75, 15.06], PLINTH)
parts.plinthW = prim(box(0.14, 1.1, 29.2), [-22.07, 0.75, 0], PLINTH)
parts.plinthE = prim(box(0.14, 1.1, 29.2), [22.07, 0.75, 0], PLINTH)

// Cladding seam ribs on an 8m module, plinth to fascia. They cross the
// window band, reading as mullions there.
const ribNX = [-16, -8, 0, 8, 16]
ribNX.forEach((x, i) => {
  parts[`ribN${i}`] = prim(box(0.16, 9.6, 0.1), [x, 6.1, -15.05], CLAD)
})
const ribSX = [-16, -8, 8, 16] // none across the door bay
ribSX.forEach((x, i) => {
  parts[`ribS${i}`] = prim(box(0.16, 9.6, 0.1), [x, 6.1, 15.05], CLAD)
})
const ribSideZ = [-8, 0, 8]
ribSideZ.forEach((z, i) => {
  parts[`ribW${i}`] = prim(box(0.1, 9.6, 0.16), [-22.05, 6.1, z], CLAD)
  parts[`ribE${i}`] = prim(box(0.1, 9.6, 0.16), [22.05, 6.1, z], CLAD)
})

// Clerestory ribbon windows (dark "glass" strips high on every face) under
// a dark fascia band that caps the wall–roof junction.
parts.windowN = prim(box(36, 1.0, 0.08), [0, 9.4, -15.04], TONE.glass)
parts.windowSW = prim(box(13, 1.0, 0.08), [-11, 9.4, 15.04], TONE.glass)
parts.windowSE = prim(box(13, 1.0, 0.08), [11, 9.4, 15.04], TONE.glass)
parts.windowW = prim(box(0.08, 1.0, 24), [-22.04, 9.4, 0], TONE.glass)
parts.windowE = prim(box(0.08, 1.0, 24), [22.04, 9.4, 0], TONE.glass)
parts.fasciaN = prim(box(44.4, 0.5, 0.16), [0, 10.95, -15.07], TONE.roof)
parts.fasciaS = prim(box(44.4, 0.5, 0.16), [0, 10.95, 15.07], TONE.roof)
parts.fasciaW = prim(box(0.16, 0.5, 29.2), [-22.08, 10.95, 0], TONE.roof)
parts.fasciaE = prim(box(0.16, 0.5, 29.2), [22.08, 10.95, 0], TONE.roof)

// The roller-shutter door: steel jambs, the rolled-up drum over the
// opening, yellow crash bollards, a concrete apron off the threshold, and
// a person door further along the south face.
parts.doorJambW = prim(box(0.35, 4.9, 0.5), [-3.7, 2.65, 15.05], TONE.steel)
parts.doorJambE = prim(box(0.35, 4.9, 0.5), [3.7, 2.65, 15.05], TONE.steel)
parts.doorDrum = prim(box(7.6, 0.55, 0.5), [0, 5.15, 15.15], TONE.steel)
parts.bollardW = prim(box(0.18, 0.9, 0.18), [-4.3, 0.45, 16.2], TONE.lip)
parts.bollardE = prim(box(0.18, 0.9, 0.18), [4.3, 0.45, 16.2], TONE.lip)
parts.apron = prim(box(9, 0.12, 4.6), [0, 0.06, 17.4], TONE.floor)
parts.apron.surface = 'concrete' // entrance apron — same drivable concrete as the floor
parts.personDoor = prim(box(1.1, 2.3, 0.06), [7.5, 1.35, 15.03], TONE.glass)

// Roof kit: two HVAC units, a vent stack, and curbs framing the skylight
// strips so the openings read as skylights from outside, not holes.
parts.hvacA = prim(box(2.2, 1.0, 1.6), [-12, 11.95, -6], TONE.steel)
parts.hvacB = prim(box(1.6, 0.8, 1.2), [8, 11.85, 4], TONE.steel)
parts.ventStack = prim(box(0.4, 1.4, 0.4), [15, 12.15, -9], TONE.roof)
const curbZ = [-7.09, -3.91, 3.91, 7.09]
curbZ.forEach((z, i) => {
  parts[`skyCurb${i}`] = prim(box(44, 0.3, 0.18), [0, 11.5, z], TONE.roof)
})

// Corner downspouts on the gable faces.
parts.spoutNW = prim(box(0.16, 10.7, 0.16), [-22.1, 5.55, -13.5], TONE.steel)
parts.spoutNE = prim(box(0.16, 10.7, 0.16), [22.1, 5.55, -13.5], TONE.steel)
parts.spoutSW = prim(box(0.16, 10.7, 0.16), [-22.1, 5.55, 13.5], TONE.steel)
parts.spoutSE = prim(box(0.16, 10.7, 0.16), [22.1, 5.55, 13.5], TONE.steel)

// Painted floor markings: a hazard band inside the door and the two lane
// lines that walk you into the course. 2cm plates — under the step-up.
parts.hazardLine = prim(box(7, 0.02, 0.5), [0, 0.215, 13.9], TONE.lip)
parts.laneW = prim(box(0.12, 0.02, 20), [-1.8, 0.215, 2.5], TONE.lip)
parts.laneE = prim(box(0.12, 0.02, 20), [1.8, 0.215, 2.5], TONE.lip)

// ============================================================================
// W — Hang / climb wall (freestanding, lips face the plaza-side interior).
// Shimmy at 2.2 (first catch), staggered lips on the 1.2m hang-leap cadence
// (3.4 / 4.6 / 5.8), wall top at 7.0 = exactly one leap off the last lip.
// Mantle onto the perch; the z −6 rafter crosses right over it — the step
// up to the high line.
// ============================================================================
const HW_X = -17
const HW_H = 6.8
parts.hangWall = prim(box(0.5, HW_H, 10), [HW_X, 0.2 + HW_H / 2, -6], WALL)
parts.hangShimmy = prim(box(0.22, 0.14, 9.2), [HW_X + 0.36, 2.2, -6], TONE.lip)
const hangLedges: Array<[number, number]> = [
  [3.4, -8.5],
  [4.6, -6],
  [5.8, -3.5],
]
hangLedges.forEach(([y, z], i) => {
  parts[`hangLedge${i}`] = prim(box(0.22, 0.14, 1.6), [HW_X + 0.36, y, z], TONE.lip)
})
parts.hangPerch = prim(box(3.0, 0.28, 4.0), [HW_X, 0.2 + HW_H + 0.14, -6], WALL)

// ============================================================================
// N — Vault row, along the north wall (approach east–west at a sprint).
// VAULT_MAX is 1.3 — 0.5/0.75/1.0 auto-vault at speed; 1.25 is the edge.
// 4m center-to-center for a clean approach per box.
// ============================================================================
const vaultH = [0.5, 0.75, 1.0, 1.25]
vaultH.forEach((h, i) => {
  parts[`vault${i}`] = prim(box(0.65, h, 2.6), [-4 + i * 4, 0.2 + h / 2, -13], WALL)
})

// ============================================================================
// N — Gap jumps. Same top height (2.32), gaps 2 / 3 / 4 / 5m — run clears
// ~4–5 (5 is the run edge; the sprint-only 6m gap stayed outdoors, see the
// header note). Steps feed the west pillar from the south.
// ============================================================================
const gapX = [-14, -9, -3, 4, 12]
gapX.forEach((x, i) => {
  parts[`gapP${i}`] = prim(box(3.0, 2.0, 3.0), [x, 1.2, -10], WALL)
  parts[`gapT${i}`] = prim(box(3.2, 0.12, 3.2), [x, 2.26, -10], WALL)
})
const gapStepH = [0.55, 1.1, 1.65]
gapStepH.forEach((h, i) => {
  parts[`gapS${i}`] = prim(box(1.8, h, 1.0), [-14, 0.2 + h / 2, -7.4 - i * 1.1], WALL)
})

// ============================================================================
// E — Jump ladder along the east wall. Max jump-up: apex ≈1.2 → 0.9 easy,
// 1.2 edge, 1.5+ needs mantle/climb. 4m pitch per face.
// ============================================================================
const stepHeights = [0.3, 0.6, 0.9, 1.2, 1.5, 1.8]
stepHeights.forEach((h, i) => {
  parts[`jump${i}`] = prim(box(2.4, h, 2.2), [17, 0.2 + h / 2, -12 + i * 4], WALL)
})

// ============================================================================
// Center — Monkey bar (2.85m — a standing jump should just reach it) and a
// couple of pallet stacks: warehouse dressing that doubles as low hops.
// ============================================================================
parts.mbPostA = prim(box(0.22, 2.8, 0.22), [5, 1.6, -4], TONE.steel)
parts.mbPostB = prim(box(0.22, 2.8, 0.22), [11, 1.6, -4], TONE.steel)
parts.mbBar = prim(box(6.2, 0.14, 0.14), [8, 2.85, -4], TONE.lip)
parts.palletA = prim(box(1.6, 0.9, 1.6), [4.6, 0.65, 2], TONE.plank)
parts.palletB = prim(box(1.6, 0.45, 1.6), [6.8, 0.425, 3.2], TONE.plank)

// ============================================================================
// SW — Crouch bars. Clearance 1.6 then 1.3: standing (1.75) is blocked,
// crouch (1.2) passes, and the headroom gate keeps you folded through.
// ============================================================================
const crouchClear: Array<[number, number]> = [
  [1.6, 4],
  [1.3, 8],
]
crouchClear.forEach(([c, z], i) => {
  parts[`crouchRoof${i}`] = prim(box(3.6, 0.2, 3.0), [-11, 0.2 + c + 0.1, z], WALL)
  parts[`crouchPostA${i}`] = prim(box(0.25, c, 0.25), [-12.4, 0.2 + c / 2, z], TONE.steel)
  parts[`crouchPostB${i}`] = prim(box(0.25, c, 0.25), [-9.6, 0.2 + c / 2, z], TONE.steel)
})

// ============================================================================
// SE — Racking rows = the wall-run corridor. Two solid-sided racks, 2.4m
// apart (the proven corridor gap), 4.6m tall, 16m long — sprint in from the
// west (21m of clear runway along z ≈ 11.4). Yellow top rails are catchable;
// the outer-face shelves are jump platforms (and the ≈3m drop band).
// ============================================================================
const RACK_H = 4.6
const rackZ = [10.0, 12.8]
rackZ.forEach((z, i) => {
  parts[`rack${i}`] = prim(box(16, RACK_H, 0.4), [11.5, 0.2 + RACK_H / 2, z], RACK)
  parts[`rackRail${i}`] = prim(box(16, 0.12, 0.28), [11.5, 0.2 + RACK_H + 0.06, z], TONE.lip)
})
parts.rackShelfNLow = prim(box(16, 0.15, 1.1), [11.5, 1.75, 9.35], TONE.plank)
parts.rackShelfNHigh = prim(box(16, 0.15, 1.1), [11.5, 3.35, 9.35], TONE.plank)
parts.rackShelfSLow = prim(box(16, 0.15, 1.1), [11.5, 1.75, 13.45], TONE.plank)
parts.rackShelfSHigh = prim(box(16, 0.15, 1.1), [11.5, 3.35, 13.45], TONE.plank)

// Cargo on the shelves (a loaded rack reads real; the gaps between boxes
// are also the shelf-hop landing spots) and a few banded floor stacks in
// the corners the course doesn't use.
const shelfCargo: Array<[string, number, number, number, number]> = [
  // [name, x, shelf-top y, z, width]
  ['cargoNa', 5.5, 1.825, 9.35, 1.6],
  ['cargoNb', 10.5, 1.825, 9.35, 2.2],
  ['cargoNc', 16.5, 1.825, 9.35, 1.3],
  ['cargoNd', 8, 3.425, 9.35, 1.8],
  ['cargoNe', 14.5, 3.425, 9.35, 1.4],
  ['cargoSa', 6.5, 1.825, 13.45, 2.0],
  ['cargoSb', 13, 1.825, 13.45, 1.5],
  ['cargoSc', 10, 3.425, 13.45, 2.4],
  ['cargoSd', 16, 3.425, 13.45, 1.2],
]
shelfCargo.forEach(([name, x, top, z, wdt]) => {
  parts[name] = prim(box(wdt, 0.85, 0.95), [x, top + 0.425, z], TONE.cargo)
})
parts.stackNE = prim(box(2.2, 1.3, 1.8), [19.8, 0.85, -13], TONE.cargo)
parts.stackNEtop = prim(box(1.4, 0.8, 1.2), [19.6, 1.9, -12.9], TONE.plank)
parts.stackSW = prim(box(1.8, 1.1, 2.4), [-20, 0.75, 12.8], TONE.cargo)

// ============================================================================
// Ceiling fans — the windmill's motor lesson, part of the building now: a
// fixed mount + drop rod, a heavy revolute hub, four welded paddles, and a
// slow HVLS 0.9 rad/s from the script below. Blade disc at 7.85 — just
// under the 8.3 rafter walk. Same solver rules the windmill earned: blade
// roots (0.5) clear the hub (r 0.45) so contacts never fight the motor,
// and the hub is heavy vs the blades so the welds don't flex.
// ============================================================================
const FAN_HUB_Y = 7.95
const FAN_BLADE_Y = 7.85
const FAN_BLADE_R = 1.95 // blade COM radius — vehicles.test asserts it
const FANS: Array<[string, number, number]> = [
  // [prefix, x, z] — centered between rafters (z −6..0 and 0..6 bays).
  ['fanA', -7, -3],
  ['fanB', 7, 3],
]
FANS.forEach(([f, fx, fz]) => {
  parts[`${f}Mount`] = prim(box(0.7, 0.12, 0.7), [fx, 11.14, fz], TONE.roof)
  parts[`${f}Rod`] = prim(cylinder(3.0, 0.09), [fx, 9.65, fz], TONE.steel)
  parts[`${f}Hub`] = {
    geometry: cylinder(0.5, 0.45),
    pos: [fx, FAN_HUB_Y, fz],
    density: 6,
    color: 0x4a525a,
  }
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2
    parts[`${f}Blade${i}`] = {
      geometry: box(2.9, 0.05, 0.4),
      pos: [fx + dCos(a) * FAN_BLADE_R, FAN_BLADE_Y, fz - dSin(a) * FAN_BLADE_R],
      rot: qAxisAngle([0, 1, 0], a),
      density: 1.5,
      color: 0xcfd3d6,
    }
  }
})

// ============================================================================
// The overhead door — a vertical-lift sectional on a prismatic slide, the
// truck-tailgate machinery gone linear: PHYSICAL and bistable (the only
// deterministic door in this engine — onInteract runs on one replica, so
// powered toggles can't ride it; every replica instead runs the same detent
// off the joint's own streamed pose). Tug it with the grab beam (the yellow
// bumper is the handle): past the midpoint the motor takes over, glides it
// the rest of the way, and parks it pressed into the limit — open bottom at
// 4.92 clears the 4.8 opening, so the truck drives under. Four welded
// sections + a window strip + the bumper read as the real sectional thing;
// fixed side tracks guide the ride.
// ============================================================================
const DOOR = 0xc9c6bd // sectional panel face
const DOOR_ALT = 0xbfbcb2 // alternating sections — the seam read
const DOOR_S0_Y = 0.795 // bottom section center, closed (bottom at 0.22)
const DOOR_TRAVEL = 4.7
parts.doorTrackW = prim(box(0.15, 9.6, 0.25), [-3.95, 5.0, 14.42], TONE.steel)
parts.doorTrackE = prim(box(0.15, 9.6, 0.25), [3.95, 5.0, 14.42], TONE.steel)
const doorSection = (y: number, color: number): PartDef => ({
  geometry: box(7.4, 1.15, 0.12),
  pos: [0, y, 14.45],
  // Light panels (~1 kg each): a real overhead door is COUNTERBALANCED
  // (torsion springs carry the panel weight). The assembly's felt mass
  // lives in the BUMPER rail below — see its comment for why.
  density: 1,
  friction: 0.6,
  color,
})
parts.doorS0 = doorSection(DOOR_S0_Y, DOOR)
parts.doorS1 = doorSection(DOOR_S0_Y + 1.15, DOOR_ALT)
parts.doorS2 = doorSection(DOOR_S0_Y + 2.3, DOOR)
parts.doorS3 = doorSection(DOOR_S0_Y + 3.45, DOOR_ALT)
// Window sits fully PROUD of S2's inner face (5 mm gap) — its first position
// (z 14.38) buried it 15 mm INSIDE the section: interpenetrating same-entity
// boxes shimmer where the faces cross, and with self-contacts live they
// fought the weld too.
parts.doorWindow = {
  geometry: box(6.0, 0.5, 0.05),
  pos: [0, DOOR_S0_Y + 2.3, 14.36],
  density: 1,
  color: TONE.glass,
}
// The yellow bumper is the door's GRAB RAIL and it carries the assembly's
// real mass (~22 kg) on purpose: the grab beam's force scales with the
// grabbed PART's mass (120 m/s² × min(mass, BEAM_REF 60)), so a heavy rail
// hands the player ~2600 N of beam — 3× what the detent + weight resist —
// while a light rail left the door immovable. Yellow = "grab here", the
// course's one affordance rule.
parts.doorBumper = {
  geometry: box(7.4, 0.14, 0.16),
  pos: [0, 0.285, 14.5],
  density: 133,
  friction: 0.6,
  color: TONE.lip,
}

const joints: Record<string, JointDef> = {
  // The slide hangs off the fixed header; limits are closed/open parks.
  doorSlide: prismatic('doorHeader', 'doorS0', {
    anchorA: [0, DOOR_S0_Y - 8, -0.35],
    anchorB: [0, 0, 0],
    axis: 'y',
    limits: [0, DOOR_TRAVEL],
  }),
  doorW1: fixedJoint('doorS0', 'doorS1', [0, 1.15, 0], [0, 0, 0]),
  doorW2: fixedJoint('doorS0', 'doorS2', [0, 2.3, 0], [0, 0, 0]),
  doorW3: fixedJoint('doorS0', 'doorS3', [0, 3.45, 0], [0, 0, 0]),
  doorWin: fixedJoint('doorS0', 'doorWindow', [0, 2.3, -0.09], [0, 0, 0]),
  doorBmp: fixedJoint('doorS0', 'doorBumper', [0, -0.51, 0.05], [0, 0, 0]),
}
FANS.forEach(([f]) => {
  joints[`${f}Spin`] = revolute(`${f}Rod`, `${f}Hub`, {
    anchorA: [0, FAN_HUB_Y - 9.65, 0],
    anchorB: [0, 0, 0],
    axis: 'y',
  })
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2
    joints[`${f}Weld${i}`] = fixedJoint(
      `${f}Hub`,
      `${f}Blade${i}`,
      [dCos(a) * FAN_BLADE_R, FAN_BLADE_Y - FAN_HUB_Y, -dSin(a) * FAN_BLADE_R],
      [0, 0, 0],
    )
  }
})

// Door detent feel. NOT a joint motor: Rapier's velocity motor is a stiff
// servo that flatly overrides any tug (measured — a tailgate-class yank
// moved it 3cm), and a position spring strong enough to hold the door up
// is too strong to pull past. Instead the script applies a SATURATED
// velocity servo as plain impulses, and the PARKS are dead zones — a
// servo pressing into a hard limit sign-flips every tick and the door
// visibly vibrates (shipped that once). Parked closed, gravity is the
// latch (no force at all); parked open, a CONSTANT press a bit over the
// assembly's weight holds it into the top limit — constant forces on a
// limit resolve as steady contact, no jitter. The force budget (assembly
// ≈26 kg → 342 N weight at gravity 13): the 520 N cap out-lifts the
// weight for the glide, and the beam's ~2600 N on the bumper rail
// out-pulls cap + weight 3× in either direction.
const DOOR_SPEED = 1.4
const DOOR_MID = DOOR_TRAVEL / 2
const DOOR_EASE = 1.8
const DOOR_GAIN = 1200
const DOOR_FORCE = 520
const DOOR_HOLD = 430
const DOOR_PARK = 0.1

// Explicit-footprint scenery (44×11.5×30, spawned in world.ts) — sim-only,
// no view, not in the place palette (same call as the gym: a 44m ghost in
// the palette helps no one; add a view.ts with paletteHints to change that).
export default defineEntity({
  parts,
  joints,
  // Same call as every vehicle: the welded door stack is authored with
  // touching/overlapping faces (sections stack edge-to-edge, the bumper
  // rides ON S0's face, the window sits against S2), so same-entity
  // contacts do nothing but fight the welds — the solver pumping against
  // them kept the door buzzing at its closed park (~2 mm over 10 s, never
  // sleeping: THE door shake).
  selfCollide: false,
  onTick(ctx) {
    // Fans: slow and massive — HVLS moves air with size, not speed.
    ctx.motor('fanASpin').velocity(0.9, 4000)
    ctx.motor('fanBSpin').velocity(0.9, 4000)
    // Door detent (runs identically on every replica — it reads only this
    // entity's own bodies): measure the slide off the FIXED header
    // (spawn-pos-proof), pick the nearest end, and press toward it with the
    // saturated servo. Small divergences between replicas converge to the
    // same park basin — the truck-door detent model, gone linear.
    const s0 = ctx.part('doorS0')
    const off = s0.position()[1] - (ctx.part('doorHeader').position()[1] + (DOOR_S0_Y - 8))
    if (off < DOOR_PARK) {
      // Parked closed: gravity is the latch. No force, no jitter, and the
      // assembly gets to SLEEP.
    } else if (off > DOOR_TRAVEL - DOOR_PARK) {
      // Parked open: steady press into the top limit, just over the weight.
      s0.applyImpulseAt([0, DOOR_HOLD * DT, 0], s0.position())
    } else {
      const dir = off > DOOR_MID ? 1 : -1
      const dist = dir > 0 ? DOOR_TRAVEL - off : off
      const vTarget = dir * Math.min(DOOR_SPEED, dist * DOOR_EASE + 0.1)
      const force = Math.max(-DOOR_FORCE, Math.min(DOOR_FORCE, (vTarget - s0.velocity()[1]) * DOOR_GAIN))
      s0.applyImpulseAt([0, force * DT, 0], s0.position())
    }
  },
})
