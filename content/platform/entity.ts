import { box, defineEntity, type PartDef, type PrimGeom, type V3 } from '@schizo/engine'

/**
 * THE PLATFORM — the raised concrete stand the game starts on, and where the
 * two guns are staged.
 *
 * The problem it solves: a fresh pawn spawned on the plaza floor is standing
 * IN the world the horde walks, at the exact moment it has no weapon in its
 * hands. Starting a storey up turns the opening into a look around instead of
 * a scramble — you see the field, you pick up the deagle and the rifle, and
 * you choose when to get down among them.
 *
 * It is a SEALED perch: nothing walks up here. That is not a gap in the
 * navigation (ADR 0020 — high ground is content's to grant, and ADR 0013's
 * invariant is about GROUND the field must route to), it is the same call
 * the warehouse rafters already make — see
 * `SWIPE_LIFT` in content/creatures/zombie/entity.ts, whose own comment says
 * it out loud: *"the horde still tracks you from the warehouse rafters, it
 * just waits below."* The way back up is the pawn's own parkour (below), and
 * a shambler has no vault, no jump and no climb: `speed` only ever writes
 * HORIZONTAL velocity, and vertical is gravity.
 *
 *          ┌────────────────────┬────┐  deck top 3.0 = stoop top
 *          │····· 10 × 10 ······│▓▓▓▓│  (yellow band = the grip edge)
 *          └─┬────┬──────┬────┬─┤▓▓▓▓│  slab underside 2.25
 *            │    │      │    │ │▓▓▓▓│
 *            │    │      │    │ │▓▓▓▓│  eight legs, 0 → 2.25
 *     ▁▁▁▁▁▁▁┴▁▁▁▁┴▁▁▁▁▁▁┴▁▁▁▁┴▁┴▓▓▓▓┴▁▁▁▁▁
 *        z    z  z   z z    z      ↑ the stoop — run at it, jump
 *
 * THREE NUMBERS ARE LOAD-BEARING, and each is arithmetic rather than taste:
 *
 * 1. `DECK_TOP` is set by the zombie's reach, not by how it looks. A swipe
 *    lands when the centres are within `SWIPE_LIFT` 2.0 m of each other, so
 *    the deck is out of reach when
 *        DECK_TOP + CAPSULE_HALF − SWIPE_LIFT  >  a zombie's own centre.
 *    At 3.0 that floor is 1.875 m, and a standing zombie's centre is
 *    `BODY.capsuleHalf × height` = 0.875·h — so it would take a body of
 *    h > 2.14 to reach up here, which `MORPH_RANGE` (0.5–2.0, ADR 0007)
 *    makes UNREPRESENTABLE. The world's tallest walkers are h 1.12, centre
 *    0.98: nine tenths of a metre of margin. Pinned by platform.test.ts.
 *
 * 2. `SLAB_BOTTOM` is set by the FLOW FIELD, and this is the one that would
 *    have been a silent catastrophe. The field rasters a cell BLOCKED when a
 *    fixed collider fills the walker band `FLOW_Y_MIN`..`FLOW_Y_MAX`
 *    (0.35–2.0); goals are the players' own cells. Put anything structural
 *    inside that band across this footprint — a low tie-beam ringing the
 *    legs was the first draft — and standing on the deck puts the horde's
 *    ONLY goal inside a walled island: the BFS seeds in a cell nothing can
 *    reach, and the whole map's navigation quietly dies while every test
 *    stays green. So the slab's underside sits at 2.25, clear of the band by
 *    0.25, and the ONLY things crossing it are eight 0.45 m legs with four
 *    metres of open ground between them. The horde walks in underneath.
 *
 * 3. THE STOOP is the way home, and it exists because the first draft had
 *    none and looked like it did. The slab's own edge is a textbook lip —
 *    `driveLedgeCatch` probes forward at feet + 2.05 / 1.75 / 1.5, casts
 *    DOWN from 0.35 above whatever it hits, and a 3.0 m top answers from
 *    feet 0.85 through 1.40, which a standing jump (5.6 m/s into gravity 13,
 *    apex at 1.21) crosses twice. What the arithmetic could not see is that
 *    THERE IS NOWHERE TO STAND WHEN YOU JUMP: the face begins at 2.25 and a
 *    1.75 m pawn simply walks in under it. Driven for real, the pawn ran
 *    under the deck, wedged against a leg, and bunny-hopped there forever
 *    under a ceiling too low to clear — an approach that reads as "the
 *    platform ate me", from a design that read as fine on paper.
 *    So one face gets a solid pier from the ground to deck level, its cap
 *    FLUSH with the deck so the mantle lands on a walking surface and not on
 *    a step. One pier and not four: a structure with one way in has a front,
 *    and a way home you can find beats one you can perform anywhere.
 *
 * Which is also why there is NO RAILING. A rail at the edge sits exactly
 * where the mantle lands (`MANTLE_IN` 0.45 onto the surface) and exactly
 * where that downward probe looks for the lip — it would turn the one way
 * back up into a coin flip. An open deck is the readable one anyway: you can
 * shoot down over the side from anywhere on it, and stepping off is a 3 m
 * drop, which is a landing rather than an event.
 *
 * Look: a poured slab on steel legs, with the plaza's own materials. The
 * outer 0.5 m of the deck is SAFETY YELLOW because it is a grip — the
 * warehouse's one readability rule ("an invisible lip breaks the course"),
 * and here the lip IS the route home. It is painted as four flush bands
 * rather than a raised kerb so nothing stands proud of the surface you
 * mantle onto.
 *
 * All parts are fixed: it never streams, and spawn-time placement is plain
 * literal arithmetic (determinism domain, D1 — no trig here to need dSin).
 */

/** m — the walking surface. Set by the zombie reach arithmetic above; every
 *  other height in this file hangs off it. Raising it seals harder and makes
 *  the climb fussier (the grab window narrows toward the jump's apex);
 *  lowering it past ~2.15 lets a body of a legal morph reach the deck. */
const DECK_TOP = 3.0
/** m — deck side. Ten metres is a place to stand and fight from rather than
 *  a box to balance on: room for the two guns, a hub-full of players on the
 *  spawn circle, and enough edge that every face is a way back up. */
const DECK = 10
/** m — slab thickness, and it is thick ON PURPOSE: this is the wall face the
 *  ledge catch reads (note 3 above), and its underside at 3.0 − 0.75 = 2.25
 *  is what keeps the slab out of the flow field's walker band (note 2). */
const SLAB = 0.75
/** m — width of the painted grip band around the deck edge. Half a metre
 *  reads as a border from the ground without eating the standing room. */
const EDGE = 0.5
/** m — leg section. Chunky enough to read as structure at plaza distance,
 *  thin enough that eight of them block eight cells of a hundred. */
const LEG = 0.45
/** m — legs stand this far off the centre line, so they sit just inside the
 *  slab edge (5.0 − 0.45/2 = 4.775) rather than under the lip a pawn grabs. */
const LEG_OFF = 4.4
/** m — the stoop: wide enough to run at without aiming (three metres is most
 *  of a sprint's own drift), deep enough that the mantle's 0.45 m landing
 *  lands well inside it rather than on its own lip. */
const STOOP_W = 3
const STOOP_D = 1.2
/** m — the stoop's cap: the flush top course, painted like the deck edge
 *  because it is the same thing — the lip your hands actually find. */
const STOOP_CAP = 0.3

const CONCRETE = 0x8d8a82 // poured deck — a shade cooler than the warehouse floor
const YELLOW = 0xd7b23a // safety yellow: the grip edge, same rule as the warehouse's lips
const STEEL = 0x64707c // blue-grey legs, the warehouse's structure colour

/** Fixed platform prim: high-friction static geometry, like the warehouse. */
const p = (geometry: PrimGeom, pos: V3, color: number): PartDef => ({
  geometry,
  pos,
  fixed: true,
  friction: 0.8,
  color,
})

const H = DECK / 2
const SLAB_Y = DECK_TOP - SLAB / 2
const CORE = DECK - EDGE * 2 // the unpainted middle of the deck

const parts: Record<string, PartDef> = {}

// The deck, in five flush pieces that tile the 10 × 10 exactly: one concrete
// core and four painted bands. Tiled rather than overlaid — coincident faces
// z-fight, and a band laid ON the slab would be a kerb to trip the mantle.
parts.deck = p(box(CORE, SLAB, CORE), [0, SLAB_Y, 0], CONCRETE)
parts.deck.surface = 'concrete' // schizo ADR 0021: the surface tag drives contact effects
parts.edgeN = p(box(DECK, SLAB, EDGE), [0, SLAB_Y, -(H - EDGE / 2)], YELLOW)
parts.edgeS = p(box(DECK, SLAB, EDGE), [0, SLAB_Y, H - EDGE / 2], YELLOW)
parts.edgeW = p(box(EDGE, SLAB, CORE), [-(H - EDGE / 2), SLAB_Y, 0], YELLOW)
parts.edgeE = p(box(EDGE, SLAB, CORE), [H - EDGE / 2, SLAB_Y, 0], YELLOW)

// Eight legs: four corners and four mid-spans. The CENTRE is deliberately
// empty — that is the cell the pawn's own flow-field goal lands in while it
// is standing up here, and a post in it would put the goal inside a wall.
const LEG_H = DECK_TOP - SLAB
for (const [i, [x, z]] of (
  [
    [-LEG_OFF, -LEG_OFF],
    [0, -LEG_OFF],
    [LEG_OFF, -LEG_OFF],
    [-LEG_OFF, 0],
    [LEG_OFF, 0],
    [-LEG_OFF, LEG_OFF],
    [0, LEG_OFF],
    [LEG_OFF, LEG_OFF],
  ] as Array<[number, number]>
).entries()) {
  parts[`leg${i}`] = p(box(LEG, LEG_H, LEG), [x, LEG_H / 2, z], STEEL)
}

// THE STOOP — a solid pier against the south face (+Z), ground to deck, in
// two courses so the cap can be painted without a seam a mantle could catch
// on. Its outer face is the one you press against and jump from; its top is
// DECK_TOP exactly, so climbing it puts you on the floor rather than on a
// step. Two courses, one continuous face: the shaft stops where the cap
// starts and the cap covers the shaft entirely, so the ledge probe can never
// find an intermediate top and hang you under the deck.
const STOOP_Z = H + STOOP_D / 2 // just outside the slab edge, flush against it
parts.stoop = p(box(STOOP_W, DECK_TOP - STOOP_CAP, STOOP_D), [0, (DECK_TOP - STOOP_CAP) / 2, STOOP_Z], CONCRETE)
parts.stoopCap = p(box(STOOP_W, STOOP_CAP, STOOP_D), [0, DECK_TOP - STOOP_CAP / 2, STOOP_Z], YELLOW)
parts.stoopCap.surface = 'concrete'

/** Where the deck's walking surface is, for anything that stages something on
 *  it. Content may not import across entity folders (P1), so world.ts carries
 *  its own literal and `site/test/platform.test.ts` pins the two together. */
export const PLATFORM_DECK_TOP = DECK_TOP

// Explicit-footprint scenery (10 × 3 × 10, spawned in world.ts) — sim-only,
// no view, and out of the place palette for the same reason the warehouse is:
// a 10 m ghost on the cursor helps nobody. Add a view.ts with paletteHints to
// change that.
export default defineEntity({ parts })
